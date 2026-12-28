// The parameter form shows a game's enum words: `choice()` publishes `{ type: "string", oneOf: [{ const, title }] }`,
// which rjsf renders natively as one select with the titles (ADR-0011, ADR-0033).

import type { RJSFSchema } from "@rjsf/utils";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { ParamsForm, type RefWidget } from "../src/components/params-form/params-form.tsx";

const ELEMENTS: RJSFSchema[] = [
  { type: "string", const: "fire", title: "火" },
  { type: "string", const: "water", title: "水" },
  { type: "string", const: "earth", title: "土" },
  { type: "string", const: "air", title: "风" },
];
const noWidget: RefWidget = () => null;

async function choose(select: HTMLElement, label: string) {
  fireEvent.mouseDown(select);
  const dropdown = await waitFor(() => {
    const open = document.querySelector<HTMLElement>(".ant-select-dropdown:not(.ant-select-dropdown-hidden)");
    if (open === null) throw new Error("no open dropdown");
    return open;
  });
  fireEvent.click(within(dropdown).getByTitle(label));
}

test("a titled const union renders as a select showing the Chinese titles, and picks the key", async () => {
  const onChange = vi.fn();
  render(
    <ParamsForm
      schema={{
        type: "object",
        properties: { element: { type: "string", title: "元素", oneOf: ELEMENTS } },
        additionalProperties: false,
      }}
      formData={{ element: "water" }}
      onChange={onChange}
      onSubmit={() => {}}
      serverErrors={[]}
      refWidgets={{ ITEM: noWidget, GRADE: noWidget, IMAGE_EVIDENCE: noWidget }}
      enumTitles={{}}
      paramTitles={{}}
      disabled={false}
    >
      {null}
    </ParamsForm>,
  );
  const select = screen.getByRole("combobox", { name: "元素" });
  const field = select.closest(".ant-select") as HTMLElement;
  expect(within(field).getByText("水")).toBeDefined();
  expect(within(field).queryByText("water")).toBeNull();

  fireEvent.mouseDown(select);
  const dropdown = await waitFor(() => {
    const open = document.querySelector<HTMLElement>(".ant-select-dropdown:not(.ant-select-dropdown-hidden)");
    if (open === null) throw new Error("no open dropdown");
    return open;
  });
  for (const word of ["火", "土", "风"]) expect(within(dropdown).getByTitle(word)).toBeDefined();
  fireEvent.click(within(dropdown).getByTitle("风"));
  await waitFor(() => expect(onChange).toHaveBeenLastCalledWith({ element: "air" }, true));
});

function StatefulForm({
  schema,
  initial = {},
  submit,
}: {
  schema: RJSFSchema;
  initial?: Record<string, unknown>;
  submit: (data: Record<string, unknown>) => void;
}) {
  const [data, setData] = useState(initial);
  return (
    <ParamsForm
      schema={schema}
      formData={data}
      onChange={setData}
      onSubmit={submit}
      serverErrors={[]}
      refWidgets={{ ITEM: noWidget, GRADE: noWidget, IMAGE_EVIDENCE: noWidget }}
      enumTitles={{}}
      paramTitles={{}}
      disabled={false}
    >
      <button type="submit">提交</button>
    </ParamsForm>
  );
}

const PLAYER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    player: {
      title: "搜索模拟玩家",
      type: "object",
      "x-parameter-role": "TUNING",
      oneOf: [
        {
          title: "前瞻模拟",
          type: "object",
          properties: {
            strategy: { const: "lookahead" },
            temperature: { title: "随机程度", type: "number", default: 0.5 },
          },
          required: ["strategy"],
          additionalProperties: false,
        },
        {
          title: "随机走车（实验对照）",
          type: "object",
          properties: { strategy: { const: "uniform" } },
          required: ["strategy"],
          additionalProperties: false,
        },
      ],
    },
  },
} as RJSFSchema;

test("an untouched tuning object stays absent and choosing a strategy submits only its fields", async () => {
  const submit = vi.fn();
  render(<StatefulForm schema={PLAYER_SCHEMA} submit={submit} />);
  const panel = screen.getByText("调参").closest("details");
  expect(panel?.open).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({}));

  fireEvent.click(screen.getByText("调参"));
  const strategy = screen.getByRole("combobox", { name: "搜索模拟玩家" });
  await choose(strategy, "前瞻模拟");
  expect(screen.getByRole("spinbutton", { name: "随机程度" })).toBeDefined();
  expect(screen.queryByLabelText("strategy", { exact: false })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({ player: { strategy: "lookahead", temperature: 0.5 } }));

  await choose(strategy, "随机走车（实验对照）");
  expect(screen.queryByRole("spinbutton", { name: "随机程度" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({ player: { strategy: "uniform" } }));
});

test("switching object variants drops earlier nested fields while carrying shared values", async () => {
  const branch = (mode: string, title: string, field: string): RJSFSchema => ({
    title,
    type: "object",
    required: ["mode", "config"],
    additionalProperties: false,
    properties: {
      mode: { const: mode },
      config: {
        type: "object",
        additionalProperties: false,
        properties: { shared: { type: "number" }, [field]: { type: "number" } },
      },
    },
  });
  const submit = vi.fn();
  render(
    <StatefulForm
      schema={{
        type: "object",
        properties: {
          selection: {
            type: "object",
            title: "策略",
            oneOf: [branch("a", "甲", "before"), branch("b", "乙", "after")],
          },
        },
      }}
      initial={{ selection: { mode: "a", config: { shared: 3, before: 4 } } }}
      submit={submit}
    />,
  );
  await choose(screen.getByRole("combobox", { name: "策略" }), "乙");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({ selection: { mode: "b", config: { shared: 3 } } }));
});

const SPEC_SCHEMA: RJSFSchema = {
  title: "难度规格",
  oneOf: [
    { type: "string", const: "easy", title: "轻松" },
    { type: "string", const: "hard", title: "难" },
    {
      type: "object",
      title: "自定义规格",
      properties: { target: { type: "number", title: "目标胜率", minimum: 0, maximum: 1 } },
      required: ["target"],
      additionalProperties: false,
    },
  ],
};

test("batch rows each have one spec selector and a historic value can be corrected without touching its neighbor", async () => {
  const submit = vi.fn();
  render(
    <StatefulForm
      schema={{
        type: "object",
        properties: {
          entries: {
            type: "array",
            items: { type: "object", properties: { spec: SPEC_SCHEMA }, required: ["spec"] },
          },
        },
      }}
      initial={{ entries: [{ spec: "retired" }, { spec: "hard" }] }}
      submit={submit}
    />,
  );
  const [first, second] = screen.getAllByRole("combobox", { name: /难度规格/ });
  if (!first || !second) throw new Error("expected two spec selectors");
  expect(screen.getByText(/原参数中的选项已不可用/)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  expect(submit).not.toHaveBeenCalled();

  await choose(first, "自定义规格");
  fireEvent.change(screen.getByRole("spinbutton", { name: /目标胜率/ }), { target: { value: "0.6" } });
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() =>
    expect(submit).toHaveBeenLastCalledWith({ entries: [{ spec: { target: 0.6 } }, { spec: "hard" }] }),
  );

  await choose(first, "轻松");
  expect(screen.queryByRole("spinbutton", { name: /目标胜率/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({ entries: [{ spec: "easy" }, { spec: "hard" }] }));
});

const CREATIVE_SCHEMA: RJSFSchema = {
  type: "object",
  properties: {
    theme: {
      type: "string",
      title: "主题",
      minLength: 1,
      description: "填写这次旅行的地点或节日。",
      examples: ["", "  ", "晴日公路", "深海奇遇"],
    },
    artwork: {
      type: "string",
      title: "画作内容",
      minLength: 1,
      description: "留空时自由创作。",
      examples: ["小奶牛举起向日葵"],
    },
    quality: { type: "string", title: "质量", default: "medium", enum: ["medium", "high"] },
    note: { type: "string", title: "备注", description: "原有说明保持可见。" },
  },
  required: ["theme"],
  additionalProperties: false,
};

test("text examples are placeholders and suggestions, never initial values or submitted defaults", async () => {
  const submit = vi.fn();
  render(<StatefulForm schema={CREATIVE_SCHEMA} initial={{ quality: "medium" }} submit={submit} />);
  const theme = screen.getByLabelText("主题", { exact: true }) as HTMLInputElement;
  expect(theme.placeholder).toBe("例如：晴日公路");
  expect(theme.value).toBe("");
  const suggestions = document.getElementById(theme.getAttribute("list") ?? "");
  expect(suggestions?.querySelector('option[value="深海奇遇"]')).not.toBeNull();
  expect(screen.getByText("原有说明保持可见。")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(theme, { target: { value: "樱花季" } });
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith({ theme: "樱花季", quality: "medium" }));
});

test("example field help opens on hover, focus and click without editing or submitting", async () => {
  const submit = vi.fn();
  render(<StatefulForm schema={CREATIVE_SCHEMA} initial={{ theme: "原主题" }} submit={submit} />);
  const help = screen.getByRole("button", { name: "主题填写说明" });
  expect(help.getAttribute("type")).toBe("button");
  expect(help.tabIndex).toBe(0);
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.focus(help);
  await waitFor(() => expect(screen.getByRole("tooltip").textContent).toContain("填写这次旅行的地点或节日。"));
  fireEvent.blur(help);
  fireEvent.mouseOver(help);
  await waitFor(() => expect(screen.getByRole("tooltip")).toBeDefined());
  fireEvent.click(help);
  expect(submit).not.toHaveBeenCalled();
  expect((screen.getByLabelText("主题", { exact: true }) as HTMLInputElement).value).toBe("原主题");
});

test("prefilled text survives examples and clearing an optional field submits without its example", async () => {
  const submit = vi.fn();
  render(
    <StatefulForm
      schema={CREATIVE_SCHEMA}
      initial={{ theme: "旧主题", artwork: "旧画作", quality: "high" }}
      submit={submit}
    />,
  );
  const theme = screen.getByLabelText("主题", { exact: true }) as HTMLInputElement;
  expect(theme.value).toBe("旧主题");
  expect(theme.placeholder).toBe("例如：晴日公路");
  fireEvent.change(screen.getByLabelText("画作内容", { exact: true }), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith({ theme: "旧主题", quality: "high" }));
});

test("percentage controls share one accessible slider and number value without changing other fields", async () => {
  const submitted = vi.fn();
  const schema = {
    type: "object",
    required: ["speed"],
    properties: {
      speed: {
        type: "integer",
        title: "播放速度",
        minimum: 50,
        maximum: 150,
        multipleOf: 5,
        "x-parameter-role": "PERCENT",
      },
      title: { type: "string", title: "名称" },
    },
  } as RJSFSchema;
  render(<StatefulForm schema={schema} initial={{ speed: 100, title: "原名" }} submit={submitted} />);
  const number = screen.getByRole("spinbutton", { name: "播放速度" });
  const slider = screen.getByRole("slider", { name: "播放速度滑块" });
  expect(slider.getAttribute("aria-valuenow")).toBe("100");
  fireEvent.change(number, { target: { value: "125" } });
  await waitFor(() => expect(slider.getAttribute("aria-valuenow")).toBe("125"));
  fireEvent.keyDown(slider, { key: "ArrowRight", keyCode: 39 });
  await waitFor(() => expect((number as HTMLInputElement).value).toBe("130"));
  expect((screen.getByRole("textbox", { name: "名称" }) as HTMLInputElement).value).toBe("原名");
});

test("a declared base64 PNG field uploads through the file widget and submits only the bytes", async () => {
  const submitted = vi.fn();
  const schema = {
    type: "object",
    required: ["image"],
    properties: {
      image: {
        type: "string",
        title: "原图",
        contentEncoding: "base64",
        contentMediaType: "image/png",
        maxLength: 1000,
      },
    },
  } as RJSFSchema;
  render(<StatefulForm schema={schema} submit={submitted} />);
  const input = screen.getByLabelText("原图", { exact: true }) as HTMLInputElement;
  expect(input.type).toBe("file");
  expect(input.accept).toBe("image/png");
  fireEvent.change(input, {
    target: { files: [new File([new Uint8Array([1, 2, 3])], "sample.png", { type: "image/png" })] },
  });
  await waitFor(() => expect(screen.getByRole("img", { name: "Preview" })).toBeDefined());
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submitted).toHaveBeenCalledWith({ image: "AQID" }));
});

test("multiline parameters preserve line breaks in one control", async () => {
  const submit = vi.fn();
  const lines = { type: "string", title: "多行内容", "x-widget": "multiline" } as const;
  render(<StatefulForm schema={{ type: "object", properties: { lines } }} submit={submit} />);
  const field = screen.getByRole("textbox", { name: "多行内容" });
  expect(field.tagName).toBe("TEXTAREA");
  fireEvent.change(field, { target: { value: "abc\ndef" } });
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith({ lines: "abc\ndef" }));
});

test("an archive upload accepts zip files, keeps the bytes and does not preview them as PNG", async () => {
  const submit = vi.fn();
  const schema = {
    type: "object",
    properties: {
      archive: { type: "string", title: "画作 ZIP", contentEncoding: "base64", contentMediaType: "application/zip" },
    },
  } as RJSFSchema;
  render(<StatefulForm schema={schema} submit={submit} />);
  const input = screen.getByLabelText("画作 ZIP", { exact: true }) as HTMLInputElement;
  expect(input.accept).toContain(".zip");
  fireEvent.change(input, {
    target: { files: [new File([new Uint8Array([80, 75, 3, 4])], "art.zip", { type: "application/zip" })] },
  });
  await waitFor(() => expect(screen.getByText(/art\.zip/)).toBeDefined());
  expect(screen.queryByRole("img", { name: "Preview" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith({ archive: "UEsDBA==" }));
});
