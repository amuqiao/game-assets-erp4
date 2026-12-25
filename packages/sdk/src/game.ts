// defineGame (ADR-0027 §2): a game is one value of declarations; the host lists games explicitly and validates them
// all at assembly, reporting every problem at once.

import { type AssetContract, contractPositions } from "./asset-contract.ts";
import { type AudioDesign, checkAudioDesign } from "./audio-design.ts";
import { canonicalJson } from "./canonical-json.ts";
import type { GameErrorDeclaration } from "./errors.ts";
import { checkJobExamples } from "./job-examples.ts";
import type { AnyJobDeclaration } from "./jobs.ts";
import type {
  AllocatorDeclaration,
  ExporterDeclaration,
  PlayerDeclaration,
  PreferenceDeclaration,
  PresetDeclaration,
  ScheduleDeclaration,
} from "./operators.ts";
import { checkProductionAxis, type ProductionAxis } from "./production-axis.ts";
import type { ProductDeclaration } from "./products.ts";
import type { AnyRegistry } from "./registry.ts";
import type { AnyToolDeclaration } from "./tools.ts";
import type { UpgradeDeclaration } from "./upgrade.ts";

/** 本机工作台页面（ADR-0027 §2「本机工作台与种子」）：`id` 是页面文件名（`<id>.html`），小写字母、数字、短横线、下划线，首字符为字母或数字。 */
export interface StudioPageDeclaration {
  readonly group?: string;
  readonly id: string;
  readonly title: string;
}

/** 本机工作台：构建脚本在 `games/<游戏>/studios/<id>/build.mjs`，输出到 `apps/web/studios/<游戏 id>/<id>/`；`pnpm studios:build` 按声明构建。 */
export interface StudioDeclaration {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly pages: readonly StudioPageDeclaration[];
}

/** 公开生产方式。批量与单张仍各自定义参数、执行与账单。复合工艺必须明确主要产物。 */
export interface ProductionMethod {
  readonly type: string;
  readonly batch_type?: string;
  readonly primary_product_id?: string;
  /** 在其他产品目录提供跳转，不增加正式产物。 */
  readonly related_product_ids?: readonly string[];
  readonly purpose?: "STANDARD" | "PREFERRED" | "CALIBRATION";
  readonly axis?: ProductionAxis;
  /** 游戏内唯一编号。若有直接产出的枚举标记，素材卡可据此定位生产方式。 */
  readonly route?: {
    readonly code: string;
    readonly family: string;
    readonly output?: { readonly attribute: string; readonly value: string };
  };
}

function checkProductionMethods(game: GameDeclaration): void {
  const codes = new Set<string>();
  const markers = new Map<string, { attribute: string; values: Set<string> }>();
  const types = new Set<string>();
  const preferred = new Set<string>();
  const axes = new Map<string, { title: string; values: Map<string, string> }>();
  for (const method of game.production_methods ?? []) {
    const entry = game.jobs.find((j) => j.type === method.type);
    if (!entry || (entry.kind !== "PRODUCTION" && entry.kind !== "COMPOSITE") || entry.visibility === "INTERNAL")
      throw Error(`Invalid production entry: ${method.type}`);
    if (types.has(entry.type)) throw Error(`duplicate production method: ${entry.type}`);
    types.add(entry.type);
    if (method.axis) {
      const axis = method.axis;
      checkProductionAxis(axis, entry);
      const known = axes.get(axis.key) ?? { title: axis.title, values: new Map<string, string>() };
      if (known.title !== axis.title) throw Error(`Conflicting production axis: ${axis.key}`);
      for (const value of axis.values) {
        const title = known.values.get(value.value);
        if (title !== undefined && title !== value.title)
          throw Error(`Conflicting production axis value: ${axis.key}/${value.value}`);
        known.values.set(value.value, value.title);
      }
      axes.set(axis.key, known);
    }
    const products = jobProductIds(game, entry);
    const primary = method.primary_product_id ?? (products.length === 1 ? products[0] : undefined);
    if (!primary || !products.includes(primary)) throw Error(`Invalid primary product: ${entry.type}`);
    if (method.route) {
      const { code, family, output } = method.route;
      if (!code.trim() || !family.trim() || codes.has(code)) throw Error(`Invalid production route: ${entry.type}`);
      codes.add(code);
      if (output) {
        const product = game.products.find((p) => p.id === primary);
        const field = product?.attributes.find((a) => a.name === output.attribute);
        const marker = markers.get(primary) ?? { attribute: output.attribute, values: new Set<string>() };
        if (
          field?.type !== "ENUM" ||
          !field.enum_values?.some((v) => v.value === output.value) ||
          marker.attribute !== output.attribute ||
          marker.values.has(output.value)
        )
          throw Error(`Invalid production route marker: ${entry.type}`);
        marker.values.add(output.value);
        markers.set(primary, marker);
      }
    }
    const related = method.related_product_ids ?? [];
    if (
      new Set(related).size !== related.length ||
      related.some((id) => products.includes(id) || !game.products.some((product) => product.id === id))
    )
      throw Error(`Invalid related product: ${entry.type}`);
    if (method.purpose === "PREFERRED") {
      if (preferred.has(primary)) throw Error(`duplicate preferred method: ${primary}`);
      preferred.add(primary);
    }
    if (method.batch_type !== undefined) {
      const batch = game.jobs.find((j) => j.type === method.batch_type);
      if (batch?.kind !== "BATCH" || batch.entry_type !== entry.type || batch.visibility === "INTERNAL")
        throw Error(`Invalid production batch: ${method.batch_type}`);
    }
  }
}

export interface GameDeclaration {
  /** kebab-case (`space-cats`). */
  readonly id: string;
  readonly title: string;
  readonly audio_design?: AudioDesign;
  readonly asset_contracts?: readonly AssetContract[];
  readonly products: readonly ProductDeclaration[];
  readonly jobs: readonly AnyJobDeclaration[];
  readonly production_methods?: readonly ProductionMethod[];
  readonly presets?: readonly PresetDeclaration[];
  readonly preferences?: readonly PreferenceDeclaration[];
  readonly allocators?: readonly AllocatorDeclaration[];
  readonly exporters?: readonly ExporterDeclaration[];
  readonly players?: readonly PlayerDeclaration[];
  readonly errors?: readonly GameErrorDeclaration[];
  readonly schedules?: readonly ScheduleDeclaration[];
  /** 工具（ADR-0027 §8）：按声明顺序对外；一个工具一个文件，`src/server/tools/index.ts` 导出 `TOOLS`。 */
  readonly tools?: readonly AnyToolDeclaration[];
  /** 登记表（ADR-0027 §9）：游戏的工艺与尺子，每张表由 `defineRegistry` 造；平台只校验、列出。 */
  readonly registries?: readonly AnyRegistry[];
  /** 本机工作台（只在开发机构建，不进发布包）；装配校验 id 格式与唯一性。 */
  readonly studios?: readonly StudioDeclaration[];
  /** 数据升级（ADR-0043 §8）：按声明顺序串行执行，每个成功一次后记台账；`run` 只能经 `ctx` 的模块合同读写。 */
  readonly upgrades?: readonly UpgradeDeclaration[];
}

/** The error code prefix (`gameErrorPrefix`) and the Job namespace (`jobNamespace`) are derived from `id`, never declared. */
export function defineGame(declaration: GameDeclaration): GameDeclaration {
  checkProductionMethods(declaration);
  for (const job of declaration.jobs) checkJobExamples(job);
  const keys = new Set<string>();
  for (const contract of declaration.asset_contracts ?? []) {
    const d = contract.definition;
    const key = d.id + "@" + d.version;
    if (d.game_id !== declaration.id || keys.has(key)) throw Error("Invalid asset contract: " + key);
    const positions = contractPositions(contract, declaration.products);
    for (const slot of [...d.slots, ...positions.map((p) => p.slot)]) {
      const spec = declaration.products.find((p) => p.id === slot.product_id)?.slot_spec;
      const parsed = spec?.schema.safeParse(slot.spec);
      if (!parsed?.success || canonicalJson(parsed.data) !== canonicalJson(slot.spec))
        throw Error(`Invalid asset contract: ${key} / ${slot.name} (${slot.product_id}) spec`);
    }
    keys.add(key);
  }
  if (declaration.audio_design)
    checkAudioDesign(declaration.id, declaration.audio_design, declaration.asset_contracts ?? []);
  return declaration;
}

/** 正式产品的唯一归属。批量按条目声明，复合不能拿调用图代替产品合同。 */
export function jobProductIds(game: GameDeclaration, job: AnyJobDeclaration): string[] {
  if (job.kind === "PLAIN") return [];
  if (job.kind === "PRODUCTION") return [job.product];
  if (job.kind === "BATCH") {
    const entry = game.jobs.find((j) => j.type === job.entry_type);
    if (entry?.kind !== "PRODUCTION") throw new Error(`Invalid batch entry: ${job.entry_type}`);
    return [entry.product];
  }
  if (
    new Set(job.products).size !== job.products.length ||
    job.products.some((id) => !game.products.some((p) => p.id === id))
  )
    throw new Error(`Invalid formal products for ${job.type}`);
  return [...job.products];
}
