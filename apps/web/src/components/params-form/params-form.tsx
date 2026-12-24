// Job 参数的 RJSF 容器（ADR-0033）。AJV 即时提示，生产前检查以后端返回的 JSON Pointer 为准。
import Form from "@rjsf/antd";
import type { ErrorSchema, RJSFSchema, RJSFValidationError, WidgetProps } from "@rjsf/utils";
import { customizeValidator } from "@rjsf/validator-ajv8";
import Ajv2020 from "ajv/dist/2020.js";
import { Select } from "antd";
import { type ComponentType, type ReactNode, useRef, useState } from "react";
import { Base64FileWidget } from "./base64-file-widget.tsx";
import { ExampleFieldTemplate } from "./params-form-example-field.tsx";
import { ArtSubjectsField } from "./params-form-subjects.tsx";
import { PercentWidget } from "./percent-widget.tsx";
import { asSchema, uiSchemaOf } from "./schema-ui.ts";
import { TuningTemplate } from "./tuning-template.tsx";
import { VariantField } from "./variant-field.tsx";

export { evidenceParam, uiSchemaOf, withDeclaredDefaults } from "./schema-ui.ts";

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
  readonly refWidgets: { readonly ITEM: RefWidget; readonly GRADE: RefWidget; readonly IMAGE_EVIDENCE: RefWidget };
  /** Titles of enum values by parameter name, where the schema carries none (`preference`). */
  readonly enumTitles: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Titles of parameters the schema leaves untitled (the reserved `preference`, `target_grade`). */
  readonly paramTitles: Readonly<Record<string, string>>;
  readonly disabled: boolean;
  /** The submit row, rendered inside the form so Enter and the button submit through rjsf. */
  readonly children: ReactNode;
}

function OptionalBoolean({ id, value, onChange, disabled, readonly, label }: WidgetProps) {
  return (
    <Select
      id={id}
      aria-label={label}
      allowClear
      placeholder="不限制"
      disabled={Boolean(disabled || readonly)}
      value={value === undefined ? undefined : String(value)}
      options={[
        { value: "true", label: "是" },
        { value: "false", label: "否" },
      ]}
      onChange={(next) => onChange(next === undefined ? undefined : next === "true")}
    />
  );
}
const validator = customizeValidator({ AjvClass: Ajv2020 });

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
  anyOf: "不在可选值中",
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
  const { ITEM: itemRef, GRADE: gradeRef, IMAGE_EVIDENCE: evidenceRef } = props.refWidgets;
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
        widgets={{
          itemRef,
          gradeRef,
          evidenceRef,
          percent: PercentWidget,
          base64File: Base64FileWidget,
          optionalBoolean: OptionalBoolean,
        }}
        fields={{ variant: VariantField, artSubjects: ArtSubjectsField }}
        formContext={{
          updateParams: (next: Record<string, unknown>) => {
            setEdited(true);
            props.onChange(next, true);
          },
        }}
        templates={{ ObjectFieldTemplate: TuningTemplate, FieldTemplate: ExampleFieldTemplate }}
        experimental_defaultFormStateBehavior={{
          constAsDefaults: "skipOneOf",
          emptyObjectFields: "populateRequiredDefaults",
        }}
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
          // 背景来源只能由来源选择器切换。清空子字段保留无效值，防止缺项变成购买 AI 背景。
          const next: Record<string, unknown> = { ...event.formData };
          for (const [key, node] of Object.entries(props.schema.properties ?? {})) {
            const role = asSchema(node)?.["x-parameter-role"];
            if (
              (role === "SCENE_THEME" || role === "SCENE_EVIDENCE") &&
              props.formData[key] !== undefined &&
              next[key] === undefined
            )
              next[key] = "";
          }
          props.onChange(next, touched);
        }}
        onSubmit={(event) => props.onSubmit((event.formData ?? {}) as Record<string, unknown>)}
      >
        {props.children}
      </Form>
    </fieldset>
  );
}
