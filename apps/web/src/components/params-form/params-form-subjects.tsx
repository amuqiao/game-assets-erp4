// 指定内容保持三态，分别写入缺项、英文字符串和 null。
import type { FieldProps } from "@rjsf/utils";
import { Flex, Input, Select, Typography } from "antd";
import { useState } from "react";
import { asSchema } from "./schema-ui.ts";

export function ArtSubjectsField(props: FieldProps) {
  const { schema, formData, fieldPathId, disabled, readonly } = props;
  const data = (formData ?? {}) as Record<string, string | null>;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const locked = Boolean(disabled || readonly);
  const set = (name: string, value: string | null | undefined) => {
    const next = { ...data };
    if (value === undefined) delete next[name];
    else next[name] = value;
    props.onChange(Object.keys(next).length ? next : undefined, fieldPathId.path, undefined, fieldPathId.$id);
  };
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,210px),1fr))", gap: 16 }}>
      {Object.entries(schema.properties ?? {}).map(([name, raw]) => {
        const node = asSchema(raw);
        const title = node?.title ?? name;
        const value = data[name];
        const mode = value === undefined ? "random" : value === null ? "omit" : "given";
        const id = `${fieldPathId.$id}_${name}`;
        const errors = props.errorSchema?.[name]?.__errors as string[] | undefined;
        return (
          <Flex key={name} vertical gap={6}>
            <label htmlFor={`${id}_mode`}>{title}</label>
            <Select
              id={`${id}_mode`}
              aria-label={`${title}选取方式`}
              value={mode}
              disabled={locked}
              options={[
                { value: "random", label: "随机选择" },
                { value: "given", label: "手动指定" },
                ...(node?.["x-parameter-role"] === "REQUIRED_SUBJECT" ? [] : [{ value: "omit", label: "不使用" }]),
              ]}
              onChange={(next) => {
                if (typeof value === "string") setDrafts((old) => ({ ...old, [name]: value }));
                set(name, next === "random" ? undefined : next === "omit" ? null : (drafts[name] ?? ""));
              }}
            />
            {mode === "given" ? (
              <Input
                id={id}
                aria-label={`${title}内容`}
                aria-invalid={Boolean(errors?.length)}
                status={errors?.length ? "error" : ""}
                disabled={locked}
                value={value ?? ""}
                placeholder="填写英文关键词"
                onChange={(event) => set(name, event.target.value)}
              />
            ) : null}
            {errors?.map((error) => (
              <Typography.Text key={error} type="danger" role="alert">
                {error}
              </Typography.Text>
            ))}
          </Flex>
        );
      })}
    </div>
  );
}
