// Job 参数与结果的 zod 合同（B2-0004、B2-0005）。根 Job 的参数给人填（都有中文标题）。关卡数据的结构与
// `bead-bus2-level@2` 同形（B2-0003 §1）；这里只管 Job 边界的形状，合法性与见证重放由关卡读取器负责。
// v2 出关（level_make / level_build / level_measure / levels_make）的合同由出关编排段（C 段）重写；规格的形状在
// `spec.ts`。
import { choice, evidenceRef, itemRef, z } from "@erp4/sdk";
import { CURVE_ROWS, LEVEL_LIMITS, rowTitle, SEAT_MAX } from "../shared/index.ts";
import { ART_SIZES, artSizeTitle } from "./art/sizes.ts";

const UINT32_MAX = 2 ** 32 - 1;
const UINT64_MAX = (1n << 64n) - 1n;

/** 曲线行，选项带中文说明（B2-0005 §1）。 */
export const RowKey = choice(Object.fromEntries(CURVE_ROWS.map((row) => [row.key, rowTitle(row)])));

/** 32 位种子（`ctx.seed()` 同宽）。 */
export const Seed32 = z.int().min(0).max(UINT32_MAX);

/** uint64 十进制字符串（`level_seed` 与种子流的输出）。 */
export const Uint64 = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,19})$/)
  .refine((value) => BigInt(value) <= UINT64_MAX, "exceeds uint64");

const ColorKey = z.string().regex(/^[a-z]$/);
const Side = z.int().min(LEVEL_LIMITS.side.min).max(LEVEL_LIMITS.side.max);

/** 内嵌画作：调色板（单字母键 → `#rrggbb`）与行字符串（`.` 为空格）。 */
export const ArtworkGrid = z.strictObject({
  width: Side,
  height: Side,
  palette: z.record(ColorKey, z.string().regex(/^#[0-9a-f]{6}$/)),
  rows: z.array(z.string()).min(LEVEL_LIMITS.side.min).max(LEVEL_LIMITS.side.max),
});

export const Car = z.strictObject({ color: ColorKey, seats: z.int().min(1).max(SEAT_MAX) });

/** 各列车队（机制字段的形状随出关合同在 C 段补；合法性以关卡读取器为准）。 */
export const Columns = z.array(z.array(Car).min(1)).min(LEVEL_LIMITS.columns.min).max(LEVEL_LIMITS.columns.max);

// ---- 主题（B2-0004） ----------------------------------------------------------------------------------------------

export const THEME_TITLE_MAX = 20;
export const THEME_TEXT_MAX = 80;

export const ThemeRecordParams = z.strictObject({
  title: z.string().min(1).max(THEME_TITLE_MAX).meta({ title: "主题", description: "中文主题，如「红苹果」" }),
  subject_en: z
    .string()
    .min(1)
    .max(THEME_TEXT_MAX)
    .meta({ title: "英文主体描述", description: "进生图提示词，如 a red apple with one green leaf" }),
  style_hint: z
    .string()
    .min(1)
    .max(THEME_TEXT_MAX)
    .optional()
    .meta({ title: "风格提示", description: "可选，英文，如 cute, rounded" }),
});

// ---- 画作（B2-0005） ----------------------------------------------------------------------------------------------

const themeParam = itemRef("theme").meta({ title: "主题" });
/** 预设尺寸，选项带中文说明（B2-0005 §2）。 */
export const ArtSizeKey = choice(Object.fromEntries(ART_SIZES.map((s) => [s.key, artSizeTitle(s)])));
const sizeParam = ArtSizeKey.meta({
  title: "预设尺寸",
  description: "决定提示词模板（17×18 单主体留空，其余铺满场景）、提示词颜色数与颜色区间",
});

export const ArtGenerateParams = z.strictObject({ theme: themeParam, size: sizeParam });

export const ArtSelectParams = z.strictObject({
  theme: themeParam,
  evidence: z.array(evidenceRef()).min(1).max(2).meta({ title: "候选图证据", description: "已买的 1–2 张候选图" }),
  size: sizeParam,
});
