// 只查共享输出涉及的件与直接来源。草稿可以有空格，但已选的消费者必须指向同一叶子。
import type { Tx } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import type { CellChange } from "../domain/cell-changes.ts";
import { type AlbumsDeps, issuesError } from "./deps.ts";
import type { AlbumRecord, SlotRecord } from "./ports.ts";

interface Consumer {
  position: string;
  role: string;
  source: string | undefined;
}

export async function checkSharedOutputs(
  tx: Tx,
  deps: AlbumsDeps,
  game: GameDeclaration,
  album: AlbumRecord,
  slots: readonly SlotRecord[],
  changes: readonly CellChange[],
) {
  const digest = album.manifest?.contract_digest;
  if (!digest) return;
  const contract = game.asset_contracts?.find((c) => c.digest === digest);
  if (!contract)
    throw issuesError("VALIDATION_FAILED", [
      { path: ["changes"], code: "NOT_ALLOWED", message: "该册的交付合同已停用，请按当前合同重新组册" },
    ]);
  const outputs = new Map<string, Consumer[]>();
  for (const s of contract.definition.selections) {
    const roles = game.products.find((p) => p.id === s.product_id)?.delivery_roles;
    for (const [role, key] of Object.entries(s.outputs)) {
      const source = roles?.find((r) => r.role === role)?.source;
      const consumers = outputs.get(key) ?? [];
      consumers.push({ position: s.position, role, source });
      outputs.set(key, consumers);
    }
  }
  const shared = [...outputs].filter(([, c]) => c.length > 1);
  if (!shared.length) return;
  const slotNames = new Map(slots.map((s) => [s.id, s.name]));
  const changed = new Map(changes.map((c, i) => [c.cell_id, { ...c, index: i }]));
  const selected = new Map<string, { item: string; index: number | undefined }>();
  for (const cell of await deps.store.cells(tx, album.id)) {
    const change = changed.get(cell.id);
    const item = change ? change.item_id : cell.item_id;
    const position = slotNames.get(cell.slot_id);
    if (item && position) selected.set(position, { item, index: change?.index });
  }
  for (const [key, consumers] of shared) {
    const present = consumers.flatMap((c) => {
      const pick = selected.get(c.position);
      return pick ? [{ ...pick, ...c }] : [];
    });
    const changedPick = present.find((c) => c.index !== undefined);
    if (changedPick?.index === undefined || present.length < 2) continue;
    const bindings = await deps.items.directSources(
      tx,
      album.game_id,
      present.map((c) => c.item),
    );
    const ids = present.map((c) =>
      c.source === undefined
        ? c.item
        : bindings.find((b) => b.item_id === c.item && b.role === c.source && b.position === null)?.source_item_id,
    );
    if (ids.includes(undefined) || new Set(ids).size !== 1) {
      const names = present.map((c) => `${c.position} / ${c.role}`).join("、");
      const message = `共享输出 ${key} 的 ${names} 必须使用同一件原图，请一起换件或先移出冲突选件`;
      throw issuesError(
        "VALIDATION_FAILED",
        [{ path: ["changes", changedPick.index, "item_id"], code: "NOT_ALLOWED", message }],
        message,
      );
    }
  }
}
