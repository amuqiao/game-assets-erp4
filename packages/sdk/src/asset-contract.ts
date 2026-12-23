// 一个游戏可登记多份独立合同。摘要覆盖接收方声明，不含册号、包键和选件。
import { createHash } from "node:crypto";
import type { PackCell, PackProblem } from "./asset-pack/build.ts";
import { canonicalJson } from "./canonical-json.ts";
import type { ManifestSlot } from "./manifest.ts";

export interface ContractDefinition {
  readonly game_id: string;
  readonly id: string;
  readonly version: number;
  readonly slots: readonly ManifestSlot[];
  /** 册中的实际选择，输出键均显式指向 slots；共享通过相同输出键声明。 */
  readonly selections: readonly ContractSelection[];
  readonly jpeg?: { readonly key: string; readonly quality: number };
}
export interface ContractSelection {
  readonly position: string;
  readonly product_id: string;
  readonly outputs: Readonly<Record<string, string>>;
}

/** 将接收输出规格投影为实际册位，一格只选一个成品。 */
export function contractAlbumSlots(contract: Pick<AssetContract, "definition">): ManifestSlot[] {
  const { slots, selections } = contract.definition;
  return selections.map((selection) => {
    const outputs = Object.entries(selection.outputs);
    const leaf = slots.find((s) => s.name === outputs[0]?.[1]);
    if (!leaf) throw Error("Unknown contract output");
    if (outputs.length === 1 && outputs[0]?.[0] === "main" && selection.product_id === leaf.product_id)
      return { ...leaf, name: selection.position, target: leaf.target ?? leaf.name };
    return {
      name: selection.position,
      product_id: selection.product_id,
      spec: {
        outputs: Object.fromEntries(outputs.map(([role, key]) => [role, slots.find((s) => s.name === key)?.spec])),
      },
    };
  });
}

export interface AssetContract {
  readonly definition: ContractDefinition;
  readonly digest: string;
  readonly check?: (cells: readonly PackCell[]) => readonly PackProblem[];
}
export function defineAssetContract(definition: ContractDefinition, check?: AssetContract["check"]): AssetContract {
  const keys = new Set(definition.slots.map((s) => s.name));
  const jpeg = definition.jpeg;
  const selections = definition.selections;
  const positions = new Set(selections.map((s) => s.position));
  const bound = new Set(selections.flatMap((s) => Object.values(s.outputs)));
  if (
    !definition.id ||
    !selections.length ||
    positions.size !== selections.length ||
    selections.some(
      (s) =>
        !s.position ||
        !s.product_id ||
        !Object.keys(s.outputs).length ||
        Object.entries(s.outputs).some(([role, key]) => !/^[a-z][a-z0-9_]*$/.test(role) || !keys.has(key)),
    ) ||
    bound.size !== keys.size ||
    !Number.isSafeInteger(definition.version) ||
    definition.version < 1 ||
    !keys.size ||
    keys.size !== definition.slots.length ||
    (jpeg && (!keys.has(jpeg.key) || !Number.isInteger(jpeg.quality) || jpeg.quality < 1 || jpeg.quality > 100))
  )
    throw Error("Invalid asset contract");
  const digest = createHash("sha256").update(canonicalJson(definition)).digest("hex");
  return { definition, digest, ...(check ? { check } : {}) };
}

export function contractProblems(contract: AssetContract, cells: readonly PackCell[]): PackProblem[] {
  const problems: PackProblem[] = [];
  for (const expected of contract.definition.slots) {
    const matches = cells.filter((c) => c.slot.name === expected.name);
    const c = matches[0];
    if (
      !c ||
      matches.length !== 1 ||
      c.item.product !== expected.product_id ||
      c.slot.target !== (expected.target ?? expected.name) ||
      c.slot.part !== (expected.part ?? null) ||
      c.slot.variant !== (expected.variant ?? 1) ||
      Object.entries(expected.spec).some(([k, v]) => canonicalJson(c.slot.spec?.[k]) !== canonicalJson(v))
    ) {
      problems.push({
        code: "CONTRACT_SLOT_INVALID",
        message: `合同槽「${expected.name}」缺失、重复或规格不符`,
        ...(c ? { slot_index: c.slot_index, cell_id: c.cell_id } : {}),
      });
    }
  }
  return problems.length ? problems : [...(contract.check?.(cells) ?? [])];
}
