import type { RJSFSchema } from "@rjsf/utils";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { ParamsForm, type RefWidget, withDeclaredDefaults } from "../src/components/params-form/params-form.tsx";

const schema = {
  type: "object",
  additionalProperties: false,
  properties: {
    brief: {
      type: "object",
      title: "创意要求",
      "x-parameter-role": "CREATIVE_BRIEF",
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
    seed: { type: "integer", title: "随机种子" },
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

test("the seed stays folded until it is filled, and the brief is optional", async () => {
  const submit = vi.fn();
  render(<Form submit={submit} />);
  expect(screen.getByRole("region", { name: "创意要求" })).toBeDefined();
  expect(screen.getByText(/可作为外部作画的题目/)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({}));
});

test("a prefilled seed opens the advanced settings and is submitted with the brief", async () => {
  const initial = { brief: { subject: "panda" }, seed: 7 };
  const submit = vi.fn();
  render(<Form initial={initial} submit={submit} />);
  expect(screen.getByRole("spinbutton", { name: "随机种子" }).closest("details")?.open).toBe(true);
  expect(screen.getByRole("textbox", { name: "主体" })).toHaveProperty("value", "panda");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith(initial));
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
  await waitFor(() => expect(submit).toHaveBeenLastCalledWith({ brief: { strategy: "free", subject: "sandwich" } }));
  await choose("创作策略", "方向引导");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() =>
    expect(submit).toHaveBeenLastCalledWith({
      brief: { strategy: "guided", direction: "anthropomorphic", subject: "sandwich" },
    }),
  );
  await choose("主体来源", "限定主体类别");
  expect(screen.queryByRole("textbox", { name: "主体" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() =>
    expect(submit).toHaveBeenLastCalledWith({
      brief: { strategy: "guided", direction: "anthropomorphic", category: "animal" },
    }),
  );
});

test("switching to collision keeps a manually entered subject", async () => {
  const submit = vi.fn();
  render(<Form submit={submit} />);
  await choose("主体来源", "指定主体");
  fireEvent.change(screen.getByRole("textbox", { name: "主体" }), { target: { value: "sandwich" } });
  await choose("创作策略", "灵感碰撞");
  fireEvent.click(screen.getByRole("button", { name: "提交" }));
  await waitFor(() =>
    expect(submit).toHaveBeenLastCalledWith({ brief: { strategy: "collision", subject: "sandwich" } }),
  );
});
