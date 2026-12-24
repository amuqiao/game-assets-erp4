// 外部词库的本地接入。来源快照保持原词，游戏只维护用途映射，运行时没有网络请求。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "@erp4/sdk";

export const CATEGORY_TITLES = {
  animal: "动物",
  food: "食物与饮料",
  plant: "植物",
  object: "生活物品",
  vehicle: "交通工具",
  person: "人物与职业",
  fantasy: "幻想角色",
  scene: "场景与天气",
  activity: "动作与活动",
} as const;
export type VocabularyCategory = keyof typeof CATEGORY_TITLES;
export interface VocabularyTerm {
  readonly id: string;
  readonly name: string;
  readonly zh: string | null;
  readonly category: VocabularyCategory;
  readonly sources: readonly string[];
}
export const Category = z.enum(Object.keys(CATEGORY_TITLES) as [VocabularyCategory, ...VocabularyCategory[]]);
const corpus = z.record(z.string(), z.unknown());
const annotations = z.object({
  annotations: z.object({
    identity: z.object({ language: z.string() }),
    annotations: z.record(z.string(), z.object({ tts: z.array(z.string()).min(1).optional() })),
  }),
});
const normalize = (word: string) => word.trim().replace(/\s+/g, " ").toLowerCase();
const usable = (word: string) =>
  word.length > 0 && word.length <= 60 && /^[\x20-\x7e]+$/.test(word) && !/[;=]/.test(word);
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

/** Corpora 的每个 JSON 自带字段名。字段由接入声明指定，不能把对象、数字或别的分类当作词。 */
export function adaptCorpora(
  input: unknown,
  field: string,
  category: VocabularyCategory,
  origin: string,
): VocabularyTerm[] {
  const words = z.array(z.string().min(1)).min(1).parse(corpus.parse(input)[field]);
  return words.flatMap((raw) => {
    const name = normalize(raw);
    return usable(name) ? [{ id: `${category}:${name}`, name, zh: null, category, sources: [origin] }] : [];
  });
}

/** Emoji 官方 subgroup 决定词的用途，CLDR 提供中英文名称。缺少中文时如实保留 null。 */
export function adaptCldr(
  english: unknown,
  chinese: unknown,
  emojiTest: string,
  subgroups: Readonly<Record<string, VocabularyCategory>>,
  origin: string,
): VocabularyTerm[] {
  const en = annotations.parse(english).annotations;
  const zh = annotations.parse(chinese).annotations;
  if (en.identity.language !== "en" || zh.identity.language !== "zh") throw Error("CLDR annotation locale mismatch");
  let subgroup = "";
  const result: VocabularyTerm[] = [];
  for (const line of emojiTest.split("\n")) {
    if (line.startsWith("# subgroup: ")) subgroup = line.slice(12);
    const category = subgroups[subgroup];
    if (!category) continue;
    const match = /^([\dA-F ]+); fully-qualified\s*#/.exec(line);
    if (!match) continue;
    const key = String.fromCodePoint(
      ...(match[1] as string)
        .trim()
        .split(/\s+/)
        .map((point) => Number.parseInt(point, 16)),
    ).replaceAll("\ufe0f", "");
    const englishName = en.annotations[key]?.tts?.[0];
    if (englishName === undefined) continue;
    const name = normalize(englishName);
    if (!usable(name)) continue;
    result.push({
      id: `${category}:${name}`,
      name,
      zh: zh.annotations[key]?.tts?.[0] ?? null,
      category,
      sources: [`${origin}#${(match[1] as string).trim().replaceAll(" ", "-")}`],
    });
  }
  return result;
}

/** 精确词名去重，不推测同义词。跨用途同名保留各自的类别，避免场景混进道具。 */
export function mergeVocabulary(groups: readonly (readonly VocabularyTerm[])[]): VocabularyTerm[] {
  const merged = new Map<string, VocabularyTerm>();
  for (const term of groups.flat()) {
    const previous = merged.get(term.id);
    merged.set(
      term.id,
      previous
        ? {
            ...previous,
            zh: previous.zh ?? term.zh,
            sources: [...new Set([...previous.sources, ...term.sources])].sort(),
          }
        : term,
    );
  }
  return [...merged.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const ROOT = new URL("../data/vocabulary/", import.meta.url);
const declarationText = readFileSync(new URL("sources.json", ROOT), "utf8");
const declaration = z
  .object({
    adapter_version: z.literal(1),
    subgroups: z.record(z.string(), Category),
    sources: z.array(
      z.object({
        id: z.string().min(1),
        provider: z.enum(["corpora", "unicode", "cldr"]),
        revision: z.string().min(1),
        license: z.string().min(1),
        url: z.url(),
        file: z.string().regex(/^[a-zA-Z0-9.-]+$/),
        upstream_sha256: z.string().regex(/^[a-f0-9]{64}$/),
        category: Category.optional(),
        field: z.string().optional(),
      }),
    ),
  })
  .parse(JSON.parse(declarationText));
const snapshotsText = readFileSync(new URL("snapshots.json", ROOT), "utf8");
const snapshots = z
  .array(z.object({ id: z.string(), file: z.string(), upstream_sha256: z.string(), sha256: z.string() }))
  .parse(JSON.parse(snapshotsText));
if (snapshots.length !== declaration.sources.length) throw Error("Vocabulary snapshot count differs from declaration");
const loaded = new Map<string, string>();
for (const source of declaration.sources) {
  const snapshot = snapshots.find((row) => row.id === source.id);
  if (!snapshot || snapshot.file !== source.file || snapshot.upstream_sha256 !== source.upstream_sha256)
    throw Error(`Vocabulary snapshot declaration differs: ${source.id}`);
  const text = readFileSync(new URL(source.file, ROOT), "utf8");
  if (sha(text) !== snapshot.sha256) throw Error(`Vocabulary snapshot has changed: ${source.id}`);
  loaded.set(source.id, text);
}
const read = (id: string): string => {
  const text = loaded.get(id);
  if (text === undefined) throw Error(`Vocabulary source missing: ${id}`);
  return text;
};
const cldr = declaration.sources.find((source) => source.id === "cldr/en");
if (!cldr) throw Error("Missing English CLDR source");
const groups = declaration.sources.flatMap((source) => {
  if (source.provider !== "corpora" || !source.category) return [];
  if (!source.field) throw Error(`Corpora field is missing: ${source.id}`);
  return [adaptCorpora(JSON.parse(read(source.id)), source.field, source.category, `${source.id}@${source.revision}`)];
});
groups.push(
  adaptCldr(
    JSON.parse(read("cldr/en")),
    JSON.parse(read("cldr/zh")),
    read("unicode/emoji"),
    declaration.subgroups,
    `cldr@${cldr.revision}`,
  ),
);
export const VOCABULARY: readonly VocabularyTerm[] = mergeVocabulary(groups);
if (VOCABULARY.length === 0) throw Error("The vocabulary has no usable terms");
export const VOCAB_VERSION = sha(declarationText + snapshotsText).slice(0, 12);
