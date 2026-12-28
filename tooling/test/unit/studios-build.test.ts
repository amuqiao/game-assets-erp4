// `pnpm studios:build`（tooling/studios-build.ts）：按声明建、清单、清除声明之外的目录，构建失败不写清单。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { buildStudios, STUDIOS_INDEX, studioPlans } from "../../studios-build.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "erp4-studios-"));
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

const studio = (id: string) => ({ id, title: `T-${id}`, description: "D", pages: [{ id: "model", title: "造型" }] });
const game = (id: string, ...ids: string[]) => ({ id, studios: ids.map(studio) }) as never;
const file = (path: string, text = "x") => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
};
const declare = (gameId: string, id: string) => file(`games/${gameId}/studios/${id}/build.mjs`);
const index = () => JSON.parse(readFileSync(join(root, "apps/web/studios", STUDIOS_INDEX), "utf8"));
/** A build that writes the output's index.html and records the call. */
const ok =
  (calls: string[]) => (plan: { output: string; gameId: string; studio: { id: string } }, args: readonly string[]) => {
    calls.push(`${plan.gameId}/${plan.studio.id} ${args.join(" ")}`.trim());
    file(join(plan.output.slice(root.length + 1), "index.html"));
  };

test("builds each declared studio, forwards the arguments and writes the manifest", () => {
  declare("a-game", "one");
  declare("a-game", "two");
  declare("b-game", "one");
  const calls: string[] = [];
  buildStudios([game("a-game", "one", "two"), game("b-game", "one"), game("no-studios")], root, ["--flag"], ok(calls));
  expect(calls).toEqual(["a-game/one --flag", "a-game/two --flag", "b-game/one --flag"]);
  expect(Object.keys(index())).toEqual(["a-game", "b-game"]);
  expect(index()["a-game"].map((s: { id: string }) => s.id)).toEqual(["one", "two"]);
  expect(studioPlans([game("a-game", "one")], root)[0]?.output).toBe(join(root, "apps/web/studios/a-game/one"));
});

test("removes outputs the declarations no longer name, keeps declared ones", () => {
  declare("a-game", "one");
  file("apps/web/studios/a-game/one/assets.json");
  file("apps/web/studios/a-game/gone/index.html");
  file("apps/web/studios/old-game/x/index.html");
  file("apps/web/studios/stray.txt");
  buildStudios([game("a-game", "one")], root, [], ok([]));
  expect(existsSync(join(root, "apps/web/studios/a-game/one/assets.json"))).toBe(true);
  for (const gone of ["a-game/gone", "old-game", "stray.txt"])
    expect(existsSync(join(root, "apps/web/studios", gone))).toBe(false);
});

test("a missing build.mjs, a failing build or a build without index.html stops with no manifest", () => {
  file("apps/web/studios/index.json", "{}");
  expect(() => buildStudios([game("a-game", "one")], root, [], ok([]))).toThrow("missing");
  declare("a-game", "one");
  expect(() =>
    buildStudios([game("a-game", "one")], root, [], () => {
      throw new Error("boom");
    }),
  ).toThrow("boom");
  expect(() => buildStudios([game("a-game", "one")], root, [], () => undefined)).toThrow("no index.html");
  expect(existsSync(join(root, "apps/web/studios", STUDIOS_INDEX))).toBe(false);
});

test("targeted builds skip unrelated prerequisites, keeping complete declared neighbors only", () => {
  const games = [game("a-game", "one", "two", "three")];
  declare("a-game", "one");
  file("apps/web/studios/a-game/two/index.html");
  file("apps/web/studios/a-game/two/model.html");
  const calls: string[] = [];
  buildStudios(games, root, ["--studio=a-game/one", "--flag"], ok(calls));
  expect(calls).toEqual(["a-game/one --flag"]);
  expect(index()["a-game"]).toEqual([studio("one"), studio("two")]);
  expect(() => buildStudios(games, root, ["--studio=invalid"], ok([]))).toThrow("unknown studio");
  expect(index()["a-game"]).toHaveLength(2);
});
