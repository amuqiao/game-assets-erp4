// 瓦片拼接的手画瓦片（B2-0016 §7「瓦片拼接」）：全部自己画，不取竞品数据。字符是「角色」，配色时才换成调色板键：
// `O` 描边、`A` 主色、`B` 副色、`H` 高光、`.` 透明（露出底纹）。底纹瓦片只用 `P`、`Q` 两个底色角色。

export type Role = "O" | "A" | "B" | "H" | ".";

export interface Tile {
  readonly key: string;
  readonly rows: readonly string[];
}

const tile = (key: string, rows: readonly string[]): Tile => {
  const width = rows[0]?.length ?? 0;
  if (rows.some((r) => r.length !== width)) throw new Error(`tile ${key} has ragged rows`);
  if (rows.some((r) => /[^OABH.]/.test(r))) throw new Error(`tile ${key} has an unknown role`);
  return { key, rows };
};

/** 8×8 的大点缀：花、叶、糖果、星、心。 */
export const BIG_TILES: readonly Tile[] = [
  tile("flower", [".OO..OO.", "OAAOOAAO", "OAABBAAO", ".OBHBBO.", ".OBBBBO.", "OAABBAAO", "OAAOOAAO", ".OO..OO."]),
  tile("leaf", ["......OO", "....OOAO", "..OOAAAO", ".OAAABAO", ".OAABAO.", "OAABAO..", "OBBOO...", "OO......"]),
  tile("candy", ["........", "O.OOOO.O", "OOAHAAOO", "OBOAABOO", "OBOABAOO", "OOAABAOO", "O.OOOO.O", "........"]),
  tile("star", ["...OO...", "..OAAO..", "OOOAAOOO", "OAAHAAAO", ".OAAAAO.", ".OAAAAO.", "OAAOOAAO", "OOO..OOO"]),
  tile("heart", [".OO..OO.", "OAAOOAAO", "OAHAAAAO", "OAAAAAAO", ".OAAAAO.", "..OAAO..", "...OO...", "........"]),
];

/** 6×6 的小点缀：圆点、十字星、小花、菱形糖。 */
export const SMALL_TILES: readonly Tile[] = [
  tile("dot", [".OOOO.", "OAAAAO", "OAHAAO", "OAAAAO", "OAAAAO", ".OOOO."]),
  tile("sparkle", ["..OO..", "OOAAOO", "OAHAAO", "OAAAAO", "OOAAOO", "..OO.."]),
  tile("blossom", [".O..O.", "OAOOAO", ".OBBO.", ".OBBO.", "OAOOAO", ".O..O."]),
  tile("gem", ["..OO..", ".OAHO.", "OAAAAO", "OBAAAO", ".OBBO.", "..OO.."]),
];

/** 4×4 的底纹：格纹、斜纹、棋盘。 */
export const PATTERNS: readonly { readonly key: string; readonly rows: readonly string[] }[] = [
  { key: "plaid", rows: ["PQPP", "QQQQ", "PQPP", "PQPP"] },
  { key: "diagonal", rows: ["PPQQ", "PQQP", "QQPP", "QPPQ"] },
  { key: "checker", rows: ["PPQQ", "PPQQ", "QQPP", "QQPP"] },
];

/** 主体用的大瓦片（放大后当主体）。 */
export const SUBJECT_TITLES = { flower: "花", star: "星", heart: "心" } as const;
export const SUBJECT_TILES = Object.keys(SUBJECT_TITLES) as (keyof typeof SUBJECT_TITLES)[];
export type SubjectKind = keyof typeof SUBJECT_TITLES;
