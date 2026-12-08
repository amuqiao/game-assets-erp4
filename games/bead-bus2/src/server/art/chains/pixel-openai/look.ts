// OpenAI 像素画的抽签池（B2-0005 §1）：背景场景、配饰、配色方案、颜色数四个加权池，数据在 `data/pixel-look.json`，
// 是唯一来源，直接改；加载时严格校验，不合即启动失败。每张候选按子种子从各池加权抽一个（同种子同结果）。文件内容的
// 短哈希 `version` 记进画作的数据版本，改池不必改代码，也不必升链路版本。
import { createHash } from "node:crypto";
import { z } from "@erp4/sdk";
import { SplitMix64 } from "../../../../shared/random.ts";
import lookJson from "../../../data/pixel-look.json" with { type: "json" };

const PRINTABLE = z
  .string()
  .regex(/^[\x20-\x7e]+$/)
  .refine((s) => s.trim() === s && s.length > 0, "must be trimmed and non-empty");
const Weight = z.int().min(1);
const pool = <T extends z.ZodType>(item: T) =>
  z.strictObject({ name: z.string().min(1), note: z.string(), items: z.array(item).min(1) });
const Phrase = z.strictObject({ en: PRINTABLE, weight: Weight });
const LookFile = z.strictObject({
  scenes: pool(Phrase),
  accessories: pool(Phrase),
  schemes: pool(Phrase),
  color_counts: pool(z.strictObject({ colors: z.int().min(2).max(19), weight: Weight })),
});

export type LookData = z.output<typeof LookFile> & { readonly version: string };

/** 解析并校验；同一池里的词或颜色数重复也算不合（列出全部问题）。 */
export function parseLookData(input: unknown): LookData {
  const data = LookFile.parse(input);
  const problems: string[] = [];
  for (const [key, keys] of [
    ["scenes", data.scenes.items.map((i) => i.en.toLowerCase())],
    ["accessories", data.accessories.items.map((i) => i.en.toLowerCase())],
    ["schemes", data.schemes.items.map((i) => i.en.toLowerCase())],
    ["color_counts", data.color_counts.items.map((i) => String(i.colors))],
  ] as const)
    for (const d of new Set(keys.filter((v, i) => keys.indexOf(v) !== i)))
      problems.push(`${key}: "${d}" is listed more than once`);
  if (problems.length > 0) throw new Error(`invalid bead-bus2 pixel look data:\n${problems.join("\n")}`);
  return { ...data, version: createHash("sha256").update(JSON.stringify(input)).digest("hex").slice(0, 12) };
}

/** 当前的数据（模块加载时解析一次）。 */
export const LOOK: LookData = parseLookData(lookJson);

/** 按权重抽一项：抽一张 [0, 总权重) 的票，按文件顺序落到哪项算哪项。 */
export function weighted<T extends { readonly weight: number }>(rng: SplitMix64, items: readonly T[]): T {
  let ticket = rng.below(items.reduce((sum, i) => sum + i.weight, 0));
  const picked = items.find((i) => {
    ticket -= i.weight;
    return ticket < 0;
  });
  if (picked === undefined) throw new Error("weighted draw fell outside the weights");
  return picked;
}

/** 一张候选抽到的场景、配饰与配色（英文短语）。 */
export interface Look {
  readonly scene: string;
  readonly accessory: string;
  readonly scheme: string;
}

/** 一张候选的场景、配饰与配色：按子种子抽（配色最后抽，加它不改场景与配饰）。 */
export function pixelLook(seed: bigint, data: LookData = LOOK): Look {
  const rng = new SplitMix64(seed);
  const scene = weighted(rng, data.scenes.items).en;
  const accessory = weighted(rng, data.accessories.items).en;
  return { scene, accessory, scheme: weighted(rng, data.schemes.items).en };
}

/** 颜色数用子种子的独立流（与场景、配色的流错开），加它不改已有的抽签结果。 */
const COLOR_STREAM = 0x636f6c6f72n;

/** 按子种子加权抽一张候选的颜色数。 */
export function drawColorCount(seed: bigint, data: LookData = LOOK): number {
  return weighted(new SplitMix64(seed ^ COLOR_STREAM), data.color_counts.items).colors;
}
