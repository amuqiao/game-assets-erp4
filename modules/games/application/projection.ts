// Registry data as resources (ADR-0011 §2, ADR-0040 §2.1): games, products and Job types projected from the frozen
// declarations. They say what a game has, never how a page shows it.
import type { AnyJobType } from "@erp4/jobs";
import {
  type AnyJobDeclaration,
  type AttributeDeclaration,
  type GameDeclaration,
  type JsonSchema,
  jsonSchemaOf,
  type ProductDeclaration,
  z,
} from "@erp4/sdk";
import type { AttributeView, GameView, JobTypeView, JsonSchemaValue, ProductView } from "./views.ts";

export type { AttributeView, GameView, JobTypeView, ProductView } from "./views.ts";

export function gameView(game: GameDeclaration): GameView {
  return { id: game.id, title: game.title, error_prefix: game.errorPrefix };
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

/** A declared product as G2 publishes it, before the registration adds `deactivated_at`. */
export function productDeclarationView(product: ProductDeclaration): Omit<ProductView, "deactivated_at"> {
  return {
    id: product.id,
    title: product.title,
    description: product.description ?? null,
    attributes: product.attributes.map(attributeView),
    title_attribute: product.title_attribute,
    media: { content: [...product.media.content], report: product.media.report ? [...product.media.report] : null },
    sources: (product.sources ?? []).map((source) => ({
      role: source.role,
      title: source.title,
      product_id: source.product,
      required: source.required,
      many: source.many ? { min: source.many.min, max: source.many.max } : null,
    })),
    appearance: product.appearance
      ? { icon: product.appearance.icon ?? null, color: product.appearance.color ?? null }
      : null,
  };
}

/** Assembly validation guarantees declared references resolve; a miss here is a wiring bug. */
function assembled<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`Assembly let an unresolved ${what} through`);
  return value;
}

/** The platform's fixed result shells (ADR-0040 §2.2 `result`): production and batch types do not declare their own. */
const PRODUCTION_RESULT = z.strictObject({
  items: z.array(
    z.strictObject({
      item_id: z.string(),
      rank: z.int32(),
      recommended: z.boolean(),
      matched: z.boolean().nullable(),
    }),
  ),
});
const BATCH_RESULT = z.strictObject({
  entries: z.array(z.strictObject({ index: z.int32(), call_key: z.string(), job_id: z.string(), state: z.string() })),
});

/** z.toJSONSchema output is plain JSON; typed as such for the response. */
const asJson = (schema: JsonSchema) => schema as JsonSchemaValue;

function resultSchemaOf(declaration: AnyJobDeclaration | undefined, type: AnyJobType): JsonSchemaValue {
  if (declaration?.kind === "PRODUCTION") return asJson(jsonSchemaOf(PRODUCTION_RESULT, "output"));
  if (declaration?.kind === "BATCH") return asJson(jsonSchemaOf(BATCH_RESULT, "output"));
  return asJson(jsonSchemaOf(type.result, "output"));
}

/**
 * A Job type as G3 publishes it. `type` is what the engine runs (queue, retry, timeout and errors as assembled);
 * `declaration` is the game's declaration when the type is a game's, which adds product, inputs and preferences.
 */
export function jobTypeView(
  type: AnyJobType,
  game: GameDeclaration | undefined,
  declaration: AnyJobDeclaration | undefined,
): JobTypeView {
  const production = declaration?.kind === "PRODUCTION" ? declaration : undefined;
  const product = production ? game?.products.find((p) => p.id === production.product) : undefined;
  return {
    type: type.type,
    title: type.title,
    description: type.description,
    origin: declaration === undefined ? "PLATFORM" : "GAME",
    visibility: type.visibility,
    kind: type.kind,
    execution: type.execution,
    product_id: production?.product ?? null,
    inputs: (production?.inputs ?? []).map((role) => ({
      role,
      product_id: assembled(
        product?.sources?.find((s) => s.role === role),
        `source role ${role}`,
      ).product,
    })),
    params_schema: asJson(jsonSchemaOf(type.params, "input")),
    result_schema: resultSchemaOf(declaration, type),
    error_codes: [...type.errors],
    retry:
      type.execution === "LEAF" && type.retry
        ? { max: type.retry.max, backoff_ms: type.retry.backoff_ms, on: [...type.retry.on] }
        : null,
    timeout_ms: type.timeout_ms ?? null,
    queue: type.queue,
    child_types: type.execution === "ORCHESTRATED" ? [...type.childTypes] : [],
    preferences: production?.preferences
      ? {
          allowed: production.preferences.allowed.map((id) => {
            const preference = assembled(
              game?.preferences?.find((p) => p.id === id),
              `preference ${id}`,
            );
            return { id, title: preference.title, description: preference.description };
          }),
          default: production.preferences.default,
        }
      : null,
    max_items: production?.max_items ?? null,
    paid: declaration?.paid ?? false,
    target_kind: null,
  };
}
