// 一个游戏可登记多份独立合同。摘要覆盖接收方声明，不含册号、包键和选件。
import { createHash } from "node:crypto";
import type { PackCell, PackProblem } from "./asset-pack/build.ts";
import { ENTRY_KEY, ENTRY_KEY_MAX } from "./asset-pack/schema.ts";
import { canonicalJson } from "./canonical-json.ts";
import type { ManifestSlot } from "./manifest.ts";
import type { ProductDeclaration } from "./products.ts";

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
  readonly optional?: boolean;
  readonly product_id: string;
  readonly outputs: Readonly<Record<string, string>>;
}

/** 一个册位选择一件成品。发布时只展开这里解析过的固定角色，不递归解释生产来源。 */
export function contractPositions(contract: AssetContract, products: readonly ProductDeclaration[]) {
  const { slots, selections } = contract.definition;
  const leaves = new Map(slots.map((s) => [s.name, s]));
  const declared = new Map(products.map((p) => [p.id, p]));
  const direct = new Set<string>();
  return selections.map(({ position, product_id, outputs: bindings, optional = false }) => {
    const product = declared.get(product_id);
    const roles = product?.delivery_roles;
    const invalid = (reason: string) =>
      Error(
        `Invalid asset contract ${contract.definition.id}@${contract.definition.version} / ${position} (${product_id}): ${reason}`,
      );
    if (!product || Boolean(product.delivery) === Boolean(roles)) throw invalid("expected exactly one delivery mode");
    if (optional && roles) throw invalid("optional positions must be direct");
    const keys = Object.keys(bindings);
    if (
      roles
        ? !roles.length ||
          roles.length !== keys.length ||
          new Set(roles.map((r) => r.role)).size !== roles.length ||
          new Set(roles.map((r) => r.source)).size !== roles.length ||
          roles.some((r) => !Object.hasOwn(bindings, r.role))
        : keys.length !== 1 || keys[0] !== "main"
    )
      throw invalid("delivery roles do not match the registered outputs");
    const outputs = Object.entries(bindings).map(([role, key]) => {
      const slot = leaves.get(key);
      const leaf = slot && declared.get(slot.product_id);
      if (!slot || !leaf?.delivery || leaf.delivery_roles) throw invalid(`expected direct output ${key}`);
      const source = roles?.find((r) => r.role === role)?.source;
      if (roles) {
        const matches = product.sources?.filter((s) => s.role === source);
        const origin = matches?.[0];
        if (matches?.length !== 1 || !origin?.required || origin.many || origin.product !== slot.product_id)
          throw invalid(`expected one required source for ${role} → ${key}`);
      } else {
        if (slot.product_id !== product_id || direct.has(key))
          throw invalid(`invalid or repeated direct output ${key}`);
        direct.add(key);
      }
      return { role, source, slot };
    });
    const first = outputs[0]?.slot;
    if (!first) throw invalid("missing output");
    const slot: ManifestSlot = roles
      ? {
          name: position,
          product_id,
          spec: { outputs: Object.fromEntries(outputs.map((o) => [o.role, o.slot.spec])) },
        }
      : { ...first, name: position, target: first.target ?? first.name };
    return { slot, outputs, optional };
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
  const validKey = (key: string) => key.length <= ENTRY_KEY_MAX && ENTRY_KEY.test(key) && !key.includes("..");
  const bound = new Set(selections.flatMap((s) => Object.values(s.outputs)));
  if (
    !definition.id ||
    !selections.length ||
    positions.size !== selections.length ||
    selections.some(
      (s) =>
        !validKey(s.position) ||
        (s.optional !== undefined && typeof s.optional !== "boolean") ||
        (s.optional &&
          (!s.outputs.main ||
            Object.keys(s.outputs).length !== 1 ||
            definition.slots.find((slot) => slot.name === s.outputs.main)?.product_id !== s.product_id ||
            selections.some(
              (other) => other !== s && Object.values(other.outputs).includes(s.outputs.main as string),
            ))) ||
        !s.product_id ||
        !Object.keys(s.outputs).length ||
        Object.entries(s.outputs).some(([role, key]) => !/^[a-z][a-z0-9_]*$/.test(role) || !keys.has(key)),
    ) ||
    bound.size !== keys.size ||
    !Number.isSafeInteger(definition.version) ||
    definition.version < 1 ||
    !keys.size ||
    definition.slots.some((s) => !validKey(s.name)) ||
    keys.size !== definition.slots.length ||
    (jpeg && (!keys.has(jpeg.key) || !Number.isInteger(jpeg.quality) || jpeg.quality < 1 || jpeg.quality > 100))
  )
    throw Error("Invalid asset contract");
  const digest = createHash("sha256").update(canonicalJson(definition)).digest("hex");
  return { definition, digest, ...(check ? { check } : {}) };
}

export function contractProblems(contract: AssetContract, cells: readonly PackCell[]): PackProblem[] {
  const problems: PackProblem[] = [];
  const optional = new Set(contract.definition.selections.filter((s) => s.optional).map((s) => s.outputs.main));
  for (const expected of contract.definition.slots) {
    const matches = cells.filter((c) => c.slot.name === expected.name);
    const c = matches[0];
    if (!c && optional.has(expected.name)) continue;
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
