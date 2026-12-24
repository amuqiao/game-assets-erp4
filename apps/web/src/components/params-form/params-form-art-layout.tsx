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
    Object.values(props.schema.properties ?? {}).some((node) => role(node) === "ART_SUBJECTS")
  );
}

export function ArtObjectTemplate(props: ObjectFieldTemplateProps) {
  const { schema, properties, formData = {}, errorSchema, registry } = props;
  const nodes = schema.properties ?? {};
  const byRole = (kind: string) => Object.keys(nodes).find((key) => role(nodes[key]) === kind);
  const card = byRole("ART_SUBJECTS") as string;
  const design = byRole("ART_DESIGN");
  const pools = byRole("ART_POOLS");
  const theme = byRole("SCENE_THEME");
  const evidence = byRole("SCENE_EVIDENCE");
  const data = formData as Data;
  const memory = useRef<Data>({});
  const [mode, setMode] = useState(() =>
    design && present(data[design]) ? "design" : present(data[card]) ? "given" : "random",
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
    const key = next === "design" ? design : next === "given" ? card : undefined;
    // 切换是显式操作；保留本次编辑过的内容，切回可恢复。空对象不会自动成为请求参数。
    const emptyDesign = design
      ? Object.fromEntries((asSchema(nodes[design])?.required ?? []).map((name) => [name, ""]))
      : undefined;
    const value = key ? (data[key] ?? memory.current[key] ?? (next === "design" ? emptyDesign : undefined)) : undefined;
    const changes: Data = key && value !== undefined ? { [key]: value } : {};
    if (next !== "design" && pools && data[pools] === undefined && memory.current[pools] !== undefined)
      changes[pools] = memory.current[pools];
    update(changes, [card, design, ...(next === "design" ? [pools] : [])]);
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
  const special = new Set([card, design, theme, evidence].filter((name): name is string => name !== undefined));
  const advancedFields = properties.filter(
    ({ name }) =>
      !special.has(name) &&
      !BASIC.has(name) &&
      !REQUIREMENTS.has(name) &&
      (name !== pools || mode !== "design" || present(data[name]) || Object.hasOwn(errorSchema ?? {}, name)),
  );
  const advancedFilled = advancedFields.some(
    ({ name }) => present(data[name]) && !deepEquals(data[name], asSchema(nodes[name])?.default),
  );
  const errored = (name: string) => Object.hasOwn(errorSchema ?? {}, name);
  const { ObjectFieldTemplate } = Templates;
  if (!ObjectFieldTemplate) throw new Error("RJSF antd object template is unavailable");
  const fields = (names: string[], title: string) =>
    names.length > 0 ? (
      <section aria-label={title}>
        <Typography.Title level={5} style={{ marginTop: 0 }}>
          {title}
        </Typography.Title>
        <ObjectFieldTemplate
          {...props}
          title=""
          description=""
          optionalDataControl={undefined}
          properties={properties.filter(({ name }) => names.includes(name))}
        />
      </section>
    ) : null;
  const activeContent = properties.filter(({ name }) =>
    name === card
      ? mode === "given" || present(data[card]) || errored(card)
      : name === design && (mode === "design" || present(data[name]) || errored(name)),
  );
  return (
    <Flex vertical gap={16}>
      {fields(
        properties.filter(({ name }) => BASIC.has(name)).map(({ name }) => name),
        "基本设置",
      )}
      <section aria-label="画面内容">
        <Typography.Title level={5} style={{ marginTop: 0 }}>
          画面内容
        </Typography.Title>
        <Select
          aria-label="画面内容来源"
          disabled={locked}
          value={mode}
          onChange={chooseContent}
          style={{ width: "100%", marginBottom: 16 }}
          options={[
            { value: "random", label: "随机创作" },
            { value: "given", label: "指定部分内容" },
            ...(design ? [{ value: "design", label: "使用已有美术设计" }] : []),
          ]}
        />
        {mode === "random" ? (
          <Typography.Paragraph type="secondary">
            相同种子与创意设置使用同一张创意卡。模型按画幅取舍随机词，可在高级设置限定随机范围。
          </Typography.Paragraph>
        ) : (
          <Typography.Paragraph type="secondary">
            {mode === "design"
              ? "直接使用这份美术设计生成图片，不调用文字模型。请按当前画幅填写。"
              : "指定内容会保留，其他随机词由模型按画幅取舍。"}
          </Typography.Paragraph>
        )}
        <ObjectFieldTemplate
          {...props}
          title=""
          description=""
          optionalDataControl={undefined}
          properties={activeContent}
        />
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
          <ObjectFieldTemplate
            {...props}
            title=""
            description=""
            optionalDataControl={undefined}
            properties={properties.filter(({ name }) =>
              name === theme
                ? source === "program" || source === "conflict" || errored(name)
                : name === evidence && (source === "evidence" || source === "conflict" || errored(name)),
            )}
          />
        </section>
      ) : null}
      {fields(
        properties.filter(({ name }) => REQUIREMENTS.has(name)).map(({ name }) => name),
        "画面要求",
      )}
      {advancedFields.length ? (
        <>
          <Divider style={{ margin: 0 }} />
          <details
            open={advanced || advancedFilled || advancedFields.some(({ name }) => errored(name))}
            onToggle={(event) => setAdvanced(event.currentTarget.open)}
          >
            <summary style={{ cursor: "pointer", fontWeight: 600, marginBottom: 12 }}>高级设置</summary>
            <ObjectFieldTemplate
              {...props}
              title=""
              description=""
              optionalDataControl={undefined}
              properties={advancedFields}
            />
          </details>
        </>
      ) : null}
    </Flex>
  );
}
