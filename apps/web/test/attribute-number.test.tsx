import type { components } from "@erp4/api-types";
import { fireEvent, render, screen } from "@testing-library/react";
import { App as AntApp } from "antd";
import { expect, test, vi } from "vitest";
import { ConditionBuilder } from "../src/components/forms/condition-builder.tsx";
import { AttributeValueView } from "../src/components/item/attribute-column.tsx";
import { attributeNumber, attributeRange } from "../src/lib/attribute-number.ts";
import { type ConditionField, describeCondition } from "../src/lib/conditions.ts";

type Attribute = components["schemas"]["AttributeDeclaration"];

const declare = (extra: Partial<Attribute>): Attribute => ({
  name: "win_rate",
  title: "胜率",
  type: "DECIMAL",
  item_type: null,
  constraints: { min: 0, max: 1 },
  enum_values: null,
  required: true,
  source: "MEASURED",
  unit: "%",
  description: null,
  key: true,
  ...extra,
});

const RATIO = declare({});
const WIDTH = declare({ name: "width", title: "宽", type: "INTEGER", unit: "格", constraints: { min: 3 } });
const fields: ConditionField[] = [{ name: "win_rate", label: "胜率", attribute: RATIO }];

test("a DECIMAL with unit % is a 0–1 ratio shown ×100; other units follow the number as they are", () => {
  expect(attributeNumber(RATIO, 0.512)).toBe("51.2 %");
  expect(attributeNumber(RATIO, 0.0455)).toBe("4.55 %");
  expect(attributeNumber(WIDTH, 1200)).toBe("1,200 格");
  expect(attributeNumber(declare({ unit: null }), 0.582)).toBe("0.582");
  expect(attributeRange(RATIO, 0, 1)).toBe("0–100 %");
  expect(attributeRange(WIDTH, 3, null)).toBe("≥ 3 格");
  render(<AttributeValueView attribute={RATIO} value={0.29} />);
  expect(screen.getByText("29 %")).toBeDefined();
});

test("ratio conditions read and are typed in percent but are stored as 0–1", () => {
  expect(describeCondition({ attribute: "win_rate", op: "RANGE", value: { min: 0.25, max: 0.45 } }, fields)).toBe(
    "胜率 25–45 %",
  );
  expect(describeCondition({ attribute: "win_rate", op: "EQ", value: 0.5 }, fields)).toBe("胜率 等于 50 %");
  const onChange = vi.fn();
  render(
    <AntApp>
      <ConditionBuilder
        fields={fields}
        flat
        initial={[[{ attribute: "win_rate", op: "RANGE", value: { min: 0.25 } }]]}
        onChange={onChange}
      />
    </AntApp>,
  );
  expect((screen.getByRole("spinbutton", { name: "下限" }) as HTMLInputElement).value).toBe("25");
  fireEvent.change(screen.getByRole("spinbutton", { name: "上限" }), { target: { value: "45" } });
  expect(onChange).toHaveBeenLastCalledWith({
    ok: true,
    groups: [[{ attribute: "win_rate", op: "RANGE", value: { min: 0.25, max: 0.45 } }]],
  });
});

test("long ratios keep their precise reading and filter while the summary is compact", () => {
  render(<AttributeValueView attribute={RATIO} value={257 / 512} />);
  expect(screen.getByText("50.2 %").getAttribute("title")).toBe("50.1953125 %");
  expect(describeCondition({ attribute: "win_rate", op: "EQ", value: 257 / 512 }, fields)).toContain("50.1953 %");
});

test("unknown readings and empty lists remain distinct from zero and missing required data", () => {
  const { rerender } = render(<AttributeValueView attribute={RATIO} value={undefined} />);
  expect(screen.getByText("缺少记录")).toBeDefined();
  rerender(<AttributeValueView attribute={{ ...RATIO, required: false }} value={undefined} />);
  expect(screen.getByText("—").getAttribute("title")).toBe("缺少记录");
  rerender(<AttributeValueView attribute={{ ...RATIO, type: "LIST", item_type: "ENUM" }} value={[]} />);
  expect(screen.getByText("无")).toBeDefined();
  rerender(<AttributeValueView attribute={RATIO} value={0} />);
  expect(screen.getByText("0 %")).toBeDefined();
});
