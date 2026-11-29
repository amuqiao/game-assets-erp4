// The Job parameter form (ADR-0033, white-listed in ADR-0032 §2): rjsf with its antd theme over the type's
// `params_schema` (JSON Schema 2020-12, Ajv2020). This file is the only place the workbench walks a parameter schema
// (`uiSchemaOf`, `evidenceParam`): `x-ref` fields get the page's reference widgets (件 → a picker, 档位 → the ladder's
// grades, 证据 → the evidence picker), enums get
// their Chinese titles where the contract has them (`oneOf` const options with titles natively, as the SDK's `choice()` publishes them; the platform's `preference` from the
// type's declared preferences), and untitled reserved parameters their platform words. Ajv hints show while typing
// (`liveValidate`), in Chinese; the server's check (`validate_only`) is the authority, its `errors[]` land on the fields
// they point at, minus fields Ajv already flags (one message per field). ⌘/Ctrl+Enter submits.
import Form from "@rjsf/antd";
import type { ErrorSchema, RJSFSchema, RJSFValidationError, UiSchema, WidgetProps } from "@rjsf/utils";
import { customizeValidator } from "@rjsf/validator-ajv8";
import Ajv2020 from "ajv/dist/2020.js";
import { type ComponentType, type ReactNode, useRef, useState } from "react";

/** One `x-ref` kind's widget; `options.product` is the referenced product. */
export type RefWidget = ComponentType<WidgetProps>;

export interface ParamsFormProps {
  readonly schema: RJSFSchema;
  readonly formData: Record<string, unknown>;
  /** Every change; `edited` is false when rjsf only filled in the schema's defaults (no field was touched). */
  readonly onChange: (formData: Record<string, unknown>, edited: boolean) => void;
  readonly onSubmit: (formData: Record<string, unknown>) => void;
  /** The server check's field errors (`errors[]` of the problem). */
  readonly serverErrors: readonly { readonly pointer: string; readonly message: string }[];
  readonly refWidgets: { readonly ITEM: RefWidget; readonly GRADE: RefWidget; readonly EVIDENCE: RefWidget };
  /** Titles of enum values by parameter name, where the schema carries none (`preference`). */
  readonly enumTitles: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Titles of parameters the schema leaves untitled (the reserved `preference`, `target_grade`). */
  readonly paramTitles: Readonly<Record<string, string>>;
  readonly disabled: boolean;
  /** The submit row, rendered inside the form so Enter and the button submit through rjsf. */
  readonly children: ReactNode;
}

const validator = customizeValidator({ AjvClass: Ajv2020 });

const asSchema = (value: unknown): RJSFSchema | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as RJSFSchema) : undefined;

const refOf = (schema: RJSFSchema): { kind: string; product?: string } | undefined =>
  asSchema((schema as Record<string, unknown>)["x-ref"]) as { kind: string; product?: string } | undefined;

/** The uiSchema of one schema node; `name` is its property name (titles and enum words are looked up by it). */
function uiOf(schema: RJSFSchema, name: string | undefined, props: ParamsFormProps): UiSchema {
  const ui: Record<string, unknown> = {};
  const ref = refOf(schema);
  if (ref?.kind === "ITEM" || ref?.kind === "GRADE") {
    ui["ui:widget"] = ref.kind === "ITEM" ? "itemRef" : "gradeRef";
    ui["ui:options"] = { product: ref.product };
  } else if (ref?.kind === "EVIDENCE") ui["ui:widget"] = "evidenceRef";
  if (name !== undefined && schema.title === undefined && props.paramTitles[name] !== undefined)
    ui["ui:title"] = props.paramTitles[name];
  const titles = name === undefined ? undefined : props.enumTitles[name];
  if (titles !== undefined && Array.isArray(schema.enum))
    ui["ui:enumNames"] = schema.enum.map((value) => titles[String(value)] ?? String(value));
  const items = asSchema(schema.items);
  if (items !== undefined) ui.items = uiOf(items, undefined, props);
  const properties = asSchema(schema.properties);
  if (properties !== undefined)
    for (const [key, child] of Object.entries(properties)) {
      const childSchema = asSchema(child);
      if (childSchema !== undefined) ui[key] = uiOf(childSchema, key, props);
    }
  return ui;
}

/** The form's uiSchema: the one walk over the parameter schema (ADR-0033). */
export function uiSchemaOf(props: ParamsFormProps): UiSchema {
  const ui = uiOf(props.schema, undefined, props) as Record<string, Record<string, unknown>>;
  return ui;
}

/**
 * The first top-level parameter referencing evidence (`x-ref.kind = EVIDENCE`, itself or as an array's items) and the
 * parameters that pick `evidenceId` again through it; null when the schema takes no evidence (用它重选).
 */
export function evidenceParam(schema: RJSFSchema, evidenceId: string): Record<string, unknown> | null {
  for (const [key, child] of Object.entries(asSchema(schema.properties) ?? {})) {
    const node = asSchema(child);
    if (node === undefined) continue;
    if (refOf(node)?.kind === "EVIDENCE") return { [key]: evidenceId };
    const items = asSchema(node.items);
    if (items !== undefined && refOf(items)?.kind === "EVIDENCE") return { [key]: [evidenceId] };
  }
  return null;
}

const LIMIT_WORDS: Readonly<Record<string, (limit: unknown) => string>> = {
  minimum: (limit) => `不能小于 ${limit}`,
  maximum: (limit) => `不能大于 ${limit}`,
  exclusiveMinimum: (limit) => `必须大于 ${limit}`,
  exclusiveMaximum: (limit) => `必须小于 ${limit}`,
  minLength: (limit) => `长度不能少于 ${limit}`,
  maxLength: (limit) => `长度不能超过 ${limit}`,
  minItems: (limit) => `至少 ${limit} 项`,
  maxItems: (limit) => `最多 ${limit} 项`,
};
const PLAIN_WORDS: Readonly<Record<string, string>> = {
  required: "必填",
  type: "类型不对",
  enum: "不在可选值中",
  const: "不在可选值中",
  oneOf: "不在可选值中",
  pattern: "格式不对",
  format: "格式不对",
  uniqueItems: "不能有重复项",
  additionalProperties: "不认识的字段",
  multipleOf: "不是允许的步长",
};

/** Ajv's messages in Chinese (ADR-0004 §M1 验证结论: `transformErrors`). */
export function transformErrors(errors: RJSFValidationError[]): RJSFValidationError[] {
  return errors.map((error) => {
    const limit = LIMIT_WORDS[error.name ?? ""];
    const params = error.params as { limit?: unknown } | undefined;
    const message = limit ? limit(params?.limit) : PLAIN_WORDS[error.name ?? ""];
    return message === undefined ? error : { ...error, message, stack: `${error.property ?? ""} ${message}` };
  });
}

/** `/params/a/0/b` → `["a", "0", "b"]` (JSON Pointer, RFC 6901); null for a pointer outside the parameters. */
export function paramsPath(pointer: string): string[] | null {
  if (pointer !== "/params" && !pointer.startsWith("/params/")) return null;
  return pointer
    .slice("/params".length)
    .split("/")
    .slice(1)
    .map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"));
}

const at = (schema: ErrorSchema | undefined, path: readonly string[]): ErrorSchema | undefined =>
  path.reduce<ErrorSchema | undefined>((node, key) => (node as Record<string, ErrorSchema> | undefined)?.[key], schema);

/** The server's field errors as an rjsf error schema, skipping fields `local` (Ajv's result) already flags. */
export function serverErrorSchema(
  errors: ParamsFormProps["serverErrors"],
  local: ErrorSchema | undefined,
): ErrorSchema {
  const root: Record<string, unknown> = {};
  for (const error of errors) {
    const path = paramsPath(error.pointer);
    if (path === null || (at(local, path)?.__errors?.length ?? 0) > 0) continue;
    let node = root;
    for (const key of path) {
      node[key] ??= {};
      node = node[key] as Record<string, unknown>;
    }
    node.__errors = [...((node.__errors as string[] | undefined) ?? []), error.message];
  }
  return root as ErrorSchema;
}

export function ParamsForm(props: ParamsFormProps) {
  const form = useRef<{ submit: () => void } | null>(null);
  const { ITEM: itemRef, GRADE: gradeRef, EVIDENCE: evidenceRef } = props.refWidgets;
  // Ajv's hints show from the first edit on (`liveValidate`); until then every server error is shown.
  const [edited, setEdited] = useState(false);
  const local = edited
    ? validator.validateFormData(props.formData, props.schema, undefined, transformErrors).errorSchema
    : undefined;
  return (
    <fieldset
      aria-label="参数"
      className="erp4-params"
      style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        form.current?.submit();
      }}
    >
      <Form
        ref={form as never}
        schema={props.schema}
        uiSchema={uiSchemaOf(props)}
        formData={props.formData}
        validator={validator}
        widgets={{ itemRef, gradeRef, evidenceRef }}
        experimental_defaultFormStateBehavior={{ constAsDefaults: "skipOneOf" }}
        transformErrors={transformErrors}
        extraErrors={serverErrorSchema(props.serverErrors, local)}
        liveValidate="onChange"
        showErrorList={false}
        noHtml5Validate
        disabled={props.disabled}
        onChange={(event, fieldId) => {
          // rjsf reports filling in defaults as a change without a field id; only a touched field is an edit.
          const touched = fieldId !== undefined;
          if (touched) setEdited(true);
          props.onChange((event.formData ?? {}) as Record<string, unknown>, touched);
        }}
        onSubmit={(event) => props.onSubmit((event.formData ?? {}) as Record<string, unknown>)}
      >
        {props.children}
      </Form>
    </fieldset>
  );
}
