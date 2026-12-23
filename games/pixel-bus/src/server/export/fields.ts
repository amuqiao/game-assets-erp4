// 清单的字段目录（B2-0013 §1）：清单条目可带的元数据字段，每个字段的含义、取值与 schema 只在这里写一次；档案只选、
// 不定义。能由原件推出的从原件推（`levelFacts`），档位取件的档位，难度读数取件属性。口径变了加新键，不改旧键。
import type { ExportSnapshotItem } from "@erp4/sdk";
import { z } from "@erp4/sdk";
import { type LevelFacts, MECHANISM_KINDS, sizeOf } from "../../shared/index.ts";

/** 取值的输入：已读过的一关。 */
export interface ManifestInput {
  readonly facts: LevelFacts;
  readonly item: ExportSnapshotItem;
  /** 来源画作件（快照里的直接来源）；没有时为 undefined。 */
  readonly artwork: ExportSnapshotItem | undefined;
}

interface ManifestField<S extends z.ZodType> {
  readonly title: string;
  readonly schema: S;
  readonly value: (input: ManifestInput) => z.output<S>;
}

const field = <S extends z.ZodType>(f: ManifestField<S>) => f;
const short = (sha256: string) => sha256.slice(0, 16);
const attribute = (item: ExportSnapshotItem, name: string) => item.attributes[name] ?? null;

/** 目录：键序即清单条目里的输出顺序。 */
export const MANIFEST_FIELDS = {
  tier: field({ title: "档位", schema: z.string(), value: ({ item }) => item.grade }),
  size: field({
    title: "预设尺寸",
    schema: z.string(),
    value: ({ facts }) => {
      const preset = sizeOf(facts.width, facts.height);
      if (preset === null) throw new Error(`no size preset is ${facts.width}×${facts.height}`);
      return preset.key;
    },
  }),
  mechanisms: field({
    title: "出现的机制",
    schema: z.array(z.enum(MECHANISM_KINDS)),
    value: ({ facts }) => [...facts.mechanisms],
  }),
  colors: field({ title: "颜色数", schema: z.int(), value: ({ facts }) => facts.colors }),
  cars: field({ title: "车数", schema: z.int(), value: ({ facts }) => facts.cars }),
  steps: field({ title: "步数（车数 − 双车对数）", schema: z.int(), value: ({ facts }) => facts.steps }),
  spec_key: field({
    title: "难度规格",
    schema: z.string().nullable(),
    value: ({ item }) => {
      const v = attribute(item, "spec_key");
      return typeof v === "string" ? v : null;
    },
  }),
  win_rate: field({
    title: "精测胜率",
    schema: z.number().nullable(),
    value: ({ item }) => {
      const v = attribute(item, "win_rate");
      return typeof v === "number" ? v : null;
    },
  }),
  item: field({
    title: "关卡件（level:原件 sha256 前 16 位）",
    schema: z.string(),
    value: ({ item }) => `level:${short(item.sha256)}`,
  }),
  artwork_item: field({
    title: "来源画作件（artwork:原件 sha256 前 16 位）",
    schema: z.string().nullable(),
    value: ({ artwork }) => (artwork === undefined ? null : `artwork:${short(artwork.sha256)}`),
  }),
} as const;

export type ManifestFieldKey = keyof typeof MANIFEST_FIELDS;
export const MANIFEST_FIELD_KEYS = Object.keys(MANIFEST_FIELDS) as [ManifestFieldKey, ...ManifestFieldKey[]];
