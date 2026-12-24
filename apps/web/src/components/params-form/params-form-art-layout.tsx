// 画作字段继续由 RJSF 渲染，分组和来源切换只调整已声明的参数。
import { Templates } from "@rjsf/antd";
import { deepEquals, type ObjectFieldTemplateProps } from "@rjsf/utils";
import { Alert, Divider, Flex, Select, Typography } from "antd";
import { useRef, useState } from "react";
import { asSchema } from "./schema-ui.ts";

type Data = Record<string, unknown>;
const role = (value: unknown) => asSchema(value)?.["x-parameter-role"];
const present = (value: unknown) =>
  value !== undefined && (typeof value !== "object" || value === null || Object.keys(value).length > 0);
const BASIC = new Set(["size", "n", "quality", "candidates", "count"]);
const REQUIREMENTS = new Set(["colors", "preference", "recommend", "pick_craft", "subject_scale", "sparkle"]);

export function isArtForm(props: ObjectFieldTemplateProps): boolean {
  return (
    props.fieldPathId.path.length === 0 &&
    Object.values(props.schema.properties ?? {}).some((node) =>
      ["ART_BRIEF", "CREATIVE_BRIEF"].includes(String(role(node))),
    )
  );
}

export function ArtObjectTemplate(props: ObjectFieldTemplateProps) {
  const { schema, properties, formData = {}, errorSchema, registry } = props;
  const nodes = schema.properties ?? {};
  const byRole = (kind: string) => Object.keys(nodes).find((key) => role(nodes[key]) === kind);
  const brief = byRole("ART_BRIEF") ?? (byRole("CREATIVE_BRIEF") as string);
  const concept = byRole("ART_CONCEPT");
  const contentTitle = byRole("CREATIVE_BRIEF") ? "创意要求" : "画面内容";
  const design = byRole("ART_DESIGN");
  const theme = byRole("SCENE_THEME");
  const evidence = byRole("SCENE_EVIDENCE");
  const data = formData as Data;
  const memory = useRef<Data>({});
  const [mode, setMode] = useState(() =>
    design && present(data[design]) ? "design" : concept && data[concept] !== undefined ? "concept" : "generate",
  );
  const [advanced, setAdvanced] = useState(false);
  const locked = Boolean(props.disabled || props.readonly);
  const update = (changes: Data, remove: (string | undefined)[]) => {
    const next = { ...data };
    for (const key of remove)
      if (key) {
        if (present(data[key])) memory.current[key] = data[key];
        delete next[key];
      }
    registry.formContext.updateParams({ ...next, ...changes });
  };
  const chooseContent = (next: string) => {
    setMode(next);
    const key = next === "design" ? design : next === "concept" ? concept : brief;
    const empty =
      next === "concept"
        ? ""
        : next === "design" && design
          ? Object.fromEntries((asSchema(nodes[design])?.required ?? []).map((name) => [name, ""]))
          : undefined;
    // 显式切换来源，恢复草稿时只恢复当前来源的参数。
    const value = key ? (data[key] ?? memory.current[key] ?? empty) : undefined;
    update(key && value !== undefined ? { [key]: value } : {}, [brief, concept, design]);
  };
  const source =
    theme && evidence && present(data[theme]) && present(data[evidence])
      ? "conflict"
      : evidence && data[evidence] !== undefined
        ? "evidence"
        : theme && data[theme] !== undefined
          ? "program"
          : "ai";
  const chooseScene = (next: string) => {
    const key = next === "program" ? theme : next === "evidence" ? evidence : undefined;
    const themeSchema = theme ? asSchema(nodes[theme]) : undefined;
    const first = asSchema(themeSchema?.oneOf?.[0])?.const ?? themeSchema?.enum?.[0];
    // 复用尚未选原图时保留无效字符串，让合同校验阻止提交，防止被当成 AI 购图。
    update(key ? { [key]: data[key] ?? memory.current[key] ?? (next === "program" ? (first ?? "") : "") } : {}, [
      theme,
      evidence,
    ]);
  };
  const special = new Set(
    [brief, concept, design, theme, evidence].filter((name): name is string => name !== undefined),
  );
  const advancedFields = properties.filter(
    ({ name }) => !special.has(name) && !BASIC.has(name) && !REQUIREMENTS.has(name),
  );
  const advancedFilled = advancedFields.some(
    ({ name }) => present(data[name]) && !deepEquals(data[name], asSchema(nodes[name])?.default),
  );
  const errored = (name: string) => Object.hasOwn(errorSchema ?? {}, name);
  const { ObjectFieldTemplate } = Templates;
  if (!ObjectFieldTemplate) throw new Error("RJSF antd object template is unavailable");
  const renderFields = (selected: ObjectFieldTemplateProps["properties"]) => (
    <ObjectFieldTemplate {...props} title="" description="" optionalDataControl={undefined} properties={selected} />
  );
  const fields = (keys: Set<string>, title: string) => {
    const selected = properties.filter(({ name }) => keys.has(name));
    return selected.length > 0 ? (
      <section aria-label={title}>
        <Typography.Title level={5} style={{ marginTop: 0 }}>
          {title}
        </Typography.Title>
        {renderFields(selected)}
      </section>
    ) : null;
  };
  const activeKey = mode === "design" ? design : mode === "concept" ? concept : brief;
  const activeContent = properties.filter(
    ({ name }) =>
      [brief, concept, design].includes(name) && (name === activeKey || present(data[name]) || errored(name)),
  );
  return (
    <Flex vertical gap={16}>
      {fields(BASIC, "基本设置")}
      <section aria-label={contentTitle}>
        <Typography.Title level={5} style={{ marginTop: 0 }}>
          {contentTitle}
        </Typography.Title>
        {design || concept ? (
          <Select
            aria-label="画面内容来源"
            disabled={locked}
            value={mode}
            onChange={chooseContent}
            style={{ width: "100%", marginBottom: 16 }}
            options={[
              { value: "generate", label: "生成新创意" },
              ...(concept ? [{ value: "concept", label: "复用已有创意卡" }] : []),
              ...(design ? [{ value: "design", label: "使用已有美术设计" }] : []),
            ]}
          />
        ) : null}
        <Typography.Paragraph type="secondary">
          {mode === "design"
            ? "直接按这份美术设计生成图片，不调用文字模型。请按当前画幅填写。"
            : mode === "concept"
              ? "选择素材库中的创意卡，复用其主体与构思，再按当前画幅生成美术设计。创意卡可以反复使用。"
              : !byRole("CREATIVE_BRIEF")
                ? "本次自动策划并设计画面。要跨画幅复用，请先在「创意卡」中单独生产。"
                : "按简报生成可重复使用的创意卡。创意卡不绑定画幅，可以用于不同尺寸的画作。"}
        </Typography.Paragraph>
        {renderFields(activeContent)}
      </section>
      {theme && evidence ? (
        <section aria-label="背景来源">
          <Typography.Title level={5} style={{ marginTop: 0 }}>
            背景来源
          </Typography.Title>
          <Select
            labelRender={({ value, label }) => (value === "conflict" ? "来源冲突" : label)}
            aria-label="背景来源"
            disabled={locked}
            value={source}
            style={{ width: "100%", marginBottom: 16 }}
            onChange={chooseScene}
            options={[
              { value: "ai", label: "AI 生成背景" },
              { value: "program", label: "程序绘制背景" },
              { value: "evidence", label: "复用背景原图" },
            ]}
          />
          {source === "conflict" ? (
            <Alert type="error" title="参数同时包含程序背景和背景原图，请明确选择一个来源。" />
          ) : null}
          {source === "ai" ? (
            <Typography.Paragraph type="secondary">将按美术设计生成一张背景图。</Typography.Paragraph>
          ) : null}
          {renderFields(
            properties.filter(({ name }) =>
              name === theme
                ? source === "program" || source === "conflict" || errored(name)
                : name === evidence && (source === "evidence" || source === "conflict" || errored(name)),
            ),
          )}
        </section>
      ) : null}
      {fields(REQUIREMENTS, "画面要求")}
      {advancedFields.length ? (
        <>
          <Divider style={{ margin: 0 }} />
          <details
            open={advanced || advancedFilled || advancedFields.some(({ name }) => errored(name))}
            onToggle={(event) => setAdvanced(event.currentTarget.open)}
          >
            <summary style={{ cursor: "pointer", fontWeight: 600, marginBottom: 12 }}>高级设置</summary>
            {renderFields(advancedFields)}
          </details>
        </>
      ) : null}
    </Flex>
  );
}
