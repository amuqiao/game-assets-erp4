// Job 参数与结果的 zod 合同（B2-0004、B2-0005、B2-0010）。根 Job 的参数给人填（都有中文标题）。关卡数据的结构与
// `bead-bus2-level@2` 同形（B2-0003 §1）；这里只管 Job 边界的形状，合法性与见证重放由关卡读取器负责；规格的形状在
// `spec.ts`。出关子 Job（`level_build` / `level_measure`）的参数带齐网格、车队与规格，不读来源件（B2-0010 §3）。
import { choice, evidenceRef, itemRef, z } from "@erp4/sdk";
import { DOCKS, LEVEL_LIMITS, PALETTE_KEY_PATTERN, SEAT_MAX } from "../shared/index.ts";
import { PICK_CRAFTS } from "./art/pick-craft.ts";
import { KnobParams, knobProblems } from "./art/procedural/knobs.ts";
import {
  DEFAULT_PROCESS_CRAFTS,
  LOOP_CANDIDATES,
  LOOP_KEEP,
  LOOP_STEPS,
  PROCESS_CRAFTS,
  PROCESS_VARIANTS,
} from "./art/process/index.ts";
import { PROMPT_CRAFTS, promptCraftsProblem } from "./art/prompt/craft.ts";
import { ART_SIZES, artSizeByKey, artSizeTitle, withTransparent } from "./art/sizes.ts";
import { SpecArg, SpecParams } from "./spec.ts";
import { VOCAB } from "./vocab-data.ts";

const UINT32_MAX = 2 ** 32 - 1;
const UINT64_MAX = (1n << 64n) - 1n;

/** 32 位种子（`ctx.seed()` 同宽）。 */
export const Seed32 = z.int().min(0).max(UINT32_MAX);

/** uint64 十进制字符串（`level_seed` 与种子流的输出）。 */
export const Uint64 = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,19})$/)
  .refine((value) => BigInt(value) <= UINT64_MAX, "exceeds uint64");

const ColorKey = z.string().regex(PALETTE_KEY_PATTERN);
const Side = z.int().min(LEVEL_LIMITS.side.min).max(LEVEL_LIMITS.side.max);

/** 内嵌画作：调色板（单字母键 → `#rrggbb`）与行字符串（`.` 为空格）。 */
export const ArtworkGrid = z.strictObject({
  width: Side,
  height: Side,
  palette: z.record(ColorKey, z.string().regex(/^#[0-9a-f]{6}$/)),
  rows: z.array(z.string()).min(LEVEL_LIMITS.side.min).max(LEVEL_LIMITS.side.max),
});

export const Car = z.strictObject({ color: ColorKey, seats: z.int().min(1).max(SEAT_MAX) });

/** 关卡里的车：颜色、座位与可选的机制字段（B2-0003 §2；取值的合法性以关卡读取器为准）。 */
export const LevelCar = Car.extend({
  freeze: z.int().min(1).exactOptional(),
  pair: ColorKey.exactOptional(),
  mystery: z.literal(true).exactOptional(),
  tunnel: z.int().min(1).exactOptional(),
});

/** 各列车队（带机制字段；合法性以关卡读取器为准）。 */
export const Columns = z.array(z.array(LevelCar).min(1)).min(LEVEL_LIMITS.columns.min).max(LEVEL_LIMITS.columns.max);

// ---- 画作（B2-0005） ----------------------------------------------------------------------------------------------

/** 画作名称（中文）的长度上限。 */
export const ART_TITLE_MAX = 20;
/** 小故事的长度上限（字）：只防写成一大段。 */
export const STORY_MAX = 100;
/**
 * 英文画面描述的长度上限：只防写成一大段。取 180：加上可读性标签的前缀（`pixel art of `，13 个字符）不超过平台
 * `images.match` 的 200 字符。
 */
export const SUBJECT_MAX = 180;
/**
 * 铺满时主体以外部分的英文描述长度上限：只防写成一大段。模板要求一句话、至多 180 字符；模型数不准字符（实测
 * 3/15 超到 193–202），这里留余量，不因多几个字符就让整张画失败。
 */
export const SCENE_MAX = 300;
/** 补充要求的长度上限（字符）：只防写成一大段。 */
export const BRIEF_MAX = 200;
/** 角色与搭配原文的长度上限。 */
export const WORD_MAX = 60;

const poolChoice = (pools: readonly { id: string; name: string }[], title: string) =>
  z
    .array(choice(Object.fromEntries(pools.map((p) => [p.id, p.name]))))
    .min(1)
    .refine((list) => new Set(list).size === list.length, { message: `${title}不能重复` })
    .optional()
    .meta({ title, description: `可多选；不选在全部${title}里均匀抽` });

/** 预设尺寸，选项带中文说明（B2-0005 §2）。 */
export const ArtSizeKey = choice(Object.fromEntries(ART_SIZES.map((s) => [s.key, artSizeTitle(s)])));
const sizeParam = ArtSizeKey.meta({
  title: "预设尺寸",
  description: "决定写画面的取舍（17×18 只画角色本身，其余角色加姿势与至多一个道具）、构图、提示词颜色数与颜色区间",
});
const transparentParam = z.boolean().optional().meta({
  title: "透明留空",
  description:
    "开：单主体、透明背景、边上留空（前期上手关，如 17×18、24×28）；关：铺满、不透明的花纹背景。不填按尺寸：17×18 开，其余关",
});
const artTitle = z
  .string()
  .min(1)
  .max(ART_TITLE_MAX)
  .meta({ title: "名称", description: "画作的中文名，如「茶壶小船」；不带序号与尺寸" });

/** 生图张数（R36、R46）：1–4，默认 1；每张按加工工艺出若干候选（R64），都不准入即失败。 */
export const ART_CANDIDATES = { min: 1, max: 4, default: 1 } as const;

/** 加工（B2-0005 §4.3，R64、R65）：跑哪些加工工艺、有随机工序的工艺各出几个变体、回环至多几步、每步入围与保留几个。 */
export const ProcessParams = z.strictObject({
  crafts: z
    .array(PROCESS_CRAFTS.choice())
    .min(1)
    .default([...DEFAULT_PROCESS_CRAFTS])
    .refine((crafts) => new Set(crafts).size === crafts.length, "加工工艺不能重复")
    .meta({
      title: "加工工艺",
      description: `每张原图按这些加工工艺各起一条链路；默认 ${DEFAULT_PROCESS_CRAFTS.map((k) => PROCESS_CRAFTS.get(k).title).join("、")}；新工艺先在这里点名对比，赢了再进默认`,
    }),
  variants: z
    .int()
    .min(PROCESS_VARIANTS.min)
    .max(PROCESS_VARIANTS.max)
    .default(PROCESS_VARIANTS.default)
    .meta({
      title: "变体数",
      description: `固定段里有随机工序的工艺（如补线 → 拆块）按种子各出几个变体（${PROCESS_VARIANTS.min}–${PROCESS_VARIANTS.max}，默认 ${PROCESS_VARIANTS.default}）；确定的工艺只出 1 个`,
    }),
  loop_steps: z
    .int()
    .min(LOOP_STEPS.min)
    .max(LOOP_STEPS.max)
    .default(LOOP_STEPS.default)
    .meta({
      title: "回环步数",
      description: `每条链路在固定段之后按画面读数至多再加工几步（${LOOP_STEPS.min}–${LOOP_STEPS.max}，默认 ${LOOP_STEPS.default}，0 关闭）；没有更好的即停，命中即停`,
    }),
  loop_candidates: z
    .int()
    .min(LOOP_CANDIDATES.min)
    .max(LOOP_CANDIDATES.max)
    .default(LOOP_CANDIDATES.default)
    .meta({
      title: "每步入围数",
      description: `回环每步粗筛后入围、按默认局数细量的尝试数（${LOOP_CANDIDATES.min}–${LOOP_CANDIDATES.max}，默认 ${LOOP_CANDIDATES.default}）`,
    }),
  loop_keep: z
    .int()
    .min(LOOP_KEEP.min)
    .max(LOOP_KEEP.max)
    .default(LOOP_KEEP.default)
    .meta({
      title: "每步保留数",
      description: `回环每步保留几个状态往下走，链路最后交出同样个数的候选（${LOOP_KEEP.min}–${LOOP_KEEP.max}，默认 ${LOOP_KEEP.default}）`,
    }),
});

const processParam = ProcessParams.prefault({}).meta({
  title: "加工",
  description:
    "切格合并后的加工：每条链路 = 原图 × 加工工艺 × 变体，固定段之后按画面读数回环（每步入围、保留若干个）；全部链路交出的候选一起挑一个；留空取默认",
  "x-parameter-role": "TUNING",
});

/**
 * 生成画作（B2-0005 §3，R59）：默认按种子抽角色与搭配、文本模型挑一对写画面；手写时给名称与英文描述（两项同给），不抽签、
 * 不调文本模型。
 */
export const ArtGenerateParams = z
  .strictObject({
    size: sizeParam,
    character_pools: poolChoice(VOCAB.characterPools, "角色池"),
    pairing_pools: poolChoice(VOCAB.pairingPools, "搭配池"),
    seed: Seed32.optional().meta({
      title: "种子",
      description:
        "决定抽到哪几个角色与搭配给模型挑，以及不填色数时的色数；同参数同种子抽到同样的候选与色数；不填取任务自带的种子",
    }),
    colors: z.int().min(1).max(64).optional().meta({
      title: "色数",
      description:
        "提示词要求的颜色数，须在该尺寸的颜色区间内（留空时是主体的颜色数，铺满时含背景）。画作色数是它能出的关卡色数上限（出关只合并、不加色），画作库要有多有少，不填由种子在区间里抽",
    }),
    title: artTitle.optional().meta({ title: "手写名称", description: "与手写英文描述同给：不抽签、不调文本模型" }),
    subject_en: z
      .string()
      .min(1)
      .max(SUBJECT_MAX)
      .regex(/^[\x20-\x7e]+$/)
      .optional()
      .meta({
        title: "手写英文描述",
        description:
          "与手写名称同给：画面主体（一个角色，可带姿势与所持之物），不写背景；进生图提示词，也是可读性评审的标准答案",
      }),
    scene_en: z
      .string()
      .min(1)
      .max(SCENE_MAX)
      .regex(/^[\x20-\x7e]+$/)
      .optional()
      .meta({
        title: "手写英文其余部分",
        description: "手写且铺满时可给：主体以外画什么（花纹、边框、简单场景等）；不给由生图模型自定",
      }),
    brief: z.string().trim().min(1).max(BRIEF_MAX).optional().meta({
      title: "补充要求",
      description:
        "交给写画面的模型，由它融进画面，如「冬天下雪」「夜晚，安静一点」「不要背景花纹」；不改格子、透明与色数；手写时不可用",
    }),
    transparent: transparentParam,
    candidates: z.int().min(ART_CANDIDATES.min).max(ART_CANDIDATES.max).default(ART_CANDIDATES.default).meta({
      title: "生图张数",
      description:
        "买几张原图（1–4，默认 1）：第 i 张用第 i 个画风工艺；每张按加工工艺出若干候选，全部候选一起按画面规格挑；都不准入即失败",
    }),
    prompt_crafts: z.array(PROMPT_CRAFTS.choice()).min(1).optional().meta({
      title: "画风工艺",
      description:
        "每张原图的画法，第 i 张用第 i 个，不得重复、不得少于生图张数；分块背景只用于铺满。不填：铺满依次取分块背景 + 两级明暗、分块背景、两级明暗，留空依次取两级明暗、粗线平涂",
      "x-parameter-role": "TUNING",
    }),
    process: processParam,
    readability: z.boolean().default(true).meta({
      title: "评审可读性",
      description:
        "用本机图文匹配模型评审每张准入候选在该格数下认不认得出，读数进报告与属性、供调优汇总；不参与准入与挑选，免费。本机没有模型时记为未测（运行 ./run.sh models 下载）",
    }),
  })
  .refine((p) => (p.title === undefined) === (p.subject_en === undefined), {
    message: "手写名称与手写英文描述要同给或同不给",
    path: ["subject_en"],
  })
  .refine((p) => p.title === undefined || (p.character_pools === undefined && p.pairing_pools === undefined), {
    message: "手写时不抽签，不要给角色池与搭配池",
    path: ["title"],
  })
  .refine((p) => p.title === undefined || p.brief === undefined, {
    message: "手写时不调文本模型，补充要求没有地方生效；把要求直接写进英文描述",
    path: ["brief"],
  })
  .refine((p) => p.scene_en === undefined || p.title !== undefined, {
    message: "英文其余部分只在手写时给",
    path: ["scene_en"],
  })
  .refine(
    (p) => p.scene_en === undefined || withTransparent(artSizeByKey(p.size), p.transparent).composition === "SCENE",
    { message: "透明留空没有背景，不要给英文其余部分", path: ["scene_en"] },
  )
  .superRefine((p, ctx) => {
    const { composition } = withTransparent(artSizeByKey(p.size), p.transparent);
    const problem = promptCraftsProblem(composition, p.candidates, p.prompt_crafts);
    if (problem !== null) ctx.addIssue({ code: "custom", message: problem, path: ["prompt_crafts"] });
  })
  .refine(
    (p) => {
      if (p.colors === undefined) return true;
      const { min, max } = artSizeByKey(p.size).colors;
      return p.colors >= min && p.colors <= max;
    },
    { message: "色数须在该尺寸的颜色区间内", path: ["colors"] },
  );

export const ArtSelectParams = z
  .strictObject({
    title: artTitle,
    evidence: z
      .array(evidenceRef())
      .min(1)
      .max(ART_CANDIDATES.max)
      .meta({ title: "候选图证据", description: `已买的 1–${ART_CANDIDATES.max} 张候选图` }),
    prompt_crafts: z.array(PROMPT_CRAFTS.choice()).optional().meta({
      title: "画风工艺",
      description:
        "复用已买原图时照抄当初每张原图的画风工艺（第 i 个对应第 i 张证据，个数与证据相同），画作属性与报告照样按工艺归因、供提示词调优汇总；版本按当前登记的记。不填即不归因",
    }),
    size: sizeParam,
    transparent: transparentParam,
    seed: Seed32.optional().meta({
      title: "种子",
      description: "决定加工变体（拆块怎么切、换哪种近色）；不填取任务自带的种子，实际用的种子写进报告",
    }),
    process: processParam,
  })
  .refine((p) => p.prompt_crafts === undefined || p.prompt_crafts.length === p.evidence.length, {
    message: "画风工艺的个数须与候选图证据相同",
    path: ["prompt_crafts"],
  });

/** 程序生图的候选数与产出数（B2-0016 §5）。 */
export const PROCEDURAL_CANDIDATES = { min: 1, max: 16, default: 4 } as const;
export const PROCEDURAL_COUNT = { default: 2 } as const;
/** 程序生图首版只开的尺寸。 */
export const PROCEDURAL_SIZES = ["s38x52"] as const;

/**
 * 程序生图（B2-0016 §5）：候选参数（尺寸、候选数、种子与结构旋钮）+ 选择参数（产出数、挑选规则）。旋钮可给定值、区间
 * 或不填，区间与不填时按候选由种子抽。
 */
export const ArtProceduralParams = z
  .strictObject({
    size: choice(Object.fromEntries(PROCEDURAL_SIZES.map((key) => [key, artSizeTitle(artSizeByKey(key))]))).meta({
      title: "预设尺寸",
      description: "首版只开 38×52（铺满）",
    }),
    candidates: z
      .int()
      .min(PROCEDURAL_CANDIDATES.min)
      .max(PROCEDURAL_CANDIDATES.max)
      .default(PROCEDURAL_CANDIDATES.default)
      .meta({
        title: "候选数",
        description: `出几张候选（${PROCEDURAL_CANDIDATES.min}–${PROCEDURAL_CANDIDATES.max}，默认 ${PROCEDURAL_CANDIDATES.default}）；加候选数不改前面的候选`,
      }),
    seed: Seed32.optional().meta({
      title: "种子",
      description: "同参数同种子同图；不填取任务自带的种子，实际用的种子写进名称与报告",
    }),
    ...KnobParams,
    count: z
      .int()
      .min(1)
      .default(PROCEDURAL_COUNT.default)
      .meta({
        title: "产出数",
        description: `从候选里挑出几张落成画作（不超过候选数，默认 ${PROCEDURAL_COUNT.default}）`,
      }),
    pick_craft: PICK_CRAFTS.choice()
      .default("admitted")
      .meta({ title: "挑选规则", description: "按评估结果怎么挑；默认「准入 → 序号小」（标定期画面区间还没有依据）" }),
  })
  .superRefine((p, issue) => {
    if (p.count > p.candidates)
      issue.addIssue({ code: "custom", path: ["count"], message: `产出数 ${p.count} 超过候选数 ${p.candidates}` });
    for (const message of knobProblems(p)) issue.addIssue({ code: "custom", path: ["regions"], message });
  });

// ---- 出关（B2-0010） ----------------------------------------------------------------------------------------------

/** 候选数（R32、R35）：每个候选一个 `level_build` 子 Job。 */
export const CANDIDATES = { min: 1, max: 64, default: 1 } as const;
/** 每关产出数。 */
export const LEVEL_COUNT = { min: 1, max: 3, default: 1 } as const;
/** 每批条数。 */
export const BATCH_ENTRIES_MAX = 8;

const artworkParam = itemRef("artwork").meta({ title: "画作" });
const specParam = SpecArg.meta({
  title: "难度规格",
  description:
    "选择预设（轻松、常规、难、四种机制教学）或自定义规格；预设在 17×18 均按入门要求生产，难度模型的精测胜率决定是否命中",
});
const mechanismsParam = choice({ none: "无机制", light: "轻机制", medium: "中机制", heavy: "重机制" })
  .default("none")
  .meta({
    title: "机制密度",
    description:
      "在难度规格上叠加机制：轻、中、重三种机制密度按本关车数换算名额，由种子分给四种机制；规格本身已带机制（含教学规格）时不能再选；17×18 的入门要求不放机制",
  });
const candidatesParam = z.int().min(CANDIDATES.min).max(CANDIDATES.max).default(CANDIDATES.default).meta({
  title: "候选数",
  description: "每关最多搜索几份候选排布（1–64，默认 1），从中挑出产出数要求的关卡；更多候选会增加计算量",
});
const countParam = z
  .int()
  .min(LEVEL_COUNT.min)
  .max(LEVEL_COUNT.max)
  .default(LEVEL_COUNT.default)
  .meta({ title: "产出数", description: "产出几件关卡（1–3，不超过候选数）" });
/** 出关配置（B2-0010 §4）：参数组，省略即默认；多写或写错字段在受理时拒收。 */
export const MakeConfigParams = z.strictObject({
  stop: z
    .strictObject({
      evaluations: z
        .int()
        .min(1)
        .max(600)
        .optional()
        .meta({ title: "每候选评估上限", description: "1–600；默认取难度模型（l2：300，38×52 为 200）" }),
      patience: z
        .int()
        .min(1)
        .max(100)
        .optional()
        .meta({ title: "换起点耐心", description: "1–100，默认 15；连续多少次评估未显著改进后更换起点" }),
    })
    .optional()
    .meta({ title: "停止规则" }),
  games: z
    .strictObject({
      quick: z
        .int()
        .min(2)
        .max(256)
        .optional()
        .meta({ title: "快测局数", description: "2–256；默认取难度模型（l2：64，38×52 先测一半）" }),
      extra: z
        .int()
        .min(2)
        .max(512)
        .optional()
        .meta({ title: "加测局数", description: "2–512；默认取难度模型（l2：192），快测到达目标点时追加" }),
    })
    .optional()
    .meta({ title: "快测局数", description: "精测局数属难度模型定义，不可覆盖" }),
});

const countWithin = (p: { count: number; candidates: number }) => p.count <= p.candidates;
const COUNT_WITHIN = { message: "产出数不能多于候选数", path: ["count"] };

export const LevelMakeParams = z
  .strictObject({
    artwork: artworkParam,
    spec: specParam,
    mechanisms: mechanismsParam,
    seed: Seed32.optional().meta({
      title: "种子",
      description: "不填取任务自带的种子；实际用的种子写进属性与报告，凭它与参数可复现",
    }),
    candidates: candidatesParam,
    count: countParam,
    config: MakeConfigParams.optional().meta({
      title: "出关配置",
      description: "怎么做：停止规则与快测局数；留空全部取默认",
      "x-parameter-role": "TUNING",
    }),
  })
  .refine(countWithin, COUNT_WITHIN);

export const LevelsMakeParams = z
  .strictObject({
    entries: z
      .array(
        z
          .strictObject({
            artwork: artworkParam,
            spec: specParam,
            mechanisms: mechanismsParam,
            seed: Seed32.optional().meta({ title: "种子", description: "不填由批量种子推出" }),
          })
          .meta({ title: "关卡要求" }),
      )
      .min(1)
      .max(BATCH_ENTRIES_MAX)
      .meta({
        title: "各条生产要求",
        description: `每批最多 ${BATCH_ENTRIES_MAX} 条，可混合画作与规格；候选数和产出数对每条分别生效`,
      }),
    seed: Seed32.meta({ title: "批量种子", description: "没写种子的条目按它推出显式种子，重新提交得到同样的关卡" }),
    candidates: candidatesParam,
    count: countParam,
  })
  .refine(countWithin, COUNT_WITHIN);

/** 子 Job 的网格（合并到 N 后；只要行，调色板不参与计算）。 */
export const PlainGrid = z.strictObject({
  width: Side,
  height: Side,
  rows: z.array(z.string()).min(LEVEL_LIMITS.side.min).max(LEVEL_LIMITS.side.max),
});

const Index = z
  .int()
  .min(0)
  .max(CANDIDATES.max - 1);

/** 登记组件的名与版本（子 Job 按名从登记表取，入口不核对版本，B2-0010 §2）。 */
const ComponentRef = z.strictObject({ name: z.string().min(1), version: z.int().min(1) });

/** 一个 `level_build` 子 Job：一个候选的构造 + 受控加难 + 快测（B2-0010 §2 ②）。 */
export const LevelBuildParams = z.strictObject({
  index: Index.meta({ title: "候选序号" }),
  size: ArtSizeKey.meta({ title: "预设尺寸" }),
  spec: SpecParams.meta({ title: "规格", description: "子 Job 按预设尺寸解析" }),
  target: z.number().min(0).max(1).meta({ title: "目标点", description: "难度模型胜率的目标点" }),
  grid: PlainGrid.meta({ title: "合并后的网格" }),
  fleet: z.array(Car).min(1).meta({ title: "车队" }),
  candidate_seed: Uint64.meta({ title: "候选子流种子" }),
  model: ComponentRef.extend({ quick: z.int().min(2), extra: z.int().min(2) }).meta({
    title: "难度模型与快测预算",
    description: "玩家、ε 与 s、是否序贯由子 Job 按名从登记表取",
  }),
  config: z
    .strictObject({
      stop: z.strictObject({ evaluations: z.int().min(1), patience: z.int().min(1) }),
    })
    .meta({ title: "生效配置（构造与加难部分）" }),
});

const Count = z.int().min(0);

/** 一组模拟对局：胜局数与局数。 */
export const WinCountWire = z.strictObject({ wins: Count, games: z.int().min(1) });

const Direction = z.enum(["on", "easy", "hard"]);

/** 加难轨迹里被接受的一步（`BASE` 是起点的基础关）。 */
export const TraceStepWire = z.strictObject({
  evaluation: z.int().min(1),
  start: z.int().min(0),
  op: z.enum(["BASE", "O1", "O2", "O3", "O4"]),
  target: z.string().nullable(),
  k: z.int().min(0),
  /** 这一关的快测胜局数与局数。 */
  wins: Count,
  games: z.int().min(1),
  /** 之后当前关的可靠损失。 */
  loss: z.number().min(0),
  /** 之后当前关的加测胜率（加测过时）。 */
  extra: z.number().min(0).max(1).nullable(),
  solver_witness: z.boolean(),
});

/**
 * 一条撤回记录（元组，控体积）：[评估序号, 起点, 操作, 原因序号, 快测胜局数, 快测局数]；原因序号对应
 * `RETRACT_REASONS`（0 无解、1 预算用完、2 违反硬约束、3 损失上升、4 越过目标）；没跑快测时胜局数与局数为 null。
 */
export const RetractedWire = z.tuple([
  z.int().min(1),
  z.int().min(0),
  z.enum(["BASE", "O1", "O2", "O3", "O4"]),
  z.int().min(0).max(4),
  Count.nullable(),
  z.int().min(1).nullable(),
]);

const MechanismKindWire = z.enum(["freeze", "pair", "mystery", "tunnel"]);
const CarAt = z.strictObject({ car: Count, col: Count, pos: Count });

/** 交出起点的机制摆放明细（B2-0010 §5 ③）。 */
export const MechanismDetailWire = z.strictObject({
  /** 名额区间与抽到的名额。 */
  slots: z.tuple([Count, Count]),
  drawn: Count,
  /** 四种机制按固定顺序：分到、摆上、摆不上的原因。 */
  kinds: z.array(
    z.strictObject({ kind: MechanismKindWire, wanted: Count, placed: Count, reason: z.string().nullable() }),
  ),
  /** 逐个机制（双车一对一条）：载车、开局位置与参数。 */
  items: z.array(
    z.strictObject({
      kind: MechanismKindWire,
      ...CarAt.shape,
      window: Count.nullable(),
      length: Count.nullable(),
      mate: CarAt.nullable(),
    }),
  ),
});

export const LevelBuildResult = z.discriminatedUnion("status", [
  z.strictObject({
    index: Index,
    status: z.literal("BUILT"),
    start: z.int().min(0),
    starts: z.int().min(1),
    columns: Columns,
    witness: z
      .array(
        z
          .int()
          .min(0)
          .max(LEVEL_LIMITS.columns.max - 1),
      )
      .min(1),
    /** 快测（g = 0..n−1）与加测（随后 extra 局，到达时才有）。 */
    quick: WinCountWire,
    extra: WinCountWire.nullable(),
    /** 可靠损失（加测过用加测，否则快测）与方向。 */
    loss: z.number().min(0),
    direction: Direction,
    reached: z.boolean(),
    base_loss: z.number().min(0),
    evaluations: Count,
    retractions: z.strictObject({
      unsolvable: Count,
      budget_exhausted: Count,
      constraint: Count,
      loss_up: Count,
      crossed: Count,
    }),
    extra_tests: Count,
    hard_ends: Count,
    cache: z.strictObject({ visits: Count, misses: Count }),
    dock_checks: z.strictObject({ replayed: Count, solved: Count, infeasible: Count, budget: Count }),
    trace: z.array(TraceStepWire),
    /** 全部撤回的步（`trace` 只含被接受的步）。 */
    retracted: z.array(RetractedWire),
    /** 各起点按起点顺序：结局与底稿快测读数（没跑快测为 null）。 */
    start_details: z.array(
      z.strictObject({
        end: z.enum([
          "REACHED",
          "HARD",
          "PATIENCE",
          "EVALUATIONS",
          "NO_MOVE",
          "BASE_VIOLATION",
          "UNBUILT",
          "MECHANISM_SHORT",
        ]),
        wins: Count.nullable(),
        games: z.int().min(1).nullable(),
      }),
    ),
    mechanisms: MechanismDetailWire.nullable(),
    /** 求解节点合计：求解器复核与车位余量判定。 */
    solver_nodes: Count,
    violations: z.array(z.string()),
  }),
  z.strictObject({
    index: Index,
    status: z.enum(["BASE_UNBUILDABLE", "READINGS_UNKNOWN"]),
    detail: z.string(),
    evaluations: Count,
  }),
]);

/** 一个 `level_measure` 子 Job：一个候选的精测（B2-0008 §4），可选深测（基准与校准用，不进生产）。 */
export const LevelMeasureParams = z.strictObject({
  index: Index.meta({ title: "候选序号" }),
  grid: PlainGrid.meta({ title: "合并后的网格" }),
  columns: Columns.meta({ title: "各列车队" }),
  witness: z
    .array(
      z
        .int()
        .min(0)
        .max(LEVEL_LIMITS.columns.max - 1),
    )
    .min(1)
    .meta({ title: "获胜见证" }),
  seed: Uint64.meta({ title: "候选子流种子", description: "精测对局子流 measure:<g> 与随机胜率的种子由它派生" }),
  model: ComponentRef.meta({ title: "难度模型", description: "精测局数与玩家由子 Job 按名从登记表取" }),
  dock_limit: z.int().min(1).max(DOCKS).optional().meta({ title: "规格允许的最多车位数" }),
  deep: z
    .boolean()
    .default(false)
    .meta({ title: "深测", description: "另算 L3 与信息代价（L3、L3ᶠ 各 32 局，分钟级）；出关不用" }),
});

/** 精测读数：结构、错误成本、L1 与 L2、诊断。 */
export const PreciseWire = z.strictObject({
  dock_pressure: z.int().min(1).max(DOCKS).nullable(),
  critical: Count.nullable(),
  decisions: Count.nullable(),
  fatal_share: z.number().min(0).max(1).nullable(),
  trap_depth: Count.nullable(),
  trap_depth_max: Count.nullable(),
  blind_steps: Count.nullable(),
  l1: WinCountWire,
  l2: WinCountWire,
  p_greedy: z.number().min(0).max(1).nullable(),
  p_rand: z.number().min(0).max(1),
  p_rand_exact: z.boolean(),
  states: z.int().min(1).nullable(),
});

/** 深测读数：L3 与 L3ᶠ（同子流成对），信息代价 = L3ᶠ − L3。 */
export const DeepWire = z.strictObject({ l3: WinCountWire, l3_full: WinCountWire });

export const LevelMeasureResult = z.strictObject({
  index: Index,
  /** 求解三态；不是 SOLVED 时没有读数（不给部分值）。 */
  status: z.enum(["SOLVED", "UNSOLVABLE", "BUDGET_EXHAUSTED"]),
  readings: PreciseWire.nullable(),
  /** 求解类读数（车位压力、关键步数、决策点数、致命率、陷阱深度、盲发步数）是否全部已知。 */
  exact: z.boolean(),
  deep: DeepWire.nullable(),
  dock_proof: z
    .strictObject({
      docks: z.int().min(1).max(DOCKS),
      status: z.enum(["FEASIBLE", "INFEASIBLE", "BUDGET_EXHAUSTED"]),
      nodes: Count,
      replayed: z.boolean().optional(),
    })
    .optional(),
});
