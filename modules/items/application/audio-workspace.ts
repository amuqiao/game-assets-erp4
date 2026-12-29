// 工作台状态、候选资格与引用在同一事务中保存，发布仍由册负责。
import { isDeepStrictEqual } from "node:util";
import { AppError, checkIfMatch, etagOf, type Tx } from "@erp4/platform";
import { audioActivation } from "@erp4/sdk";
import { AudioWorkspaceInput, type AudioWorkspaceState } from "../contract/audio-workspace.ts";
import { Condition } from "../contract/schemas.ts";
import type { AudioWorkspaceStore } from "./audio-workspace-ports.ts";
import type { ItemsDeps } from "./deps.ts";
import { meetConditions, type QueryDeps } from "./queries.ts";

export interface AudioWorkspaceDeps {
  readonly deps: ItemsDeps;
  readonly queries: QueryDeps;
  readonly store: AudioWorkspaceStore;
}
function declaration(deps: ItemsDeps, gameId: string) {
  const game = deps.catalogs.game(gameId);
  const design = game.audio_design;
  const contract = design && game.asset_contracts?.find((c) => c.definition.id === design.contract_id);
  if (!design || !contract) throw new AppError("NOT_FOUND", { detail: "本游戏未登记声音设计及交付合同" });
  return { game, design, contract, activation: audioActivation(design, contract) };
}
function invalid(detail: string): never {
  throw new AppError("VALIDATION_FAILED", { detail });
}
function unique(values: readonly string[], path: string) {
  if (new Set(values).size !== values.length) invalid(`${path} 含重复标识`);
}
export function workspaceItemIds(workspace: AudioWorkspaceState) {
  return workspace.directions.flatMap((d) => d.cells.flatMap((c) => c.items)).toSorted();
}
/** 纯关系检查与数据库资格检查分开，候选可仅供试听，新选入组合的声音必须合格。 */
export function validateWorkspace(workspace: AudioWorkspaceState, keys: readonly string[]) {
  const allowed = new Set(keys);
  unique(
    workspace.directions.map((d) => d.id),
    "directions",
  );
  unique(
    workspace.combinations.map((c) => c.id),
    "combinations",
  );
  const ids = workspaceItemIds(workspace);
  unique(ids, "directions.cells.items");
  unique(workspace.stars, "stars");
  const candidates = new Set(ids);
  for (const direction of workspace.directions) {
    unique(
      direction.cells.map((c) => c.key),
      `direction ${direction.id}`,
    );
    for (const cell of direction.cells) if (!allowed.has(cell.key)) invalid(`未登记的声音用途 ${cell.key}`);
  }
  for (const id of workspace.stars) if (!candidates.has(id)) invalid(`收藏引用未关联的候选 ${id}`);
  for (const combination of workspace.combinations) {
    unique(
      combination.choices.map((c) => c.key),
      `combination ${combination.id}`,
    );
    unique(
      combination.choices.map((c) => c.item_id),
      `combination ${combination.id}`,
    );
    for (const choice of combination.choices) {
      const cell = workspace.directions
        .find((d) => d.id === choice.direction_id)
        ?.cells.find((c) => c.key === choice.key);
      if (!cell?.items.includes(choice.item_id)) invalid(`组合 ${combination.id} 的 ${choice.key} 未关联该方向的候选`);
    }
  }
  for (const review of workspace.reviews) {
    if (!workspace.combinations.some((c) => c.id === review.combination_id))
      invalid(`试听意见引用不存在的组合 ${review.combination_id}`);
  }
}
async function eligible(tx: Tx, services: AudioWorkspaceDeps, gameId: string, workspace: AudioWorkspaceState) {
  const { game, contract } = declaration(services.deps, gameId);
  const audio = game.products.find((p) => p.id === "audio");
  if (!audio?.slot_spec) invalid("声音产品缺少册位规格");
  const result = new Set<string>();
  for (const key of new Set(workspace.directions.flatMap((d) => d.cells.map((c) => c.key)))) {
    const slot = contract.definition.slots.find((s) => s.name === key && s.product_id === "audio");
    if (!slot) continue;
    const ids = workspace.directions.flatMap((d) => d.cells.filter((c) => c.key === key).flatMap((c) => c.items));
    if (!ids.length) continue;
    const spec = audio.slot_spec.schema.parse(slot.spec);
    const met = await meetConditions(
      tx,
      services.queries,
      gameId,
      "audio",
      audio.slot_spec.conditions(spec).map((c) => Condition.parse(c)),
      ids,
    );
    for (const id of met) result.add(id);
  }
  return [...result].sort();
}
export async function getAudioWorkspace(tx: Tx, services: AudioWorkspaceDeps, gameId: string) {
  const { design, activation } = declaration(services.deps, gameId);
  const state = await services.store.read(tx, gameId, false);
  return {
    activation,
    design,
    workspace: state.workspace,
    eligible_ids: await eligible(tx, services, gameId, state.workspace),
    etag: etagOf(gameId, activation, state.revision),
  };
}
export async function saveAudioWorkspace(
  tx: Tx,
  services: AudioWorkspaceDeps,
  gameId: string,
  input: { activation: string; workspace: AudioWorkspaceState },
  ifMatch: string | undefined,
) {
  const parsed = AudioWorkspaceInput.parse(input);
  const { design, activation } = declaration(services.deps, gameId);
  if (parsed.activation !== activation)
    throw new AppError("PRECONDITION_FAILED", { detail: "声音合同已变更，请重新读取并检查用途差异" });
  validateWorkspace(
    parsed.workspace,
    design.cues.map((c) => c.key),
  );
  const ids = workspaceItemIds(parsed.workspace);
  // 与素材回收共用先产品再件的锁顺序，引用写入前持有原件共享锁。
  await services.deps.catalogs.lockProducts(tx, gameId, ["audio"]);
  const alive = await services.deps.items.lockAlive(tx, gameId, ids);
  if (alive.length !== ids.length) invalid("音频候选不存在、已删除或属于其他游戏");
  const records = new Map((await services.deps.items.records(tx, gameId, ids)).map((r) => [r.id, r]));
  for (const direction of parsed.workspace.directions)
    for (const cell of direction.cells)
      for (const id of cell.items) {
        const record = records.get(id);
        if (record?.product_id !== "audio" || record.attributes.target_slot !== cell.key)
          invalid(`方向 ${direction.name} 的 ${cell.key} 引用了用途不符的音频 ${id}`);
      }
  const current = await services.store.read(tx, gameId, true);
  checkIfMatch(ifMatch, etagOf(gameId, activation, current.revision));
  const allowed = await eligible(tx, services, gameId, parsed.workspace);
  const eligibleIds = new Set(allowed);
  // 资格随合同和素材变化。保留原选择不授予资格，只有该组合原位置未改动的引用允许留存。
  const saved = new Map(current.workspace.combinations.map((c) => [c.id, c]));
  for (const combination of parsed.workspace.combinations) {
    const previous = saved.get(combination.id);
    for (const choice of combination.choices) {
      if (eligibleIds.has(choice.item_id)) continue;
      if (!previous?.choices.some((original) => isDeepStrictEqual(original, choice)))
        invalid(`组合 ${combination.name} 的 ${choice.key} 不满足当前交付规格，请检查素材用途和音频规格`);
    }
  }
  const changed = !isDeepStrictEqual(current.workspace, parsed.workspace);
  const revision = current.revision + Number(changed);
  if (changed) {
    await services.store.save(tx, gameId, parsed.workspace, revision, ids);
    await services.deps.audit.record(tx, {
      object: { kind: "PRESET", id: "audio-workspace", name: gameId },
      action: "AUDIO_WORKSPACE_SAVE",
      before: current.workspace,
      after: parsed.workspace,
    });
  }
  return {
    activation,
    design,
    workspace: parsed.workspace,
    eligible_ids: allowed,
    etag: etagOf(gameId, activation, revision),
  };
}
