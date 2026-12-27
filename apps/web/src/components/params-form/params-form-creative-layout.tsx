// 创意卡策划的字段继续由 RJSF 渲染，这里只分组。
import { Templates } from "@rjsf/antd";
import { deepEquals, type ObjectFieldTemplateProps } from "@rjsf/utils";
import { Divider, Flex, Typography } from "antd";
import { useState } from "react";
import { asSchema } from "./schema-ui.ts";

const isBrief = (value: unknown) => asSchema(value)?.["x-parameter-role"] === "CREATIVE_BRIEF";
const BASIC = new Set(["n"]);

export function isCreativeForm(props: ObjectFieldTemplateProps): boolean {
  return props.fieldPathId.path.length === 0 && Object.values(props.schema.properties ?? {}).some(isBrief);
}

export function CreativeObjectTemplate(props: ObjectFieldTemplateProps) {
  const { schema, properties, formData = {}, errorSchema } = props;
  const nodes = schema.properties ?? {};
  const data = formData as Record<string, unknown>;
  const [advanced, setAdvanced] = useState(false);
  const { ObjectFieldTemplate } = Templates;
  if (!ObjectFieldTemplate) throw new Error("RJSF antd object template is unavailable");
  const renderFields = (selected: ObjectFieldTemplateProps["properties"]) => (
    <ObjectFieldTemplate {...props} title="" description="" optionalDataControl={undefined} properties={selected} />
  );
  const basic = properties.filter(({ name }) => BASIC.has(name));
  const brief = properties.filter(({ name }) => isBrief(nodes[name]));
  const rest = properties.filter(({ name }) => !BASIC.has(name) && !isBrief(nodes[name]));
  const open = rest.some(
    ({ name }) =>
      (data[name] !== undefined && !deepEquals(data[name], asSchema(nodes[name])?.default)) ||
      Object.hasOwn(errorSchema ?? {}, name),
  );
  return (
    <Flex vertical gap={16}>
      {basic.length > 0 ? (
        <section aria-label="基本设置">
          <Typography.Title level={5} style={{ marginTop: 0 }}>
            基本设置
          </Typography.Title>
          {renderFields(basic)}
        </section>
      ) : null}
      <section aria-label="创意要求">
        <Typography.Title level={5} style={{ marginTop: 0 }}>
          创意要求
        </Typography.Title>
        <Typography.Paragraph type="secondary">
          按要求策划可重复使用的创意卡。创意卡不绑定画幅，可作为外部作画的题目。
        </Typography.Paragraph>
        {renderFields(brief)}
      </section>
      {rest.length > 0 ? (
        <>
          <Divider style={{ margin: 0 }} />
          <details open={advanced || open} onToggle={(event) => setAdvanced(event.currentTarget.open)}>
            <summary style={{ cursor: "pointer", fontWeight: 600, marginBottom: 12 }}>高级设置</summary>
            {renderFields(rest)}
          </details>
        </>
      ) : null}
    </Flex>
  );
}
