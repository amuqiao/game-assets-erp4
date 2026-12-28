// 工具「画面读数」（ADR-0027 §8）：把 `pictureReadings`（B2-0006 §8.1）包成工具，任意网格都能量——自己的候选、竞品
// 关卡、手改的画。只是一层声明，算法与出画管线共用，管线直接调算法函数，不调本工具。
// 入参只收行字符串，宽高由行推出；算法的前置条件（行数、等宽、键合法、至少一颗珠子）全部在入参校验里写全，
// 调用方的错误得 422 而不是 500；边长上限保证一次调用在 api 进程里很快算完（工具没有超时）。
import { defineTool, z } from "@erp4/sdk";
import { textureOf } from "../../shared/artwork/texture.ts";
import { EMPTY_CELL, PALETTE } from "../../shared/core/palette.ts";
import { pictureReadings } from "../../shared/features/picture.ts";
import { structureReadings } from "../../shared/features/structure.ts";
import { referenceDistances } from "../art/reference.ts";

const KEYS = PALETTE.map((c) => c.key).join("");
/**
 * 边长与座位数的界：正式尺寸最大 38×52、座位数 15–45。实测（2026-12-06，本机）64×64 满图座位数 8 时一次约 1.5 s，
 * 所以边长取正式上限 52、座位数下限 8，最坏约 1 s——工具在 api 进程里同步执行，没有超时（ADR-0027 §8）。
 */
const SIDE_MAX = 52;
const SEAT_MIN = 8;
const ROW = new RegExp(`^[${KEYS}${EMPTY_CELL.replace(".", "\\.")}]+$`);

export const Rows = z
  .array(z.string().min(1).max(SIDE_MAX).regex(ROW))
  .min(1)
  .max(SIDE_MAX)
  .superRefine((rows, issue) => {
    const width = rows[0]?.length ?? 0;
    rows.forEach((row, y) => {
      if (row.length !== width)
        issue.addIssue({
          code: "custom",
          path: [y],
          message: `各行须一样宽：第 1 行 ${width} 格，这一行 ${row.length} 格`,
        });
    });
    if (rows.every((row) => [...row].every((c) => c === EMPTY_CELL)))
      issue.addIssue({ code: "custom", path: [], message: "至少要有一颗珠子" });
  })
  .meta({
    description: `自上而下每行一个字符串，各行一样宽，边长 ≤ ${SIDE_MAX}；每个字符是调色板键（${KEYS}）或空格 "${EMPTY_CELL}"`,
  });

export const pictureReadingsTool = defineTool({
  name: "picture_readings",
  title: "画面读数",
  description: [
    "量一张珠子画（网格）给玩家多少选择、有没有大片色块、碎不碎。纯计算、确定，同网格同读数。",
    "choice：画面层模拟 64 局，每步从「从底边经空格能到达的颜色」里随机拆一色，记录可到达的颜色数，取全程均值（两位小数）；均值会掩盖开局阶段，要结合 narrow 看。",
    "band_choice：同一模拟按进度（已取走的珠子占比）分 5 段，每段的可到达颜色数均值，开局在前——可选色按层取量。",
    "narrow：同一模拟里可到达颜色数 ≤ 2 的步数占比（0–1）。",
    "occluded_share：自剥够不到的珠子占比；top_region：最大同色四连通块占全部珠子的比例；big_share：珠数超过 2 车（2 × seat_cap）的同色四连通块合计占比。",
    "noise：四邻都不同色的孤珠占比；row_colors：每行颜色数（该行 ≥ 2 珠的颜色）的均值。",
    "locked：出口在底边，被一种颜色单独围住、够不到底边的珠子占比（底行占 ≥ 25% 的背景色、地面色不算锁）；leak：某色补上 1–2 格断口（3×3 闭运算）后新增锁住的珠子占比，取各色最大。",
    "region_cv：同色区域面积的变异系数；max_gate_share：单锁最大门控占比——一种颜色单独当锁时够不到底边的别色珠子占比，取各色最大（与 locked 同口径）；lock_depth：锁钥嵌套深度——一颗珠子被几种颜色各自单独门控，取最大（要先开几道不同颜色的锁）；color_entropy：颜色分布熵（Pielou 均匀度，0–1）；outline_coverage：描边覆盖率（区域边界里含最常见边界色的比例）。",
    "colorfulness：色彩度（Hasler–Süsstrunk）；mean_region：平均区域面积（珠）；edge_density：边缘密度；pattern_kl、area_w1：与竞品 38×52 合并分布的局部模式 KL 散度与区域面积分布距离，越小越像竞品。",
    "seat_cap 是每辆车的座位数（画作尺寸的 smax，决定一步拆多少颗）。",
  ].join("\n"),
  input: z.strictObject({
    rows: Rows,
    seat_cap: z.int().min(SEAT_MIN).max(64).meta({ description: "每辆车的座位数（尺寸的 smax，正式尺寸 15–45）" }),
  }),
  output: z.strictObject({
    choice: z.number(),
    band_choice: z.array(z.number()),
    narrow: z.number(),
    occluded_share: z.number(),
    top_region: z.number(),
    big_share: z.number(),
    noise: z.number(),
    row_colors: z.number(),
    locked: z.number(),
    leak: z.number(),
    region_cv: z.number(),
    max_gate_share: z.number(),
    lock_depth: z.int(),
    color_entropy: z.number(),
    outline_coverage: z.number(),
    colorfulness: z.number(),
    mean_region: z.number(),
    edge_density: z.number(),
    pattern_kl: z.number(),
    area_w1: z.number(),
  }),
  run: ({ rows, seat_cap }) => {
    const grid = { width: rows[0]?.length ?? 0, height: rows.length, rows };
    const r = pictureReadings(grid, seat_cap);
    const s = structureReadings(grid);
    const t = textureOf(grid);
    const d = referenceDistances(grid);
    return {
      choice: r.choice,
      band_choice: [...r.bandChoice],
      narrow: r.narrow,
      occluded_share: r.occludedShare,
      top_region: r.topRegion,
      big_share: r.bigShare,
      noise: r.noise,
      row_colors: r.rowColors,
      locked: r.locked,
      leak: r.leak,
      region_cv: s.regionCv,
      max_gate_share: s.maxGateShare,
      lock_depth: s.lockDepth,
      color_entropy: s.colorEntropy,
      outline_coverage: s.outlineCoverage,
      colorfulness: s.colorfulness,
      mean_region: t.meanRegion,
      edge_density: t.edgeDensity,
      pattern_kl: d.patternKl,
      area_w1: d.areaW1,
    };
  },
  examples: [{ rows: ["..jjoo", "jjjooo", "uuqquu", "uquuqu"], seat_cap: 15 }],
});
