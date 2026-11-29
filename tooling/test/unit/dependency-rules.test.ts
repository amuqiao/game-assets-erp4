// The game boundary rules of .dependency-cruiser.cjs (ADR-0003 §3, ADR-0027 §5), run on a throwaway tree laid out like
// the workspace: a game whose module.ts and src/server import the SDK (root and the png subpath), their own src/shared
// and Node built-ins pass; a platform package, the game's own player/, and npm packages — even ones the game's
// package.json declares — are refused.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cruise, type ICruiseOptions, type IViolation } from "dependency-cruiser";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const config = createRequire(import.meta.url)("../../../.dependency-cruiser.cjs") as {
  forbidden: NonNullable<NonNullable<ICruiseOptions["ruleSet"]>["forbidden"]>;
  options: ICruiseOptions;
};

let root: string;

function write(path: string, text: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const pkg = (name: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ name, version: "0.0.0", type: "module", ...extra });

/** A package installed in the root node_modules (as pnpm hoists the game's declared dependencies here). */
function npmPackage(name: string): void {
  write(`node_modules/${name}/package.json`, pkg(name, { exports: { ".": "./index.js" } }));
  write(`node_modules/${name}/index.js`, "export const value = 1;\n");
}

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "erp4-deps-")));
  write(
    "packages/sdk/package.json",
    pkg("@erp4/sdk", { exports: { ".": "./src/index.ts", "./png": "./src/png/index.ts" } }),
  );
  write("packages/sdk/src/index.ts", "export const sdk = 1;\n");
  write("packages/sdk/src/png/index.ts", "export const png = 1;\n");
  write("packages/platform/package.json", pkg("@erp4/platform", { exports: { ".": "./src/index.ts" } }));
  write("packages/platform/src/index.ts", "export const platform = 1;\n");
  mkdirSync(join(root, "node_modules/@erp4"), { recursive: true });
  symlinkSync(join(root, "packages/sdk"), join(root, "node_modules/@erp4/sdk"), "dir");
  symlinkSync(join(root, "packages/platform"), join(root, "node_modules/@erp4/platform"), "dir");
  npmPackage("phaser");
  npmPackage("zod");
  write(
    "games/demo/package.json",
    pkg("@erp4/game-demo", { dependencies: { "@erp4/sdk": "workspace:*", phaser: "4.2.1", zod: "4.6.7" } }),
  );
  write("games/demo/src/shared/index.ts", "export const shared = 1;\n");
  write("games/demo/player/main.ts", "export const player = 1;\n");
  write(
    "games/demo/src/server/allowed.ts",
    [
      'import { readFileSync } from "node:fs";',
      'import { sdk } from "@erp4/sdk";',
      'import { png } from "@erp4/sdk/png";',
      'import { shared } from "../shared/index.ts";',
      "export const allowed = [readFileSync, sdk, png, shared];",
      "",
    ].join("\n"),
  );
  write(
    "games/demo/module.ts",
    [
      'import { allowed } from "./src/server/allowed.ts";',
      'import { sdk } from "@erp4/sdk";',
      "export default [allowed, sdk];",
      "",
    ].join("\n"),
  );
  write("games/demo/src/server/uses-zod.ts", 'import { value } from "zod";\nexport const z = value;\n');
  write("games/demo/src/server/uses-phaser.ts", 'import { value } from "phaser";\nexport const p = value;\n');
  write(
    "games/demo/src/server/uses-platform.ts",
    'import { platform } from "@erp4/platform";\nexport const x = platform;\n',
  );
  write(
    "games/demo/src/server/uses-player.ts",
    'import { player } from "../../player/main.ts";\nexport const x = player;\n',
  );
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

async function violations(files: readonly string[]): Promise<string[]> {
  const result = await cruise([...files], {
    ...config.options,
    ruleSet: { forbidden: config.forbidden },
    baseDir: root,
    validate: true,
  });
  if (typeof result.output === "string") throw new Error("expected a cruise result object");
  return result.output.summary.violations
    .filter((v: IViolation) => v.rule.severity === "error")
    .map((v: IViolation) => `${v.rule.name}: ${v.from} → ${v.to}`)
    .sort();
}

describe("game module.ts and src/server", () => {
  test("may use the SDK and its subpaths, their own src/shared and Node built-ins", async () => {
    expect(await violations(["games/demo/module.ts", "games/demo/src/server/allowed.ts"])).toEqual([]);
  });

  test("may not use an npm package, not even one the game declares", async () => {
    expect(await violations(["games/demo/src/server/uses-zod.ts"])).toEqual([
      expect.stringMatching(/^game-server-no-npm: games\/demo\/src\/server\/uses-zod\.ts → node_modules\/zod\//),
    ]);
    expect(await violations(["games/demo/src/server/uses-phaser.ts"])).toEqual([
      expect.stringMatching(/^game-server-no-npm: games\/demo\/src\/server\/uses-phaser\.ts → node_modules\/phaser\//),
    ]);
  });

  test("may not use a platform package or the game's own player", async () => {
    expect(await violations(["games/demo/src/server/uses-platform.ts"])).toEqual([
      "game-only-sdk: games/demo/src/server/uses-platform.ts → packages/platform/src/index.ts",
      "game-server-only-sdk: games/demo/src/server/uses-platform.ts → packages/platform/src/index.ts",
    ]);
    expect(await violations(["games/demo/src/server/uses-player.ts"])).toEqual([
      "game-server-only-sdk: games/demo/src/server/uses-player.ts → games/demo/player/main.ts",
    ]);
  });
});
