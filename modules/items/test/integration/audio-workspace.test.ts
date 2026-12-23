// 独立数据库验证并发版本、事务回滚及引用与候选同步，不读取正式关卡或声音。
import { createPlatformRegistries } from "@erp4/platform";
import {
  type AudioDesign,
  audioActivation,
  defineAssetContract,
  defineProduct,
  defineSlotSpec,
  type GameDeclaration,
} from "@erp4/sdk";
import { afterAll, beforeAll, expect, test } from "vitest";
import { z } from "zod";
import { getAudioWorkspace, saveAudioWorkspace } from "../../application/audio-workspace.ts";
import { emptyAudioWorkspace } from "../../contract/audio-workspace.ts";
import { audioWorkspaceStore } from "../../infrastructure/audio-workspace-store.ts";
import { asCli, cardGame, GAME, type Harness, insertRaw, openHarness } from "./harness.ts";

const cue = {
  key: "test.launch",
  name: "测试起步",
  group: "车辆",
  trigger: "测试操作",
  purpose: "确认",
  requirements: ["清楚"],
  avoid: ["噪声"],
  acceptance: ["重复操作"],
};
const design: AudioDesign = {
  schema_version: 1,
  game_id: GAME,
  contract_id: "test-sounds",
  revision: 1,
  intent: "测试听觉反馈",
  cues: [cue],
};
const contract = defineAssetContract({
  game_id: GAME,
  id: "test-sounds",
  version: 1,
  slots: [
    {
      name: cue.key,
      product_id: "audio",
      spec: { target_slot: cue.key, type: "SFX", channels: 1, loop: false, mix_lufs: -20, max_duration_ms: 100 },
    },
  ],
  selections: [{ position: cue.key, product_id: "audio", outputs: { main: cue.key } }],
});
const audio = defineProduct({
  id: "audio",
  title: "测试声音",
  title_attribute: "name",
  media: { content: ["audio/wav"] },
  attributes: [
    { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true },
    { name: "target_slot", title: "用途", type: "STRING", required: true, source: "GIVEN" },
    { name: "canonical", title: "规范", type: "BOOLEAN", required: true, source: "GIVEN" },
  ],
  slot_spec: defineSlotSpec({
    schema: z.object({ target_slot: z.string() }),
    conditions: (s) => [
      { attribute: "target_slot", op: "EQ", value: s.target_slot },
      { attribute: "canonical", op: "EQ", value: true },
    ],
  }),
});
const game: GameDeclaration = { ...cardGame(), products: [audio], audio_design: design, asset_contracts: [contract] };
const activation = audioActivation(design, contract);
let h: Harness, parts: ReturnType<Harness["parts"]>, id: string;
const store = audioWorkspaceStore();
beforeAll(async () => {
  h = await openHarness();
  parts = h.parts([game]);
  const refs = createPlatformRegistries();
  refs.freeze({
    referenceCheckers: [{ kind: "ITEM", check: (tx, ids) => store.holders(tx, ids) }],
    trashKinds: [],
    configCheckers: [],
    gameData: [],
    upgradeContracts: [],
  });
  Object.assign(parts.deps, { references: refs.references });
  id = await h.database.transaction((tx) =>
    insertRaw(parts, tx, "audio", { name: "测试", target_slot: cue.key, canonical: true }, [], "audio/wav"),
  );
});
afterAll(() => h?.close());
const services = () => ({ deps: parts.deps, queries: parts.queries, store });
const workspace = () => ({
  directions: [{ id: "a", name: "A", style: "圆润", cells: [{ key: cue.key, brief: "清楚", items: [id] }] }],
  stars: [id],
  combinations: [{ id: "mix", name: "混搭", choices: [{ key: cue.key, item_id: id, direction_id: "a" }] }],
  reviews: [],
});
test("only one concurrent editor wins and retained candidates block item removal", async () => {
  const before = await h.database.transaction((tx) => getAudioWorkspace(tx, services(), GAME));
  const edits = await Promise.allSettled(
    [1, 2].map((n) => {
      const w = workspace();
      const [direction] = w.directions;
      if (!direction) throw new Error("Missing direction fixture");
      direction.style = `方案 ${n}`;
      return asCli(() =>
        h.database.transaction((tx) =>
          saveAudioWorkspace(tx, services(), GAME, { activation, workspace: w }, before.etag),
        ),
      );
    }),
  );
  expect(edits.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(edits.filter((r) => r.status === "rejected")).toHaveLength(1);
  const after = await h.database.transaction((tx) => getAudioWorkspace(tx, services(), GAME));
  expect(after.eligible_ids).toEqual([id]);
  expect(await h.database.transaction((tx) => store.holders(tx, [id]))).toMatchObject([
    { id, holder: { kind: "PRESET" } },
  ]);
  await expect(
    asCli(() => h.database.transaction((tx) => parts.useCases.deleteItem(tx, GAME, id))),
  ).rejects.toMatchObject({ code: "ITEM_HAS_HOLDERS" });
});
test("failed transaction restores both editor state and reference rows", async () => {
  const before = await h.database.transaction((tx) => getAudioWorkspace(tx, services(), GAME));
  await expect(
    asCli(() =>
      h.database.transaction(async (tx) => {
        await saveAudioWorkspace(tx, services(), GAME, { activation, workspace: emptyAudioWorkspace() }, before.etag);
        throw new Error("abort test transaction");
      }),
    ),
  ).rejects.toThrow("abort test transaction");
  const restored = await h.database.transaction((tx) => getAudioWorkspace(tx, services(), GAME));
  expect(restored.etag).toBe(before.etag);
  expect(restored.workspace).toEqual(before.workspace);
  expect(await h.database.transaction((tx) => store.holders(tx, [id]))).toHaveLength(1);
  await asCli(() =>
    h.database.transaction((tx) =>
      saveAudioWorkspace(tx, services(), GAME, { activation, workspace: emptyAudioWorkspace() }, before.etag),
    ),
  );
  expect(await h.database.transaction((tx) => store.holders(tx, [id]))).toEqual([]);
  await asCli(() => h.database.transaction((tx) => parts.useCases.deleteItem(tx, GAME, id)));
});
