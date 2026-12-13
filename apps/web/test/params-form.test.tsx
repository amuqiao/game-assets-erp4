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
