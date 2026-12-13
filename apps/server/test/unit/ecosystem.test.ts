// PM2's processes (ecosystem.config.cjs, ADR-0038 §1): PM2 must not kill a stopping worker before it waited the
// provider timeout for in-flight image sends (ADR-0019 §3); the player watcher is not restarted when it has nothing to do.
import { createRequire } from "node:module";
import { AUDIO_PROVIDER_TIMEOUT_MS } from "@erp4/mod-audio";
import { IMAGE_PROVIDER_TIMEOUT_MS } from "@erp4/mod-images";
import { expect, test } from "vitest";

interface App {
  readonly name: string;
  readonly script: string;
  readonly kill_timeout?: number;
  readonly autorestart?: boolean;
  readonly args?: readonly string[];
}

const { apps } = createRequire(import.meta.url)("../../../../ecosystem.config.cjs") as { apps: App[] };
const named = (name: string) => apps.find((app) => app.name === name);

test("the worker's kill_timeout outlasts the provider timeout", () => {
  const killTimeout = named("erp4-worker")?.kill_timeout;
  expect(killTimeout).toBeGreaterThan(IMAGE_PROVIDER_TIMEOUT_MS);
  expect(killTimeout).toBeGreaterThan(AUDIO_PROVIDER_TIMEOUT_MS);
});

test("players are rebuilt on change by players:build --watch, not restarted when it exits", () => {
  expect(named("erp4-players")).toMatchObject({
    // 以 node 直接启动：PM2 用 import() 加载 ESM 脚本时 import.meta.main 为 false，watch 不会运行（ADR-0038 §2.2）。
    script: "node",
    args: ["tooling/players-build.ts", "--watch"],
    autorestart: false,
  });
});
