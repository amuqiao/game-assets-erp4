import type { RJSFSchema } from "@rjsf/utils";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { ParamsForm, type RefWidget, withDeclaredDefaults } from "../src/components/params-form/params-form.tsx";

const schema = {
  type: "object",
  additionalProperties: false,
  properties: {
    size: { type: "string", title: "画作尺寸", default: "large" },
    brief: {
      type: "object",
      title: "创意简报",
      "x-parameter-role": "ART_BRIEF",
      additionalProperties: false,
      properties: {
        subject: { type: "string", title: "主体", minLength: 1 },
        category: {
          type: "string",
          title: "主体类别",
          oneOf: [
            { const: "animal", title: "动物" },
            { const: "food", title: "食物" },
          ],
        },
        strategy: {
          type: "string",
          title: "创作策略",
          oneOf: [
            { const: "free", title: "自由创作" },
            { const: "guided", title: "方向引导" },
            { const: "collision", title: "灵感碰撞" },
          ],
        },
        direction: {
          type: "string",
          title: "创作方向",
          oneOf: [
            { const: "natural", title: "自然" },
            { const: "anthropomorphic", title: "拟人化" },
          ],
        },
        inspirations: { type: "array", title: "辅助灵感", maxItems: 2, items: { type: "string" } },
        required: { type: "array", title: "必须保留", maxItems: 3, items: { type: "string" } },
        excluded: { type: "array", title: "禁止出现", maxItems: 3, items: { type: "string" } },
      },
    },
    creative_card: {
      type: "string",
      title: "已有创意卡",
      minLength: 1,
      "x-parameter-role": "ART_CONCEPT",
      "x-ref": { kind: "ITEM", product: "creative_card" },
    },
    design: {
      type: "object",
      title: "美术设计",
      "x-parameter-role": "ART_DESIGN",
      additionalProperties: false,
      properties: {
        subject: { type: "string", title: "主体描述", minLength: 1 },
        background: { type: "string", title: "场景描述", minLength: 1 },
      },
      required: ["subject", "background"],
    },
    backdrop_theme: {
      type: "string",
      title: "场景主题",
      "x-parameter-role": "SCENE_THEME",
      oneOf: [
        { const: "garden", title: "花园" },
        { const: "clouds", title: "云海" },
      ],
    },
    backdrop_evidence: {
      type: "string",
      minLength: 1,
      title: "背景原图",
      "x-parameter-role": "SCENE_EVIDENCE",
      "x-ref": { kind: "IMAGE_EVIDENCE" },
    },
    seed: { type: "integer", title: "随机种子" },
    colors: { type: "integer", title: "颜色上限" },
  },
} as RJSFSchema;
const ref: RefWidget = ({ value, onChange, label, id }) => (
  <input aria-label={label} id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value || undefined)} />
);
const nothing: RefWidget = () => null;
function Form({
  initial = {},
  submit = () => {},
  serverErrors = [],
  spec = schema,
}: {
  spec?: RJSFSchema;
  initial?: Record<string, unknown>;
  submit?: (value: Record<string, unknown>) => void;
  serverErrors?: { pointer: string; message: string }[];
}) {
  const [data, setData] = useState(() => withDeclaredDefaults(spec, initial));
  return (
    <ParamsForm
      schema={spec}
      formData={data}
      onChange={setData}
      onSubmit={submit}
      serverErrors={serverErrors}
      refWidgets={{ ITEM: ref, GRADE: nothing, IMAGE_EVIDENCE: ref }}
      enumTitles={{}}
      paramTitles={{}}
      disabled={false}
    >
      <button type="submit">提交</button>
    </ParamsForm>
  );
}
async function choose(name: string, label: string) {
  fireEvent.mouseDown(screen.getByRole("combobox", { name }));
  const option = await waitFor(() => {
    const e = [...document.querySelectorAll<HTMLElement>(".ant-select-dropdown:not(.ant-select-dropdown-hidden)")]
      .filter((node) => node.style.pointerEvents !== "none")
      .map((node) => within(node).queryByTitle(label))
      .find(Boolean);
    if (!e) throw Error("no dropdown option");
    return e;
  });
  fireEvent.click(option);
}

test("subject choices preserve drafts while submitting only the active creative source", async () => {
  const submit = vi.fn();
  render(<Form submit={submit} />);
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({ size: "large" }));
  await choose("主体来源", "指定主体");
  fireEvent.change(screen.getByRole("textbox", { name: "主体" }), { target: { value: "panda" } });
  await choose("画面内容来源", "复用已有创意卡");
  fireEvent.change(screen.getByRole("textbox", { name: "已有创意卡" }), { target: { value: "card-1" } });
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({ size: "large", creative_card: "card-1" }));
  await choose("画面内容来源", "生成新创意");
  expect(screen.getByRole("textbox", { name: "主体" })).toHaveProperty("value", "panda");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({ size: "large", brief: { subject: "panda" } }));
});

test("strategy changes remove inactive requirements and restore their drafts on return", async () => {
  const submit = vi.fn();
  render(
    <Form
      initial={{ brief: { strategy: "guided", direction: "anthropomorphic", subject: "sandwich" } }}
      submit={submit}
    />,
  );
  await choose("创作策略", "自由创作");
  expect(screen.queryByRole("combobox", { name: "创作方向" })).toBeNull();
  expect(screen.queryByText("辅助灵感")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() =>
    expect(submit).toHaveBeenLastCalledWith({ size: "large", brief: { strategy: "free", subject: "sandwich" } }),
  );
  await choose("创作策略", "方向引导");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() =>
    expect(submit).toHaveBeenLastCalledWith({
      size: "large",
      brief: { strategy: "guided", direction: "anthropomorphic", subject: "sandwich" },
    }),
  );
  await choose("主体来源", "限定主体类别");
  expect(screen.queryByRole("textbox", { name: "主体" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() =>
    expect(submit).toHaveBeenLastCalledWith({
      size: "large",
      brief: { strategy: "guided", direction: "anthropomorphic", category: "animal" },
    }),
  );
});

test("an unselected or cleared creative card cannot submit as new paid creation", async () => {
  const submit = vi.fn();
  render(<Form submit={submit} />);
  await choose("画面内容来源", "复用已有创意卡");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("textbox", { name: "已有创意卡" }), { target: { value: "chosen" } });
  fireEvent.change(screen.getByRole("textbox", { name: "已有创意卡" }), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  expect(submit).not.toHaveBeenCalled();
});

test("selecting an original backdrop requires an evidence rather than falling through to an AI purchase", async () => {
  const submit = vi.fn();
  render(<Form submit={submit} />);
  await choose("背景来源", "复用背景原图");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("textbox", { name: "背景原图" }), { target: { value: "evidence-1" } });
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({ size: "large", backdrop_evidence: "evidence-1" }));
  await choose("背景来源", "程序绘制背景");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({ size: "large", backdrop_theme: "garden" }));
  await choose("背景来源", "复用背景原图");
  expect(screen.getByRole("textbox", { name: "背景原图" })).toHaveProperty("value", "evidence-1");
  await choose("背景来源", "AI 生成背景");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({ size: "large" }));
});

test("designs and advanced values remain visible on prefilled productions", async () => {
  const initial = { design: { subject: "a panda", background: "garden" }, seed: 7 };
  const submit = vi.fn();
  render(<Form initial={initial} submit={submit} />);
  expect(screen.getByRole("textbox", { name: /主体描述/ })).toHaveProperty("value", "a panda");
  expect(screen.getByRole("spinbutton", { name: "随机种子" }).closest("details")?.open).toBe(true);
  await choose("画面内容来源", "生成新创意");
  await choose("画面内容来源", "使用已有美术设计");
  expect(screen.getByRole("textbox", { name: /主体描述/ })).toHaveProperty("value", "a panda");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({ ...initial, size: "large" }));
});

test("an empty manual design cannot submit as random production", async () => {
  const submit = vi.fn();
  render(<Form submit={submit} />);
  await choose("画面内容来源", "使用已有美术设计");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("textbox", { name: /主体描述/ }), { target: { value: "a panda" } });
  fireEvent.change(screen.getByRole("textbox", { name: /场景描述/ }), { target: { value: "garden" } });
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() =>
    expect(submit).toHaveBeenLastCalledWith({ size: "large", design: { subject: "a panda", background: "garden" } }),
  );
});

test("clearing a selected scene does not silently select a paid background", async () => {
  const submit = vi.fn();
  render(<Form initial={{ backdrop_evidence: "saved" }} submit={submit} />);
  fireEvent.change(screen.getByRole("textbox", { name: "背景原图" }), { target: { value: "" } });
  expect(screen.getByRole("textbox", { name: "背景原图" })).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  expect(submit).not.toHaveBeenCalled();
});

test("manual design clears creative brief while preserving the seed and saved brief", async () => {
  const submit = vi.fn();
  render(<Form initial={{ brief: { subject: "panda" }, seed: 7 }} submit={submit} />);
  await choose("画面内容来源", "使用已有美术设计");
  fireEvent.change(screen.getByRole("textbox", { name: /主体描述/ }), { target: { value: "a panda" } });
  fireEvent.change(screen.getByRole("textbox", { name: /场景描述/ }), { target: { value: "garden" } });
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() =>
    expect(submit).toHaveBeenLastCalledWith({
      size: "large",
      seed: 7,
      design: { subject: "a panda", background: "garden" },
    }),
  );
  await choose("画面内容来源", "生成新创意");
  expect(screen.getByRole("textbox", { name: "主体" })).toHaveProperty("value", "panda");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({ size: "large", seed: 7, brief: { subject: "panda" } }));
});

test("standalone creative card production describes reuse without promising image generation", () => {
  const brief = { ...(schema.properties?.brief as RJSFSchema), "x-parameter-role": "CREATIVE_BRIEF" };
  render(<Form spec={{ type: "object", properties: { brief } }} />);
  expect(screen.getByRole("region", { name: "创意要求" })).toBeDefined();
  expect(screen.getByText("按简报生成可重复使用的创意卡。创意卡不绑定画幅，可以用于不同尺寸的画作。")).toBeDefined();
  expect(screen.queryByRole("combobox", { name: "画面内容来源" })).toBeNull();
});

test("switching to collision keeps a manually entered subject", async () => {
  const submit = vi.fn();
  render(<Form submit={submit} />);
  await choose("主体来源", "指定主体");
  fireEvent.change(screen.getByRole("textbox", { name: "主体" }), { target: { value: "sandwich" } });
  await choose("创作策略", "灵感碰撞");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() =>
    expect(submit).toHaveBeenLastCalledWith({ size: "large", brief: { strategy: "collision", subject: "sandwich" } }),
  );
});
