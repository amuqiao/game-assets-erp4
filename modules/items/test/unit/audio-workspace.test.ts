import { etagOf, type Tx } from "@erp4/platform";
import { type AudioDesign, audioActivation, type GameDeclaration } from "@erp4/sdk";
import { expect, test, vi } from "vitest";
import type { AudioWorkspaceDeps } from "../../application/audio-workspace.ts";
import { getAudioWorkspace, saveAudioWorkspace, validateWorkspace } from "../../application/audio-workspace.ts";
import { meetConditions } from "../../application/queries.ts";
import { emptyAudioWorkspace } from "../../contract/audio-workspace.ts";

vi.mock("../../application/queries.ts", () => ({ meetConditions: vi.fn(async () => new Set([item])) }));
const tx = {} as Tx;
const item = "00000000-0000-7000-8000-000000000001";
const design: AudioDesign = {
  schema_version: 1,
  game_id: "g",
  contract_id: "sounds",
  revision: 1,
  intent: "反馈清楚",
  cues: [
    {
      key: "launch",
      name: "起步",
      group: "车辆",
      trigger: "成功操作",
      purpose: "提示生效",
      requirements: ["短促"],
      avoid: ["轰鸣"],
      acceptance: ["连续操作可分辨"],
    },
  ],
};
const contract = {
  digest: "a".repeat(64),
  definition: {
    game_id: "g",
    id: "sounds",
    version: 1,
    slots: [{ name: "launch", product_id: "audio", spec: { target_slot: "launch" } }],
    selections: [],
  },
};
function state() {
  return {
    directions: [
      { id: "rubber", name: "软胶", style: "圆润", cells: [{ key: "launch", brief: "轻快", items: [item] }] },
    ],
    stars: [item],
    combinations: [{ id: "mixed", name: "混搭", choices: [{ key: "launch", item_id: item, direction_id: "rubber" }] }],
    reviews: [],
  };
}
function harness() {
  const game = {
    audio_design: design,
    asset_contracts: [contract],
    products: [{ id: "audio", slot_spec: { schema: { parse: (v: unknown) => v }, conditions: () => [] } }],
  } as unknown as GameDeclaration;
  const store = {
    read: vi.fn(async () => ({ workspace: emptyAudioWorkspace(), revision: 0 })),
    save: vi.fn(),
    holders: vi.fn(),
  };
  const items = {
    lockAlive: vi.fn(async () => [{ id: item, product_id: "audio" }]),
    records: vi.fn(async () => [{ id: item, product_id: "audio", attributes: { target_slot: "launch" } }]),
  };
  const audit = { record: vi.fn() };
  const services = {
    store,
    queries: {},
    deps: { items, audit, catalogs: { game: () => game, lockProducts: vi.fn() } },
  } as unknown as AudioWorkspaceDeps;
  const activation = audioActivation(design, contract);
  vi.mocked(meetConditions).mockResolvedValue(new Set([item]));
  return { store, items, audit, services, activation, etag: etagOf("g", activation, 0) };
}
test("saves exact candidates, shared stars and qualified mixed selections as one revision", async () => {
  const h = harness();
  const workspace = state();
  const result = await saveAudioWorkspace(tx, h.services, "g", { activation: h.activation, workspace }, h.etag);
  expect(h.store.save).toHaveBeenCalledWith(tx, "g", workspace, 1, [item]);
  expect(h.audit.record).toHaveBeenCalledOnce();
  expect(result.eligible_ids).toEqual([item]);
  expect(result.etag).not.toEqual(h.etag);
});
test("contract switch and stale revision reject edits before persistence", async () => {
  const h = harness();
  await expect(
    saveAudioWorkspace(tx, h.services, "g", { activation: "old", workspace: state() }, h.etag),
  ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  for (const token of [undefined, '"old"'])
    await expect(
      saveAudioWorkspace(tx, h.services, "g", { activation: h.activation, workspace: state() }, token),
    ).rejects.toMatchObject({ code: token ? "PRECONDITION_FAILED" : "PRECONDITION_REQUIRED" });
  expect(h.store.save).not.toHaveBeenCalled();
});
test("raw candidates can be starred but unqualified audio cannot be selected", async () => {
  const h = harness();
  vi.mocked(meetConditions).mockResolvedValue(new Set());
  const workspace = state();
  await expect(
    saveAudioWorkspace(tx, h.services, "g", { activation: h.activation, workspace }, h.etag),
  ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  workspace.combinations = [];
  await expect(
    saveAudioWorkspace(tx, h.services, "g", { activation: h.activation, workspace }, h.etag),
  ).resolves.toMatchObject({ eligible_ids: [] });
});
test("same-value replay stays at the original revision", async () => {
  const h = harness();
  const workspace = state();
  h.store.read.mockResolvedValue({ workspace, revision: 4 });
  const etag = etagOf("g", h.activation, 4);
  expect((await saveAudioWorkspace(tx, h.services, "g", { activation: h.activation, workspace }, etag)).etag).toBe(
    etag,
  );
  expect(h.store.save).not.toHaveBeenCalled();
  expect((await getAudioWorkspace(tx, h.services, "g")).workspace).toEqual(workspace);
});
test("deleted, foreign and wrong-purpose audio cannot be attached", async () => {
  const h = harness();
  h.items.lockAlive.mockResolvedValueOnce([]);
  await expect(
    saveAudioWorkspace(tx, h.services, "g", { activation: h.activation, workspace: state() }, h.etag),
  ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  h.items.records.mockResolvedValueOnce([{ id: item, product_id: "audio", attributes: { target_slot: "brake" } }]);
  await expect(
    saveAudioWorkspace(tx, h.services, "g", { activation: h.activation, workspace: state() }, h.etag),
  ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  expect(h.store.save).not.toHaveBeenCalled();
});
function first<T>(values: readonly T[]): T {
  const [value] = values;
  if (value === undefined) throw new Error("Missing test fixture");
  return value;
}

test("ownership, duplicate slots and broken combination references are refused", () => {
  const mutations = [
    (w: ReturnType<typeof state>) => w.directions.push({ ...first(w.directions), id: "other" }),
    (w: ReturnType<typeof state>) => first(w.directions).cells.push(first(first(w.directions).cells)),
    (w: ReturnType<typeof state>) => {
      first(first(w.directions).cells).key = "unknown";
    },
    (w: ReturnType<typeof state>) => {
      first(first(w.combinations).choices).direction_id = "missing";
    },
    (w: ReturnType<typeof state>) => w.stars.push("00000000-0000-7000-8000-000000000002"),
  ];
  for (const mutate of mutations) {
    const w = state();
    mutate(w);
    expect(() => validateWorkspace(w, ["launch"])).toThrow();
  }
});

test("an ineligible saved choice does not prevent adding candidates or editing stars", async () => {
  const h = harness();
  h.store.read.mockResolvedValue({ workspace: state(), revision: 0 });
  vi.mocked(meetConditions).mockResolvedValue(new Set());
  const workspace = state();
  const extra = "00000000-0000-7000-8000-000000000002";
  first(first(workspace.directions).cells).items.push(extra);
  workspace.stars = [extra];
  h.items.lockAlive.mockResolvedValue([item, extra].map((id) => ({ id, product_id: "audio" })));
  h.items.records.mockResolvedValue(
    [item, extra].map((id) => ({ id, product_id: "audio", attributes: { target_slot: "launch" } })),
  );
  const input = { activation: h.activation, workspace };
  await expect(saveAudioWorkspace(tx, h.services, "g", input, h.etag)).resolves.toMatchObject({ eligible_ids: [] });
  expect(h.store.save).toHaveBeenCalledWith(tx, "g", workspace, 1, [item, extra]);
  first(first(workspace.combinations).choices).item_id = extra;
  await expect(saveAudioWorkspace(tx, h.services, "g", input, h.etag)).rejects.toMatchObject({
    code: "VALIDATION_FAILED",
  });
  expect(h.store.save).toHaveBeenCalledOnce();
});

test("copying a stale choice or moving it to another direction requires fresh eligibility", async () => {
  const h = harness();
  h.store.read.mockResolvedValue({ workspace: state(), revision: 0 });
  vi.mocked(meetConditions).mockResolvedValue(new Set());
  const workspace = state();
  const input = { activation: h.activation, workspace };
  first(workspace.combinations).id = "copy";
  await expect(saveAudioWorkspace(tx, h.services, "g", input, h.etag)).rejects.toMatchObject({
    code: "VALIDATION_FAILED",
  });
  first(workspace.combinations).id = "mixed";
  first(workspace.directions).id = "other";
  first(first(workspace.combinations).choices).direction_id = "other";
  await expect(saveAudioWorkspace(tx, h.services, "g", input, h.etag)).rejects.toMatchObject({
    code: "VALIDATION_FAILED",
  });
  expect(h.store.save).not.toHaveBeenCalled();
});
