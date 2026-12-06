// 「波函数坍缩」链路的样例位图：手画的小像素画花纹（调色板键写成，可环面拼接），WFC 从中学 N×N 模式。底色都做成
// 横带、瓷砖或砖块这类会被隔断的结构，避免整片背景连成一个大色块（竞品背景的色块也不大）。
// 不含竞品数据。出图时按种子把样例颜色换成同明度组的别的颜色（`a` 黑描边与 `d` 白高光保持不变）。
import type { WfcSample } from "./wfc.ts";

export interface PatternSample extends WfcSample {
  readonly title: string;
  /** 学模式时用几种对称变换（各向同性的花纹可多用；条纹、砖纹这类有方向的只用原样）。 */
  readonly symmetry: number;
  /** 点缀色：WFC 出图后，这些颜色的每一块各自按种子换成一种亮色（彩纸屑式多色点缀，样例本身只需画一两色）。 */
  readonly accents: readonly string[];
}

export const SAMPLES = {
  dot_stripes: {
    title: "波点条纹",
    symmetry: 1,
    accents: ["o", "l"],
    rows: [
      "uuuuuuuuuuuu",
      "uuuuuuuuuuuu",
      "ttaaattttttt",
      "taodoattdttt",
      "taoooatttttt",
      "ttaaattttttt",
      "tttttttttttt",
      "nnnnnnnnnnnn",
      "nnnnnnnnnnnn",
      "eeeeeeeeaaae",
      "eeeeeeealdla",
      "eejeeeeallla",
      "eeeeeeeeaaae",
      "eeeeeeeeeeee",
    ],
  },
  flower_band: {
    title: "花边带",
    symmetry: 1,
    accents: ["j", "s"],
    rows: [
      "kkkkkkkkkkkk",
      "ollollolloll",
      "llllllllllll",
      "kkkkkkkkkkkk",
      "mmmmmommmmmm",
      "mmmmmmmmmmom",
      "mmmjmmmmmmmm",
      "mmjdjmmmmmmm",
      "mmmjmmmmmsmm",
      "mmmmmmmmsdsm",
      "mommmmmmmsmm",
      "mmmmmmmmmmmm",
    ],
  },
  tiles: {
    title: "瓷砖",
    symmetry: 1,
    accents: ["t", "w"],
    rows: ["dttcdwwc", "tttcwwwc", "ttucwwvc", "cccccccc", "dwwcdttc", "wwwctttc", "wwvcttuc", "cccccccc"],
  },
  bricks: {
    title: "砖纹",
    symmetry: 1,
    accents: ["y", "f"],
    rows: [
      "yyyyyyyefffffffe",
      "yyyyyyheffffffye",
      "yyyyyyheffffffye",
      "yhhhhhhefyyyyyye",
      "eeeeeeeeeeeeeeee",
      "cccccccccccccccc",
      "yyyefffffffeyyyy",
      "yyheffffffyeyyyy",
      "yyheffffffyeyyyy",
      "hhhefyyyyyyeyhhh",
      "eeeeeeeeeeeeeeee",
      "cccccccccccccccc",
    ],
  },
  heart_stripes: {
    title: "爱心条纹",
    symmetry: 1,
    accents: ["j", "l"],
    rows: [
      "mkmkmmmmmmmm",
      "kjkjkmmmmmmm",
      "kjdjkmmmmmmm",
      "mkjkmmmmmmmm",
      "mmkmmmmmmmmm",
      "mmmmmmmmmmmm",
      "xxxxxxxkxkxx",
      "xxxxxxklklkx",
      "xxxxxxkldlkx",
      "xxxxxxxklkxx",
      "xxxxxxxxkxxx",
      "xxxxxxxxxxxx",
    ],
  },
  star_stripes: {
    title: "星星条纹",
    symmetry: 1,
    accents: ["o", "s"],
    rows: [
      "vvvavvvvvvvvvvvv",
      "vvaoavvvvvvvvvvv",
      "vaoodavvvvvvdvvv",
      "vvaoavvlvvvvvvvv",
      "vvvavvvvvvvvvvvv",
      "wwwwwwwwwwwwwwww",
      "vvvvvvvvvvvavvvv",
      "vvvvvvvvvvasavvv",
      "vvvvvlvvvassdavv",
      "vvvvvvvvvvasavdv",
      "vvvvvvvvvvvavvvv",
      "wwwwwwwwwwwwwwww",
    ],
  },
} as const satisfies Record<string, PatternSample>;

export type SampleKey = keyof typeof SAMPLES;
export const SAMPLE_KEYS = Object.keys(SAMPLES) as SampleKey[];
