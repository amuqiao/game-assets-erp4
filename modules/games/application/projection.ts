// Registry data as resources (ADR-0011 §2, ADR-0040 §2.1): games, products and Job types projected from the frozen
// declarations. They say what a game has, never how a page shows it.
import type { AnyJobType } from "@erp4/jobs";
import {
  type AnyJobDeclaration,
  type AttributeDeclaration,
  type GameDeclaration,
  gameErrorPrefix,
  JobExampleSchema,
  type JsonSchema,
  jobProductIds,
  jsonSchemaOf,
  type ProductDeclaration,
} from "@erp4/sdk";
import type { Decl, PublicDecl } from "../contract/schemas.ts";
import { publicDecl } from "./diff.ts";
import type { AttributeView, GameView, JobTypeView, JsonSchemaValue } from "./views.ts";

export type { AttributeView, GameView, JobTypeView, ProductView } from "./views.ts";

export function gameView(game: GameDeclaration): GameView {
  return {
    id: game.id,
    title: game.title,
    error_prefix: gameErrorPrefix(game.id),
    ...(game.audio_design ? { audio_design_revision: game.audio_design.revision } : {}),
  };
}

function attributeView(attribute: AttributeDeclaration): AttributeView {
  return {
    name: attribute.name,
    title: attribute.title,
    type: attribute.type,
    item_type: attribute.item_type ?? null,
    constraints: { ...attribute.constraints },
    enum_values: attribute.enum_values?.map(({ value, title }) => ({ value, title })) ?? null,
    required: attribute.required,
    source: attribute.source,
    unit: attribute.unit ?? null,
    description: attribute.description ?? null,
    key: attribute.key ?? false,
  };
}

/** A declared product as G2 publishes it, before the plan adds `pending`. */
export function productDeclarationView(product: ProductDeclaration): Decl {
  return {
    id: product.id,
    title: product.title,
    description: product.description ?? null,
    attributes: product.attributes.map(attributeView),
    title_attribute: product.title_attribute,
    description_attribute: product.description_attribute ?? null,
    summary_attributes: product.summary_attributes ? [...product.summary_attributes] : null,
    media: {
      content: [...product.media.content],
      report: product.media.report ? [...product.media.report] : null,
      max_bytes: product.media.max_bytes ?? null,
      fields: product.media.fields ? product.media.fields.map((f) => ({ key: f.key, title: f.title })) : null,
      frames: product.media.frames
        ? {
            count: product.media.frames.count,
            labels: product.media.frames.labels ?? null,
            layers: product.media.frames.layers ?? null,
            anchors: product.media.frames.anchors ?? null,
          }
        : null,
      waveform: product.media.waveform ?? null,
      loop: product.media.loop ?? null,
      nine_slice: product.media.nine_slice ? { ...product.media.nine_slice } : null,
    },
    sources: (product.sources ?? []).map((source) => ({
      role: source.role,
      title: source.title,
      product_id: source.product,
      required: source.required,
      many: source.many ? { min: source.many.min, max: source.many.max } : null,
      required_on_restore: source.required_on_restore ?? false,
      propagate: source.propagate ?? false,
      reference: source.reference ?? false,
    })),
    slot_attribute: product.slot_attribute ?? null,
    slot_spec: product.slot_spec ? { schema: asJson(jsonSchemaOf(product.slot_spec.schema, "input")) } : null,
    importable: product.importable ?? false,
    ...(product.review_required ? { review_required: true } : {}),
    ...(product.review_tags
      ? { review_tags: { approved: [...product.review_tags.approved], rejected: [...product.review_tags.rejected] } }
      : {}),
    appearance: product.appearance
      ? { icon: product.appearance.icon ?? null, color: product.appearance.color ?? null }
      : null,
    default_grades: product.default_grades ? structuredClone([...product.default_grades]) : null,
  };
}

/** A declared product as G2 publishes it (`pending` is the plan's to add). */
export const publicProductView = (product: ProductDeclaration): PublicDecl =>
  publicDecl(productDeclarationView(product));

/** Assembly validation guarantees declared references resolve; a miss here is a wiring bug. */
function assembled<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`Assembly let an unresolved ${what} through`);
  return value;
}

/** z.toJSONSchema output is plain JSON; typed as such for the response. */
const asJson = (schema: JsonSchema) => schema as JsonSchemaValue;

/**
 * A Job type as G3 publishes it. `type` is what the engine runs (queue, retry, timeout, errors, parameters and result as
 * assembled: a production type's parameters include `preference` / `target_grade` and its result is the platform's
 * fixed shell); `declaration` is the game's declaration when the type is a game's, which adds product, inputs and
 * preferences.
 */
export function jobTypeView(
  type: AnyJobType,
  game: GameDeclaration | undefined,
  declaration: AnyJobDeclaration | undefined,
): JobTypeView {
  const production = declaration?.kind === "PRODUCTION" ? declaration : undefined;
  const method = game?.production_methods?.find((m) => m.type === type.type || m.batch_type === type.type);
  const products = game && declaration ? jobProductIds(game, declaration) : [];
  const preferences = declaration?.kind === "BATCH" ? declaration.ranking?.preferences : production?.preferences;
  const product = production ? game?.products.find((p) => p.id === production.product) : undefined;
  return {
    type: type.type,
    title: type.title,
    description: type.description,
    origin: declaration === undefined ? "PLATFORM" : "GAME",
    visibility: type.visibility,
    kind: type.kind,
    execution: type.execution,
    product_ids: products,
    production_method: method
      ? {
          entry_type: method.type,
          batch_type: method.batch_type ?? null,
          primary_product_id: assembled(method.primary_product_id ?? products[0], "primary product"),
          ...(method.related_product_ids ? { related_product_ids: [...method.related_product_ids] } : {}),
          purpose: method.purpose ?? "STANDARD",
          ...(method.route ? { route: method.route } : {}),
          ...(method.axis
            ? { axis: { ...method.axis, values: method.axis.values.map((entry) => ({ ...entry })) } }
            : {}),
        }
      : null,
    inputs: (production?.inputs ?? []).map((role) => ({
      role,
      product_id: assembled(
        product?.sources?.find((s) => s.role === role),
        `source role ${role}`,
      ).product,
    })),
    params_schema: asJson(jsonSchemaOf(type.params, "input")),
    ...(declaration?.examples
      ? { examples: declaration.examples.map((example) => JobExampleSchema.parse(example)) }
      : {}),
    result_schema: asJson(jsonSchemaOf(type.result, "output")),
    error_codes: [...type.errors],
    retry:
      type.execution === "LEAF" && type.retry
        ? { max: type.retry.max, backoff_ms: type.retry.backoff_ms, on: [...type.retry.on] }
        : null,
    timeout_ms: type.timeout_ms ?? null,
    queue: type.queue,
    child_types: type.execution === "ORCHESTRATED" ? [...type.childTypes] : [],
    preferences: preferences
      ? {
          allowed: preferences.allowed.map((id) => {
            const preference = assembled(
              game?.preferences?.find((p) => p.id === id),
              `preference ${id}`,
            );
            return { id, title: preference.title, description: preference.description };
          }),
          default: preferences.default,
        }
      : null,
    max_items: production?.max_items ?? null,
    paid: type.paid ?? declaration?.paid ?? false,
    target_kind: null,
    steps: (type.steps ?? []).map((s) => ({ key: s.key, title: s.title })),
  };
}
