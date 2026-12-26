import type { RJSFSchema, UiSchema } from "@rjsf/utils";

interface SchemaUiProps {
  readonly formData?: Record<string, unknown>;
  readonly schema: RJSFSchema;
  readonly enumTitles: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly paramTitles: Readonly<Record<string, string>>;
}

type Literal = string | number | boolean;
export type Variant = {
  readonly label: string;
  readonly schema: RJSFSchema;
  readonly value: Literal | undefined;
  readonly tag?: { readonly key: string; readonly value: Literal };
};

export const asSchema = (value: unknown): RJSFSchema | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as RJSFSchema) : undefined;

const constValue = (schema: RJSFSchema | undefined): Literal | undefined => {
  const value = schema?.const;
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : undefined;
};

/** 只识别带标题的互斥分支，保留其他联合的 RJSF 默认行为。 */
export function variantsOf(schema: RJSFSchema): Variant[] | undefined {
  if (!schema.oneOf?.length || schema.oneOf.length < 2) return undefined;
  const variants = schema.oneOf.flatMap((option) => {
    const node = asSchema(option);
    return node?.title ? [{ label: node.title, schema: node, value: constValue(node) }] : [];
  });
  if (variants.length !== schema.oneOf.length) return undefined;
  const objects = variants.filter((option) => option.schema.type === "object");
  if (objects.length === 1 && variants.every((option) => option === objects[0] || option.value !== undefined)) {
    return variants;
  }
  if (objects.length !== variants.length) return undefined;
  const key = objects[0]?.schema.required?.find((name) => {
    const values = objects.map(({ schema: branch }) =>
      branch.required?.includes(name) ? constValue(asSchema(branch.properties?.[name])) : undefined,
    );
    return !values.includes(undefined) && new Set(values).size === objects.length;
  });
  return key === undefined
    ? undefined
    : variants.map((option) => ({
        ...option,
        tag: { key, value: constValue(asSchema(option.schema.properties?.[key])) as Literal },
      }));
}

export const isTuning = (schema: unknown): boolean =>
  (asSchema(schema) as Record<string, unknown> | undefined)?.["x-parameter-role"] === "TUNING";

const refOf = (schema: RJSFSchema): { kind: string; product?: string } | undefined =>
  asSchema((schema as Record<string, unknown>)["x-ref"]) as { kind: string; product?: string } | undefined;

/** 示例只投影到普通文本控件，不改变默认值、引用或枚举。 */
export function textExample(schema: RJSFSchema): string | undefined {
  if (
    schema.type !== "string" ||
    schema.format ||
    schema.enum ||
    schema.const !== undefined ||
    schema.oneOf ||
    schema.anyOf ||
    refOf(schema) ||
    !Array.isArray(schema.examples)
  )
    return undefined;
  return schema.examples
    ?.find((value): value is string => typeof value === "string" && value.trim().length > 0)
    ?.trim();
}

function uiOf(schema: RJSFSchema, name: string | undefined, props: SchemaUiProps): UiSchema {
  if (schema.readOnly === true) return { "ui:widget": "hidden" };
  const ui: UiSchema = {};
  if (["ART_BRIEF", "CREATIVE_BRIEF"].includes(String(schema["x-parameter-role"]))) ui["ui:field"] = "artBrief";
  if (schema["x-parameter-role"] === "CONTRACT_ACTIVATION") ui["ui:widget"] = "contractActivation";
  if (schema["x-parameter-role"] === "MODEL_RENDER") {
    const key = schema["x-model-field"];
    if (typeof key !== "string") throw Error("Missing model source field");
    ui["ui:widget"] = "MODEL_RENDER";
    const model = props.formData?.[key];
    ui["ui:options"] = { model: typeof model === "string" ? model : undefined };
  }
  const example = textExample(schema);
  if (example !== undefined) ui["ui:placeholder"] = `例如：${example}`;
  if (schema["x-parameter-role"] === "PERCENT" && (schema.type === "integer" || schema.type === "number"))
    ui["ui:widget"] = "percent";
  if (schema.type === "string" && schema.contentEncoding === "base64" && typeof schema.contentMediaType === "string")
    ui["ui:widget"] = "base64File";
  if (schema.type === "string" && schema.pattern === "^#[0-9a-fA-F]{6}$") ui["ui:widget"] = "color";
  const ref = refOf(schema);
  if (ref?.kind === "ITEM" || ref?.kind === "GRADE") {
    ui["ui:widget"] = ref.kind === "ITEM" ? "itemRef" : "gradeRef";
    ui["ui:options"] = { product: ref.product };
  } else if (ref?.kind === "IMAGE_EVIDENCE") ui["ui:widget"] = "evidenceRef";
  if (name !== undefined && schema.title === undefined && props.paramTitles[name] !== undefined)
    ui["ui:title"] = props.paramTitles[name];
  const titles = name === undefined ? undefined : props.enumTitles[name];
  if (titles !== undefined && Array.isArray(schema.enum))
    ui["ui:enumNames"] = schema.enum.map((value) => titles[String(value)] ?? String(value));
  if (schema.type === "boolean" && schema["x-widget"] === "optional-boolean") ui["ui:widget"] = "optionalBoolean";
  if (schema.type === "string" && schema["x-widget"] === "multiline") {
    ui["ui:widget"] = "textarea";
    ui["ui:options"] = { rows: 8 };
  }
  const items = asSchema(schema.items);
  if (items !== undefined) ui.items = uiOf(items, undefined, props);
  for (const [key, child] of Object.entries(schema.properties ?? {})) {
    const node = asSchema(child);
    if (node !== undefined) ui[key] = uiOf(node, key, props);
  }
  for (const union of ["oneOf", "anyOf"] as const) {
    if (!schema[union]) continue;
    ui[union] = schema[union].map((child) => {
      const node = asSchema(child);
      return node ? uiOf(node, undefined, props) : {};
    });
  }
  const variants = variantsOf(schema);
  if (variants) {
    ui["ui:field"] = "variant";
    ui["ui:options"] = { fieldReplacesAnyOrOneOf: true, variants };
    for (const [index, variant] of variants.entries()) {
      const branchUi = ui.oneOf[index];
      if (variant.tag) branchUi[variant.tag.key] = { "ui:widget": "hidden" };
      branchUi["ui:title"] = "";
    }
  }
  return ui;
}

/** 参数 schema 只在这个部件内投影。 */
export function uiSchemaOf(props: SchemaUiProps): UiSchema {
  return uiOf(props.schema, undefined, props);
}

/** 用证据重选时，按合同找到接收证据的根字段。 */
export function evidenceParam(schema: RJSFSchema, evidenceId: string): Record<string, unknown> | null {
  for (const [key, child] of Object.entries(schema.properties ?? {})) {
    const node = asSchema(child);
    if (node === undefined) continue;
    if (refOf(node)?.kind === "IMAGE_EVIDENCE") return { [key]: evidenceId };
    const items = asSchema(node.items);
    if (items !== undefined && refOf(items)?.kind === "IMAGE_EVIDENCE") return { [key]: [evidenceId] };
  }
  return null;
}

/** 使用当前对象直接声明的默认值。可选子对象由用户选择后再实填。 */
export function withDeclaredDefaults(schema: RJSFSchema, params: Record<string, unknown>): Record<string, unknown> {
  const defaults = Object.entries(schema.properties ?? {}).flatMap(([key, node]) => {
    const value = asSchema(node)?.default;
    return value === undefined ? [] : [[key, value]];
  });
  return { ...Object.fromEntries(defaults), ...params };
}

/** 子字段的选择只在当前来源下有效。 */
export function dependentParams(schema: RJSFSchema, before: Record<string, unknown>, values: Record<string, unknown>) {
  // 背景来源只能由来源选择器切换。清空子字段保留无效值，防止缺项变成购买 AI 背景。
  const next: Record<string, unknown> = { ...values };
  for (const [key, node] of Object.entries(schema.properties ?? {})) {
    if (asSchema(node)?.readOnly === true) delete next[key];
    const role = asSchema(node)?.["x-parameter-role"];
    const model = asSchema(node)?.["x-model-field"];
    if (role === "MODEL_RENDER" && typeof model === "string" && next[model] !== before[model]) delete next[key];
    if (
      ["SCENE_THEME", "SCENE_EVIDENCE", "REPLAY_EVIDENCE", "ART_CONCEPT"].includes(String(role)) &&
      before[key] !== undefined &&
      next[key] === undefined
    )
      next[key] = "";
  }

  return next;
}
