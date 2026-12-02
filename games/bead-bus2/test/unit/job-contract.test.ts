// Job 接入测试（ADR-0027 §7）：bead-bus2 声明的每个 Job 类型经 SDK 的 runJob 夹具跑通、同输入同种子同产出、批量的计划
// 合法、每个类型（含内部子类型 level_build / level_measure）都被执行到。与 `conformance.test.ts`（出关组件合格测试，
// B2-0014 §1.1）是两回事。用例用最小尺寸与最少候选，守 unit 单例 5 秒上限。
import { describeJobContract } from "@erp4/sdk/testing";
import { beadBus2Game } from "../../module.ts";
import { snowman } from "./support/images.ts";
import { evidence, themeInput } from "./support/jobs.ts";
import { artworkInput } from "./support/make.ts";

const theme = themeInput();
const art = artworkInput("s17x18", "猫");
// 平台子 Job `images.generate` 的替身：成功并给出证据 ev-1（证据字节在用例的 evidence 里）。
const images = async () => ({ result: { evidence_id: "ev-1" } });

describeJobContract(beadBus2Game, [
  { name: "theme_record", type: "bead_bus2.theme_record", params: { title: "雪人", subject_en: "a snowman" } },
  {
    name: "art_generate (template prompt, one candidate)",
    type: "bead_bus2.art_generate",
    params: { theme: theme.item_id, size: "s17x18", candidates: 1, prompt_strategy: "template" },
    inputs: { theme: [theme] },
    evidence: [evidence("ev-1", snowman())],
    stubs: { "images.generate": images },
  },
  {
    name: "art_select",
    type: "bead_bus2.art_select",
    params: { theme: theme.item_id, evidence: ["ev-1"], size: "s17x18" },
    inputs: { theme: [theme] },
    evidence: [evidence("ev-1", snowman())],
  },
  {
    // 最小尺寸、一个候选、小评估上限；level_build / level_measure 子 Job 由夹具真实执行。
    name: "level_make (s17x18, one candidate)",
    type: "bead_bus2.level_make",
    params: { artwork: art.item_id, spec: "easy", seed: 7, candidates: 1, config: { stop: { evaluations: 10 } } },
    inputs: { artwork: [art] },
  },
  {
    name: "levels_make",
    type: "bead_bus2.levels_make",
    params: { entries: [{ artwork: art.item_id, spec: "easy", seed: 7 }], seed: 1, candidates: 1, count: 1 },
    inputs: { artwork: [art] },
  },
]);
