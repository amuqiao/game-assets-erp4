// The parameter form shows a game's enum words: `choice()` publishes `{ type: "string", oneOf: [{ const, title }] }`,
// which rjsf renders natively as one select with the titles (ADR-0011, ADR-0033).

import type { RJSFSchema } from "@rjsf/utils";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { ParamsForm, type RefWidget } from "../src/components/params-form/params-form.tsx";

const ELEMENTS: RJSFSchema[] = [
  { type: "string", const: "fire", title: "火" },
  { type: "string", const: "water", title: "水" },
  { type: "string", const: "earth", title: "土" },
  { type: "string", const: "air", title: "风" },
];
const noWidget: RefWidget = () => null;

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
      refWidgets={{ ITEM: noWidget, GRADE: noWidget, EVIDENCE: noWidget }}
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
