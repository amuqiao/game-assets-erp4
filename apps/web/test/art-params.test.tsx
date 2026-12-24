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
    card: {
      type: "object",
      title: "指定画面内容",
      "x-parameter-role": "ART_SUBJECTS",
      additionalProperties: false,
      properties: {
        subject: { type: "string", title: "主体", "x-parameter-role": "REQUIRED_SUBJECT" },
        action: { anyOf: [{ type: "string" }, { type: "null" }], title: "动作" },
      },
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
    pools: {
      type: "object",
      title: "限定随机范围",
      "x-parameter-role": "ART_POOLS",
      additionalProperties: false,
      properties: { subject: { type: "string", title: "主体范围" } },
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
}: {
  initial?: Record<string, unknown>;
  submit?: (value: Record<string, unknown>) => void;
  serverErrors?: { pointer: string; message: string }[];
}) {
  const [data, setData] = useState(() => withDeclaredDefaults(schema, initial));
  return (
    <ParamsForm
      schema={schema}
      formData={data}
      onChange={setData}
      onSubmit={submit}
      serverErrors={serverErrors}
      refWidgets={{ ITEM: nothing, GRADE: nothing, IMAGE_EVIDENCE: ref }}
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

test("content switches preserve three-state choices without inventing empty optional objects", async () => {
  const submit = vi.fn();
  render(<Form submit={submit} />);
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({ size: "large" }));
  await choose("画面内容来源", "指定部分内容");
  await choose("主体选取方式", "手动指定");
  fireEvent.change(screen.getByRole("textbox", { name: "主体内容" }), { target: { value: "panda" } });
  await choose("动作选取方式", "不使用");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() =>
    expect(submit).toHaveBeenLastCalledWith({ size: "large", card: { subject: "panda", action: null } }),
  );
  await choose("画面内容来源", "随机创作");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({ size: "large" }));
  await choose("画面内容来源", "指定部分内容");
  expect(screen.getByRole("textbox", { name: "主体内容" })).toHaveProperty("value", "panda");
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
  await choose("画面内容来源", "随机创作");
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

test("manual design clears creative overrides and pool restrictions while preserving the seed", async () => {
  const submit = vi.fn();
  render(<Form initial={{ card: { subject: "panda" }, pools: { subject: "animals" }, seed: 7 }} submit={submit} />);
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
  expect(screen.queryByRole("textbox", { name: "主体范围" })).toBeNull();
  await choose("画面内容来源", "指定部分内容");
  expect(screen.getByRole("textbox", { name: "主体内容" })).toHaveProperty("value", "panda");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() =>
    expect(submit).toHaveBeenLastCalledWith({
      size: "large",
      seed: 7,
      card: { subject: "panda" },
      pools: { subject: "animals" },
    }),
  );
});
