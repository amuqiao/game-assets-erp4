// 简报是一个受控对象。选项、长度和数量来自生产合同，校验交给 RJSF 和服务端。
import type { FieldProps, RJSFSchema } from "@rjsf/utils";
import { Alert, Flex, Input, Select } from "antd";
import { useRef } from "react";
import { asSchema } from "./schema-ui.ts";

type Data = Record<string, unknown>;
const firstChoice = (schema: RJSFSchema | undefined) => asSchema(schema?.oneOf?.[0])?.const ?? schema?.enum?.[0];

export function ArtBriefField(props: FieldProps) {
  const { schema, formData, fieldPathId, disabled, readonly } = props;
  const data = (formData ?? {}) as Data;
  const memory = useRef<Data>({});
  const subject = data.subject !== undefined ? "subject" : data.category !== undefined ? "category" : "random";
  const strategy = data.strategy ?? asSchema(schema.properties?.strategy)?.default ?? "guided";
  const locked = Boolean(disabled || readonly);
  const publish = (value: Data) =>
    props.onChange(Object.keys(value).length ? value : undefined, fieldPathId.path, undefined, fieldPathId.$id);
  const chooseSubject = (next: string) => {
    for (const name of ["subject", "category"]) if (data[name] !== undefined) memory.current[name] = data[name];
    const values = { ...data };
    delete values.subject;
    delete values.category;
    if (next !== "random")
      values[next] =
        memory.current[next] ?? (next === "category" ? firstChoice(asSchema(schema.properties?.category)) : "");
    publish(values);
  };
  const fields = Object.fromEntries(
    Object.entries(schema.properties ?? {}).filter(([key]) => {
      if (key === "subject" || key === "category") return key === subject;
      if (key === "direction") return strategy === "guided" || props.errorSchema?.[key] !== undefined;
      if (key === "inspirations") return strategy === "collision" || props.errorSchema?.[key] !== undefined;
      return true;
    }),
  );
  const update = (key: string, value: unknown) => {
    const next = { ...data, [key]: value };
    if (value === undefined) delete next[key];
    if (key === "strategy") {
      for (const [name, active] of [
        ["direction", "guided"],
        ["inspirations", "collision"],
      ] as const) {
        if (data[name] !== undefined) memory.current[name] = data[name];
        if (value !== active) delete next[name];
        else if (memory.current[name] !== undefined) next[name] = memory.current[name];
      }
    }
    publish(next);
  };
  const conflict = data.subject !== undefined && data.category !== undefined;
  return (
    <Flex vertical gap={12}>
      <div>
        <label htmlFor={`${fieldPathId.$id}_subject_mode`}>主体来源</label>
        <Select
          id={`${fieldPathId.$id}_subject_mode`}
          aria-label="主体来源"
          value={subject}
          disabled={locked}
          style={{ width: "100%", marginTop: 6 }}
          onChange={chooseSubject}
          options={[
            { value: "random", label: "从全部类别抽取主体" },
            { value: "category", label: "限定主体类别" },
            { value: "subject", label: "指定主体" },
          ]}
        />
      </div>
      {conflict ? <Alert type="error" title="主体和类别同时存在，请重新选择主体来源。" /> : null}
      {Object.entries(fields).map(([key, node]) => {
        const field = asSchema(node);
        if (!field) throw Error("Invalid creative field");
        const id = fieldPathId.$id + "_" + key;
        const errors = props.errorSchema?.[key];
        const options =
          field.oneOf?.map((node) => {
            const f = asSchema(node);
            return { value: String(f?.const), label: f?.title };
          }) ?? field.enum?.map((x) => ({ value: String(x), label: String(x) }));
        const attrs = {
          id,
          disabled: locked,
          style: { width: "100%", marginTop: 6 },
          "aria-label": field.title,
          status: errors ? ("error" as const) : ("" as const),
        };
        const value = data[key] as string | undefined;
        return (
          <div key={key}>
            <label htmlFor={id}>{field.title}</label>
            {field.type === "array" ? (
              <Select
                {...attrs}
                mode="tags"
                {...(field.maxItems ? { maxCount: field.maxItems } : {})}
                tokenSeparators={[",", "，"]}
                placeholder={"输入英文后按回车，最多 " + field.maxItems + " 项"}
                value={(data[key] ?? []) as string[]}
                open={false}
                suffixIcon={null}
                onChange={(words: string[]) => update(key, words.length ? words : undefined)}
              />
            ) : options ? (
              <Select
                {...attrs}
                value={key === "strategy" ? String(strategy) : value}
                options={options}
                allowClear={key === "direction"}
                placeholder="按种子随机选择"
                onChange={(v) => update(key, v)}
              />
            ) : (
              <Input
                {...attrs}
                value={value ?? ""}
                placeholder={field.description ?? ""}
                onChange={(e) => update(key, e.target.value)}
              />
            )}
            {errors ? <Alert type="error" title={errors.__errors?.join("，") || "请检查输入的内容与数量"} /> : null}
          </div>
        );
      })}
    </Flex>
  );
}
