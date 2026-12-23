// 平台迁移不写具体游戏（ADR-0016 §3，ADR-0043 §8）：迁移 SQL 里不得拿字符串字面量去比较或赋值给 `game_id`、`exporter`、
// `type`、`format` 这类游戏命名的列。0028、0029、0032 是此前写下的例外，按文件内容摘要列入白名单，文件一改即失效。
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { gameLiteralViolations, stripComments } from "../../migration-literals.ts";

const SQL_DIR = fileURLToPath(new URL("../../../migrations/sql/", import.meta.url));

/** 例外：文件名 → 内容的 SHA-256。 */
const EXCEPTIONS: Readonly<Record<string, string>> = {
  "0028_albums_slot_target_part_variant.sql": "cc66cf787dbd70894b6767c10b0bba838ec99ed6696e4f586298a43546070896",
  "0029_albums_exporter_asset_pack.sql": "96a4836ed0b459f6a5759e6cad39044f72330185b2e661f7a2ee405a4537087a",
  "0032_product_bake_output.sql": "0d04b997f568431591d3e87d94b11a2c2eee978297cfb22a3c2d2385ad8ed6bb",
};

const files = readdirSync(SQL_DIR)
  .filter((name) => name.endsWith(".sql"))
  .sort();
const read = (name: string) => readFileSync(`${SQL_DIR}${name}`, "utf8");
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

describe("migrations/sql", () => {
  test("没有迁移用字符串字面量比较或赋值游戏命名的列（白名单内的按内容摘要放行）", () => {
    const offenders: Record<string, string[]> = {};
    for (const name of files) {
      const text = read(name);
      const allowed = EXCEPTIONS[name];
      if (allowed !== undefined && digest(text) === allowed) continue;
      const violations = gameLiteralViolations(text);
      if (violations.length > 0) offenders[name] = violations;
    }
    expect(offenders).toEqual({});
  });

  test("白名单里的文件都在，并且确实触犯规则（否则它不该在白名单里）", () => {
    for (const name of Object.keys(EXCEPTIONS)) {
      expect(files, name).toContain(name);
      expect(gameLiteralViolations(read(name)), name).not.toEqual([]);
    }
  });
});

describe("gameLiteralViolations", () => {
  const flagged = [
    `UPDATE albums.albums SET exporter = 'asset-pack' WHERE exporter = 'x.skin'`,
    `DELETE FROM items.items WHERE game_id = 'pixel-bus'`,
    `SELECT 1 FROM jobs.jobs j WHERE j."type" = 'a.b'`,
    `SELECT 1 FROM t WHERE 'bead' = game_id`,
    `SELECT 1 FROM t WHERE format IN ('a', 'b')`,
    `INSERT INTO audit.records (id, game_id, action) VALUES (gen_random_uuid(), 'g', 'X')`,
    `SELECT 'g' AS game_id FROM t`,
    `UPDATE t SET type='x'`,
    `SELECT 1 FROM t WHERE exporter LIKE 'a%'`,
  ];
  test.each(flagged)("flags %s", (statement) => {
    expect(gameLiteralViolations(statement)).toHaveLength(1);
  });

  const clean = [
    `ALTER TABLE items.items ADD COLUMN game_id text NOT NULL`,
    `CREATE INDEX i ON t (game_id, type)`,
    `UPDATE t SET exporter = other.exporter FROM other WHERE t.game_id = other.game_id`,
    `SELECT 1 FROM t WHERE state = 'PUBLISHED' AND kind IN ('A', 'B')`,
    `ALTER TABLE t ADD CONSTRAINT c CHECK (state IN ('A', 'B'))`,
    `-- UPDATE t SET game_id = 'g'\nSELECT 1`,
    `/* DELETE FROM t WHERE exporter = 'x' */ SELECT 1`,
    `COMMENT ON COLUMN t.game_id IS 'game_id = x'`,
    `INSERT INTO t (id, game_id) VALUES (gen_random_uuid(), $1)`,
    `UPDATE t SET data = jsonb_build_object('exporter', e.exporter)`,
  ];
  test.each(clean)("passes %s", (statement) => {
    expect(gameLiteralViolations(statement)).toEqual([]);
  });

  test("comment stripping keeps `--` inside strings", () => {
    expect(stripComments(`SELECT '-- not a comment' -- real\n, 1`)).toBe(`SELECT '-- not a comment' \n, 1`);
  });
});
