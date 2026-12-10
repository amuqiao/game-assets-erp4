// 工具「补线」（ADR-0027 §8，B2-0016「已删除链路与算法目录」）：给一张网格，补上轮廓线的孤立断口，返回补好的网格与改了几格。纯计算、确定，
// 不建件；出画链路不调它（对现行出图实测变差）。补前补后可交给 `picture_readings` / `artwork_evaluate` 看锁与损失。
import { defineTool, z } from "@erp4/sdk";
import { closeLines } from "../art/lines.ts";
import { Rows } from "./picture-readings.ts";

export const artworkCloseLinesTool = defineTool({
  name: "artwork_close_lines",
  title: "补线",
  description: [
    "给一张网格（rows，每格一个调色板键，`.` 为空格），补上轮廓线的孤立断口：同色、属于不同块、夹着的一格所在块比两段线加起来大才算断口（平行线之间那行、瞳孔里的高光不算）；斜步补一个拐角让线 4 连通；空格不画。",
    "返回补好的 rows 与改了几格 changed。轮廓差一两格没封口时锁会失效，补上即成锁；补前补后用 picture_readings 比 locked、用 artwork_evaluate 比损失。纯计算、确定。",
  ].join("\n"),
  input: z.strictObject({ rows: Rows }),
  output: z.strictObject({ rows: z.array(z.string()), changed: z.int().min(0) }),
  run: ({ rows }) => {
    const out = closeLines({ width: rows[0]?.length ?? 0, height: rows.length, rows });
    return { rows: [...out.grid.rows], changed: out.changed };
  },
  examples: [{ rows: ["aaaaaaa", "lllalll", "aaaaaaa"] }],
});
