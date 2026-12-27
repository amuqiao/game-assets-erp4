// 发布关卡册时读取原件并校验解法。交付只依赖游戏接收声明和可玩的关卡正文。
import { createHash } from "node:crypto";
import {
  type ExportFile,
  type ExportOutput,
  type ExportProblem,
  type ExportSnapshot,
  jsonSchemaOf,
  z,
} from "@erp4/sdk";
import { PACK_FORMAT } from "../../shared/formats.ts";
import {
  type Level,
  levelFacts,
  MECHANISM_KINDS,
  PALETTE,
  PUBLISHED_LEVEL_FORMAT,
  publishedLevelBody,
  RULES_VERSION,
  readLevelText,
  sizeOf,
} from "../../shared/index.ts";
import { PRODUCT_GRID_LIMITS } from "../../shared/sizes.ts";
import target from "./level-receiver.json" with { type: "json" };

const JSON_TYPE = "application/json";

const PALETTE_HEX = PALETTE.map((p) => p.hex);
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const number4 = (n: number) => String(n).padStart(4, "0");

// 消费端批准的精确规格。更改生产参数不能自动扩大交付范围。
const receiver = z
  .strictObject({
    version: z.int().positive(),
    format: z.literal(PACK_FORMAT),
    rules_version: z.literal(RULES_VERSION),
    sizes: z
      .array(z.tuple([z.int().min(1).max(PRODUCT_GRID_LIMITS.width), z.int().min(1).max(PRODUCT_GRID_LIMITS.height)]))
      .min(1),
  })
  .parse(target);
const accepted = new Set(
  receiver.sizes.map(([w, h]) => {
    const spec = sizeOf(w, h);
    if (!spec) throw new Error(`Unregistered receiver grid ${w}x${h}`);
    return spec.key;
  }),
);
if (accepted.size !== receiver.sizes.length) throw new Error("Repeated receiver grid");
export const RECEIVER_DIGEST = sha256(JSON.stringify(receiver));

// ---- 合同（JSON Schema 随包交付） -------------------------------------------------------------------------------

const Car = z.strictObject({
  color: z.string().regex(/^[a-zA-Y]$/),
  seats: z.int().min(1),
  freeze: z.int().min(1).optional(),
  pair: z
    .string()
    .regex(/^[a-z]$/)
    .optional(),
  mystery: z.literal(true).optional(),
  tunnel: z.int().min(1).optional(),
});

/** 发布关卡：玩家能拿到的全部关卡数据（没有见证）。严格合同以共享读取器 `readPublishedLevel` 为准。 */
export const PublishedLevelFile = z.strictObject({
  format: z.literal(PUBLISHED_LEVEL_FORMAT),
  id: z.int().min(1),
  artwork: z.strictObject({
    width: z.int().min(1).max(PRODUCT_GRID_LIMITS.width),
    height: z.int().min(1).max(PRODUCT_GRID_LIMITS.height),
    palette: z.record(z.string(), z.string().regex(/^#[0-9a-f]{6}$/)),
    rows: z.array(z.string()),
  }),
  columns: z.array(z.array(Car)),
  level_seed: z.string().regex(/^(0|[1-9][0-9]{0,19})$/),
});

export const ManifestSchema = z.strictObject({
  format: z.literal(PACK_FORMAT),
  rules_version: z.literal(RULES_VERSION),
  receiver_digest: z.literal(RECEIVER_DIGEST),
  album: z.strictObject({
    id: z.string().min(1),
    name: z.string().min(1),
    revision: z.int().nonnegative(),
    published_at: z.iso.datetime({ offset: true }),
  }),
  levels: z
    .array(
      z.strictObject({
        index: z.int().positive(),
        file: z.string(),
        fingerprint: z.string(),
        size: z.string(),
        mechanisms: z.array(z.enum(MECHANISM_KINDS)),
        colors: z.int(),
        cars: z.int(),
      }),
    )
    .min(1),
});

/** 读出全部关卡格；不是关卡、原件读不出或见证不赢的格记为问题（一次列全）。 */
function readEntries(snapshot: ExportSnapshot, problems: ExportProblem[]): Level[] {
  const entries: Level[] = [];
  let number = 0;
  snapshot.slots.forEach((slot, slot_index) => {
    for (const cell of slot.cells) {
      const at = { slot_index, cell_id: cell.cell_id };
      if (cell.item.product !== "level") {
        problems.push({
          ...at,
          code: "PIXEL_BUS_EXPORT_NOT_LEVEL",
          message: `「${cell.item.title}」是 ${cell.item.product}，不是关卡`,
        });
        continue;
      }
      number += 1;
      const label = `第 ${number} 关「${cell.item.title}」`;
      if (cell.item.attributes.usage !== "production") {
        problems.push({
          ...at,
          code: "PIXEL_BUS_EXPORT_NOT_PRODUCTION",
          message: `${label}：用途不是正式制作，不能发布`,
        });
        continue;
      }
      let text: string;
      try {
        text = decoder.decode(cell.item.content);
      } catch {
        problems.push({ ...at, code: "PIXEL_BUS_EXPORT_LEVEL_INVALID", message: `${label}：内容不是 UTF-8 文本` });
        continue;
      }
      const read = readLevelText(text, PALETTE_HEX);
      if (!read.ok) {
        for (const p of read.problems)
          problems.push({
            ...at,
            code: "PIXEL_BUS_EXPORT_LEVEL_INVALID",
            message: `${label}：${p.path === "" ? "" : `${p.path}：`}${p.message}`,
          });
        continue;
      }
      const { width, height } = read.level.artwork;
      const spec = sizeOf(width, height);
      if (!spec || !accepted.has(spec.key)) {
        problems.push({
          ...at,
          code: "PIXEL_BUS_EXPORT_LEVEL_INVALID",
          message: `${label}：游戏不接收 ${width}×${height} 的画作`,
        });
        continue;
      }
      entries.push(read.level);
    }
  });
  return entries;
}

const jsonFile = (name: string, value: unknown): ExportFile => ({
  name,
  bytes: encoder.encode(JSON.stringify(value)),
  media_type: JSON_TYPE,
});

/** 同一发布快照的文件顺序和字节固定。 */
export function exportPack(snapshot: ExportSnapshot): ExportOutput {
  const problems: ExportProblem[] = [];
  const entries = readEntries(snapshot, problems);
  if (problems.length > 0) return { problems };
  const files: ExportFile[] = [];
  const levels = entries.map((level, i) => {
    const index = i + 1;
    const body = publishedLevelBody(level);
    const file = `level-${number4(index)}.json`;
    files.push(jsonFile(file, { format: PUBLISHED_LEVEL_FORMAT, id: index, ...body }));
    const { size, mechanisms, colors, cars } = levelFacts(level);
    return { index, file, fingerprint: sha256(JSON.stringify(body)).slice(0, 16), size, mechanisms, colors, cars };
  });
  const { id, name, revision, published_at } = snapshot.album;
  const manifest = ManifestSchema.parse({
    format: PACK_FORMAT,
    rules_version: RULES_VERSION,
    receiver_digest: RECEIVER_DIGEST,
    album: { id, name, revision, published_at },
    levels,
  });
  return {
    files: [
      jsonFile("manifest.json", manifest),
      ...files,
      jsonFile("manifest.schema.json", jsonSchemaOf(ManifestSchema, "output")),
      jsonFile("level.schema.json", jsonSchemaOf(PublishedLevelFile, "output")),
    ],
  };
}
