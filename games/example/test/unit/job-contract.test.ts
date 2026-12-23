// Job 接入测试（ADR-0027 §7）：模板游戏声明的每个 Job 类型经 SDK 的 runJob 夹具跑通、同输入同种子同产出、批量的计划合法、
// 每个类型都被执行到。新游戏复制这个文件：把用例换成自己的 Job，用最小尺寸与最少候选（unit 单例上限 5 秒，ADR-0037 §1）。
// 平台类型（`images.generate`）的子 Job 与 PRODUCTION 子 Job 由用例给替身；同游戏的 PLAIN / COMPOSITE 子 Job 夹具会真实执行。
import { encodePng } from "@erp4/sdk/png";
import { type ChildCall, describeJobContract, type TestInputItem } from "@erp4/sdk/testing";
import { exampleGame } from "../../module.ts";

const solid = (rgb: readonly [number, number, number]) => {
  const data = new Uint8Array(4 * 4 * 3);
  for (let at = 0; at < data.length; at += 3) data.set(rgb, at);
  return encodePng({ width: 4, height: 4, data, channels: 3 });
};
const evidence = [
  { id: "e-a", media_type: "image/png", content: solid([10, 20, 30]) },
  { id: "e-b", media_type: "image/png", content: solid([200, 200, 200]) },
];
const noteItem = (id: string, body: string): TestInputItem => ({
  item_id: id,
  product: "note",
  attributes: { title: id, lines: 1, mood: "CALM" },
  content: new TextEncoder().encode(body),
  media_type: "text/plain",
});

// 生图替身：候选 a、b 各买到一张证据（证据字节在用例的 evidence 里）。
const images = async (call: ChildCall) => ({ result: { evidence_id: call.callKey === "a" ? "e-a" : "e-b" } });
// PRODUCTION 子 Job（写便签）的替身：只给父 Job 用得到的结果形状。
const noteWritten = async (call: ChildCall) => ({ result: { items: [{ item_id: `note-${call.callKey}` }] } });

describeJobContract(exampleGame, [
  { name: "example.notes_tally", type: "example.notes_tally", params: { scores: [1, 2, 3] } },
  { name: "example.notes_write", type: "example.notes_write", params: { title: "早", lines: 2, count: 2 } },
  {
    name: "example.notes_write continues a previous note",
    type: "example.notes_write",
    params: { title: "晚", lines: 1, previous: "p1" },
    inputs: { previous: [noteItem("p1", "旧的")] },
  },
  { name: "example.notes_compose", type: "example.notes_compose", params: { title: "提纲", lines: 3 } },
  {
    name: "example.notes_collect",
    type: "example.notes_collect",
    params: { title: "合集", notes: ["n1", "n2"] },
    inputs: { notes: [noteItem("n1", "一"), noteItem("n2", "二")] },
  },
  {
    name: "example.notes_make",
    type: "example.notes_make",
    params: { title: "一对", lines: 1 },
    stubs: { "example.notes_write": noteWritten },
  },
  {
    name: "example.notes_batch",
    type: "example.notes_batch",
    params: { titles: ["甲", "乙"], lines: 2, target_grade: "long" },
  },
  {
    name: "example.art_draw",
    type: "example.art_draw",
    params: { title: "海", prompt: "大海" },
    evidence,
    stubs: { "images.generate": images },
  },
  { name: "example.art_pick", type: "example.art_pick", params: { title: "海", evidence: "e-b" }, evidence },
  {
    name: "example.arts_draw",
    type: "example.arts_draw",
    params: { titles: ["海"], prompt: "大海" },
    evidence,
    stubs: { "images.generate": images },
  },
]);
