import type { FieldProps, UiSchema } from "@rjsf/utils";
import { ariaDescribedByIds } from "@rjsf/utils";
import { Flex, Select, Typography } from "antd";
import { asSchema, type Variant, withDeclaredDefaults } from "./schema-ui.ts";

function matches(option: Variant, data: unknown): boolean {
  if (option.value !== undefined) return data === option.value;
  const object = asSchema(data);
  return object !== undefined && (option.tag === undefined || object[option.tag.key] === option.tag.value);
}

/** 复用 RJSF 分支字段和校验。这里把同一个选择器的选项映射到参数值。 */
export function VariantField(props: FieldProps) {
  const { schema, uiSchema, registry, formData, fieldPathId, disabled, readonly, required } = props;
  const variants = uiSchema?.["ui:options"]?.variants as readonly Variant[];
  const activeIndex = variants.findIndex((option) => matches(option, formData));
  const active = variants[activeIndex];
  const branchUi = (uiSchema?.oneOf as UiSchema[] | undefined)?.[activeIndex] ?? {};
  const { SchemaField } = registry.fields;
  if (!SchemaField) throw new Error("RJSF schema field is unavailable");
  const label = uiSchema?.["ui:title"] ?? schema.title ?? props.name;
  const invalid = formData !== undefined && active === undefined;

  function choose(index: number | undefined) {
    const next = index === undefined ? undefined : variants[index];
    let nextData: unknown = next?.value;
    if (next && next.value === undefined) {
      const { schemaUtils } = registry;
      const carried = schemaUtils.sanitizeDataForNewSchema(next.schema, active?.schema, formData);
      // RJSF 把退出分支的字段置为 undefined。沿用 HTTP JSON 的形状，让即时校验和提交看到相同的字段。
      const json = asSchema(JSON.parse(JSON.stringify(carried ?? {}))) ?? {};
      const shared = Object.fromEntries(
        Object.entries(json).filter(([key]) => Object.hasOwn(next.schema.properties ?? {}, key)),
      );
      if (next.tag) shared[next.tag.key] = next.tag.value;
      nextData = schemaUtils.getDefaultFormState(next.schema, withDeclaredDefaults(next.schema, shared));
    }
    props.onChange(nextData, fieldPathId.path, undefined, fieldPathId.$id);
  }

  return (
    <Flex vertical gap="small">
      <label htmlFor={fieldPathId.$id}>
        {label}
        {required ? " *" : ""}
      </label>
      <Select<number | undefined>
        id={fieldPathId.$id}
        aria-describedby={ariaDescribedByIds(fieldPathId.$id)}
        aria-invalid={invalid || Boolean(props.rawErrors?.length)}
        aria-required={required}
        status={invalid || props.rawErrors?.length ? "error" : ""}
        placeholder={required ? "请选择" : "使用默认配置"}
        allowClear={!required}
        disabled={Boolean(disabled || readonly)}
        value={active === undefined ? undefined : activeIndex}
        options={variants.map(({ label: optionLabel }, index) => ({ label: optionLabel, value: index }))}
        onChange={choose}
      />
      {invalid ? <Typography.Text type="danger">原参数中的选项已不可用，请重新选择。</Typography.Text> : null}
      {active && active.value === undefined ? (
        <SchemaField {...props} key={activeIndex} schema={active.schema} uiSchema={branchUi} />
      ) : null}
    </Flex>
  );
}
