// 抽签与写画面（B2-0005 §1、§3，R59、R61）：程序按种子从数据文件的池里抽 CHOICES 个角色与 CHOICES 个搭配，连同格子、
// 透明或铺满、色数与用户的补充要求这些事实交给一个低推理的 `texts.generate` 子 Job；画什么、多复杂、背景怎么填都由
// 模型按模板里的判断标准决定，写出名称、小故事、主体与（铺满时）其余部分的英文描述；程序只校验结构与长度，不合格即
// 失败、不重写。种子决定候选（同种子同候选），候选与挑选都记进属性和报告。
import { z } from "@erp4/sdk";
import { SplitMix64 } from "../../../shared/index.ts";
import { ART_TITLE_MAX, SCENE_MAX, STORY_MAX, SUBJECT_MAX } from "../../job-schemas.ts";
import type { PairingKind } from "../../vocab.ts";
import { BANS_PLACEHOLDER, type PairingPool, type Pool } from "../../vocab-data.ts";
import type { ArtSize } from "../sizes.ts";

/** 每次给模型的角色数与搭配数（模型在 CHOICES² 个组合里挑一对）。 */
export const CHOICES = 4;
/** 写画面子 Job 的调用键。 */
export const WRITE_KEY = "write";
/** 写画面的推理强度：低推理、让模型发散。 */
export const WRITE_REASONING = "low";

/** `texts.generate` 的参数（ADR-0019 §9）里本游戏用到的部分（游戏只按类型名提交子 Job，自己写一份形状）。 */
export interface TextsGenerateRequest {
  readonly messages: readonly { readonly role: "system" | "user"; readonly content: string }[];
  readonly output:
    | { readonly kind: "TEXT" }
    | { readonly kind: "JSON"; readonly name: string; readonly schema: Readonly<Record<string, unknown>> };
  readonly max_output_tokens: number;
  readonly reasoning_effort?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
}

/** 抽到的一个角色或搭配：池 id 与词。 */
export interface Drawn {
  readonly pool: string;
  readonly word: string;
}
export interface DrawnPairing extends Drawn {
  readonly kind: PairingKind;
}
/** 一次抽签：给模型挑的角色与搭配。 */
export interface Draw {
  readonly characters: readonly Drawn[];
  readonly pairings: readonly DrawnPairing[];
}

/** 一张画作画什么：名称、小故事、主体与其余部分的英文描述、它来自的角色与搭配（手写的没有小故事与来源）。 */
export interface Picture {
  readonly title: string;
  readonly story_zh: string | null;
  readonly subject_en: string;
  /** 铺满时主体以外画什么；透明留空、或模型/手写认为不需要时为 null。 */
  readonly scene_en: string | null;
  readonly character_pool: string | null;
  readonly character: string | null;
  readonly pairing: string | null;
  readonly kind: PairingKind | null;
}

/** 在还有词的池里均匀抽一个池，再在池里抽一个词；抽过的词从所有池拿掉（同词跨池也只抽一次）；抽空了返回 null。 */
function drawOne(rng: SplitMix64, remaining: Map<string, string[]>): Drawn | null {
  const open = [...remaining].filter(([, words]) => words.length > 0);
  if (open.length === 0) return null;
  const [pool, words] = open[rng.below(open.length)] as [string, string[]];
  const word = words[rng.below(words.length)] as string;
  for (const [id, list] of remaining)
    remaining.set(
      id,
      list.filter((w) => w.toLowerCase() !== word.toLowerCase()),
    );
  return { pool, word };
}

function drawMany(rng: SplitMix64, pools: readonly Pool[]): Drawn[] {
  const remaining = new Map(pools.map((p) => [p.id, [...p.available]]));
  const drawn: Drawn[] = [];
  for (let i = 0; i < CHOICES; i += 1) {
    const one = drawOne(rng, remaining);
    if (one === null) break;
    drawn.push(one);
  }
  return drawn;
}

/**
 * 按种子各抽至多 CHOICES 个角色与搭配（先均匀抽池，再在池里抽词，不重复）；池里的可用词不够时有几个给几个，一个都没有
 * 返回 null。池按数据文件的顺序参与，参数只做筛选。
 */
export function drawChoices(
  characterPools: readonly Pool[],
  pairingPools: readonly PairingPool[],
  seed: number,
): Draw | null {
  const rng = new SplitMix64(BigInt(seed));
  const characters = drawMany(rng, characterPools);
  const kindOf = new Map(pairingPools.map((p) => [p.id, p.kind]));
  const pairings = drawMany(rng, pairingPools).map((d) => ({ ...d, kind: kindOf.get(d.pool) as PairingKind }));
  return characters.length === 0 || pairings.length === 0 ? null : { characters, pairings };
}

/** 写画面的 system prompt：模板的 `{{bans}}` 处，有生效的画面禁令时填一条「Never write about」，没有就留空。 */
export const pictureSystemPrompt = (template: string, bans: readonly string[]): string =>
  template.replace(BANS_PLACEHOLDER, bans.length === 0 ? "" : `- Never write about ${bans.join("; ")}.\n`);

const transparentOf = (size: ArtSize) => size.composition === "SUBJECT";

/**
 * 写画面的输出：挑的角色与搭配是候选的枚举（strict 结构化输出与假供应商都只能从候选里挑），其余是字符串；铺满时多一项
 * `scene_en`（可为空串），透明留空时没有这一项（没有可填的地方）。
 */
const writtenOf = (draw: Draw, transparent: boolean) => {
  const base = {
    // 先数格子再写（低推理模型用结构化输出先列部件与像素数）；只进报告里的写画面原样 JSON，程序不读。
    plan: z.string(),
    character: z.enum(draw.characters.map((c) => c.word) as [string, ...string[]]),
    pairing: z.enum(draw.pairings.map((p) => p.word) as [string, ...string[]]),
    title: z.string(),
    story_zh: z.string(),
    subject_en: z.string(),
  };
  return transparent ? z.strictObject(base) : z.strictObject({ ...base, scene_en: z.string() });
};

/** `texts.generate` 的参数：程序给的事实（格子、透明或铺满、色数、候选、补充要求）；要 JSON。 */
export function writeRequest(
  draw: Draw,
  size: ArtSize,
  colors: number,
  brief: string | null,
  template: string,
  bans: readonly string[],
): TextsGenerateRequest {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(writtenOf(draw, transparentOf(size))) as Record<
    string,
    unknown
  >;
  return {
    messages: [
      { role: "system", content: pictureSystemPrompt(template, bans) },
      {
        role: "user",
        content: JSON.stringify({
          grid: `${size.width}x${size.height}`,
          background: transparentOf(size) ? "transparent" : "filled",
          colors,
          characters: draw.characters.map((c) => ({ pool: c.pool, character: c.word })),
          pairings: draw.pairings.map((p) => ({ pairing: p.word, kind: p.kind })),
          ...(brief === null ? {} : { request: brief }),
        }),
      },
    ],
    output: { kind: "JSON", name: "bead_picture", schema },
    max_output_tokens: 2_000,
    reasoning_effort: WRITE_REASONING,
  };
}

/** 英文描述只用可打印 ASCII：进生图提示词；主体描述也是可读性评审（本机英文 CLIP）的标签。 */
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;

/**
 * 校验模型写的画面：结构（挑的角色与搭配必须是给的候选，原样）、长度、英文描述只用英文字符。合格时返回画面，否则逐条
 * 中文原因。写法（一个主角、复杂度与背景的取舍、中文名只用中文）只写进提示词，不在这里卡。
 */
export function checkPicture(
  draw: Draw,
  size: ArtSize,
  output: unknown,
): { readonly ok: true; readonly picture: Picture } | { readonly ok: false; readonly reasons: string[] } {
  const parsed = writtenOf(draw, transparentOf(size)).safeParse(output);
  if (!parsed.success)
    return {
      ok: false,
      reasons: parsed.error.issues.map((i) => `结构不合：${i.path.map(String).join(".") || "(根)"}：${i.message}`),
    };
  const t = {
    title: parsed.data.title.trim(),
    story_zh: parsed.data.story_zh.trim(),
    subject_en: parsed.data.subject_en.trim(),
    scene_en: "scene_en" in parsed.data ? String(parsed.data.scene_en).trim() : "",
  };
  const reasons: string[] = [];
  const character = draw.characters.find((c) => c.word === parsed.data.character);
  const pairing = draw.pairings.find((p) => p.word === parsed.data.pairing);
  if (t.title.length < 1 || t.title.length > ART_TITLE_MAX)
    reasons.push(`名称 ${t.title.length} 字，须 1–${ART_TITLE_MAX} 字`);
  if (t.story_zh.length < 1 || t.story_zh.length > STORY_MAX)
    reasons.push(`小故事 ${t.story_zh.length} 字，须 1–${STORY_MAX} 字`);
  if (t.subject_en.length < 1 || t.subject_en.length > SUBJECT_MAX)
    reasons.push(`英文描述 ${t.subject_en.length} 个字符，须 1–${SUBJECT_MAX} 个`);
  if (t.subject_en.length > 0 && !PRINTABLE_ASCII.test(t.subject_en))
    reasons.push("英文描述只能用英文字符（可读性评审只认英文）");
  if (t.scene_en.length > SCENE_MAX) reasons.push(`英文其余部分 ${t.scene_en.length} 个字符，须 ≤ ${SCENE_MAX} 个`);
  if (t.scene_en.length > 0 && !PRINTABLE_ASCII.test(t.scene_en)) reasons.push("英文其余部分只能用英文字符");
  if (reasons.length > 0 || character === undefined || pairing === undefined) return { ok: false, reasons };
  return {
    ok: true,
    picture: {
      title: t.title,
      story_zh: t.story_zh,
      subject_en: t.subject_en,
      scene_en: t.scene_en === "" ? null : t.scene_en,
      character_pool: character.pool,
      character: character.word,
      pairing: pairing.word,
      kind: pairing.kind,
    },
  };
}
