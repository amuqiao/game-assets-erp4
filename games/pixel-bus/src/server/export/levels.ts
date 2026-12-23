// 关卡交付包（B2-0013）：已发布册的快照 → 按导出档案打包。导出只管数据合同：每格是关卡、原件可读且见证能赢（坏关与
// 不可解的关不交给游戏），问题一次列全并定位到格；编册规则（曲线、节奏、先教后用）归分配与曲线，不在这里复查。
// 关卡文件的内容固定（`pixel-bus-published-level@2`，共享读取器 `readPublishedLevel`），档案只选清单元数据、附不附
// 解法与规则核对向量。纯函数、确定：同一代码、同一快照，字节相同（键序、数字格式、文件顺序都固定）。
import { createHash } from "node:crypto";
import {
  type ExportFile,
  type ExportOutput,
  type ExportProblem,
  type ExportSnapshot,
  type ExportSnapshotItem,
  jsonSchemaOf,
  z,
} from "@erp4/sdk";
import { PACK_FORMAT } from "../../shared/formats.ts";
import {
  type Level,
  levelFacts,
  levelJson,
  PALETTE,
  PUBLISHED_LEVEL_FORMAT,
  publishedLevelBody,
  RULES_VERSION,
  readLevelText,
  sizeOf,
} from "../../shared/index.ts";
import { PRODUCT_GRID_LIMITS } from "../../shared/sizes.ts";
import { MANIFEST_FIELDS } from "./fields.ts";
import target from "./level-receiver.json" with { type: "json" };
import type { ExportProfile } from "./profiles.ts";
import { RuleVector, ruleVector } from "./rule-vector.ts";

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
    width: z.int().min(1).max(38),
    height: z.int().min(1).max(52),
    palette: z.record(z.string(), z.string().regex(/^#[0-9a-f]{6}$/)),
    rows: z.array(z.string()),
  }),
  columns: z.array(z.array(Car)),
  level_seed: z.string().regex(/^(0|[1-9][0-9]{0,19})$/),
});

/** 本档案的清单合同：骨架字段 + 档案选的元数据字段（按目录顺序）。 */
export function manifestSchema(profile: ExportProfile) {
  const selected = Object.fromEntries(
    (Object.keys(MANIFEST_FIELDS) as (keyof typeof MANIFEST_FIELDS)[])
      .filter((key) => profile.manifest.includes(key))
      .map((key) => [key, MANIFEST_FIELDS[key].schema.meta({ description: MANIFEST_FIELDS[key].title })]),
  );
  return z.strictObject({
    format: z.literal(PACK_FORMAT),
    rules_version: z.literal(RULES_VERSION),
    receiver_digest: z.literal(RECEIVER_DIGEST),
    profile: z.strictObject({ key: z.literal(profile.key), digest: z.string() }),
    album: z.strictObject({
      id: z.string(),
      name: z.string(),
      revision: z.int(),
      published_at: z.string().nullable(),
    }),
    levels: z.array(
      z.strictObject({
        index: z.int().min(1),
        file: z.string(),
        fingerprint: z.string(),
        ...(profile.solutions ? { solution: z.string() } : {}),
        ...(profile.rule_vectors ? { rules: z.string() } : {}),
        ...selected,
      }),
    ),
  });
}

/** 包里的 schema 文件（单段文件名，一个文件一份 schema）。 */
function schemaFiles(profile: ExportProfile): ExportFile[] {
  const file = (name: string, schema: z.ZodType) => jsonFile(name, jsonSchemaOf(schema, "output"));
  return [
    file("manifest.schema.json", manifestSchema(profile)),
    file("level.schema.json", PublishedLevelFile),
    ...(profile.rule_vectors ? [file("rule-vector.schema.json", RuleVector)] : []),
  ];
}

/** 档案摘要：档案内容 + 它的 schema 文件字节；字段或布局一变摘要就变，对接方按 `key` + `digest` 认形状。 */
export function profileDigest(profile: ExportProfile): string {
  const canonical = JSON.stringify({ ...profile, manifest: [...profile.manifest].sort() });
  const schemas = schemaFiles(profile).map((f) => decoder.decode(f.bytes));
  return sha256(JSON.stringify([canonical, ...schemas])).slice(0, 12);
}

// ---- 打包 ------------------------------------------------------------------------------------------------------

/** 册里可交付的一关。 */
interface Entry {
  readonly number: number;
  readonly item: ExportSnapshotItem;
  readonly level: Level;
}

/** 读出全部关卡格；不是关卡、原件读不出或见证不赢的格记为问题（一次列全）。 */
function readEntries(snapshot: ExportSnapshot, problems: ExportProblem[]): Entry[] {
  const entries: Entry[] = [];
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
      entries.push({ number, item: cell.item, level: read.level });
    }
  });
  return entries;
}

const jsonFile = (name: string, value: unknown): ExportFile => ({
  name,
  bytes: encoder.encode(JSON.stringify(value)),
  media_type: JSON_TYPE,
});

/** 按档案导出：通过时输出清单、每关发布文件、按档案附的解法与规则核对向量，以及 schema 文件。 */
export function exportPack(snapshot: ExportSnapshot, profile: ExportProfile): ExportOutput {
  const problems: ExportProblem[] = [];
  const entries = readEntries(snapshot, problems);
  if (problems.length > 0) return { problems };
  const keys = (Object.keys(MANIFEST_FIELDS) as (keyof typeof MANIFEST_FIELDS)[]).filter((key) =>
    profile.manifest.includes(key),
  );
  const files: ExportFile[] = [];
  const levels = entries.map(({ number, item, level }) => {
    const body = publishedLevelBody(level);
    const file = `level-${number4(number)}.json`;
    files.push(jsonFile(file, { format: PUBLISHED_LEVEL_FORMAT, id: number, ...body }));
    if (profile.solutions)
      files.push({
        name: `solution-${number4(number)}.json`,
        bytes: encoder.encode(levelJson(level)),
        media_type: JSON_TYPE,
      });
    if (profile.rule_vectors) files.push(jsonFile(`rules-${number4(number)}.json`, ruleVector(level, number)));
    const source = item.sources.find((s) => s.role === "artwork");
    const input = {
      facts: levelFacts(level),
      item,
      artwork: source === undefined ? undefined : snapshot.sources[source.item_id],
    };
    return {
      index: number,
      file,
      fingerprint: sha256(JSON.stringify(body)).slice(0, 16),
      ...(profile.solutions ? { solution: `solution-${number4(number)}.json` } : {}),
      ...(profile.rule_vectors ? { rules: `rules-${number4(number)}.json` } : {}),
      ...Object.fromEntries(keys.map((key) => [key, MANIFEST_FIELDS[key].value(input)])),
    };
  });
  const manifest = {
    format: PACK_FORMAT,
    rules_version: RULES_VERSION,
    receiver_digest: RECEIVER_DIGEST,
    profile: { key: profile.key, digest: profileDigest(profile) },
    album: {
      id: snapshot.album.id,
      name: snapshot.album.name,
      revision: snapshot.album.revision,
      published_at: snapshot.album.published_at,
    },
    levels,
  };
  return { files: [jsonFile("manifest.json", manifest), ...files, ...schemaFiles(profile)] };
}
