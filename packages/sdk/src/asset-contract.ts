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
  readonly jpeg?: { readonly key: string; readonly quality: number };
}
export interface AssetContract {
  readonly definition: ContractDefinition;
  readonly digest: string;
  readonly check?: (cells: readonly PackCell[]) => readonly PackProblem[];
}
export function defineAssetContract(definition: ContractDefinition, check?: AssetContract["check"]): AssetContract {
  const keys = new Set(definition.slots.map((s) => s.name));
  const jpeg = definition.jpeg;
  if (
    !definition.id ||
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
