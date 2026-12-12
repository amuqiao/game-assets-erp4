import { fireEvent, render, screen, within } from "@testing-library/react";
import { App as AntApp } from "antd";
import { expect, test, vi } from "vitest";
import { ConditionBuilder } from "../src/components/forms/condition-builder.tsx";
import { lineageSteps } from "../src/components/item/lineage-steps.tsx";
import {
  type Condition,
  conditionFields,
  describeCondition,
  fromRuleGroup,
  OPS_BY_TYPE,
  toRuleGroup,
} from "../src/lib/conditions.ts";
import { CARD, CARD_LAB_PRODUCTS, COMBO, COMBO_LINEAGE, DECK, itemId } from "./item-fixtures.ts";

const products = CARD_LAB_PRODUCTS.items;

test("fields are the product's attributes and, through single source roles, its sources' (up to 4 levels)", () => {
  const deck = conditionFields(DECK, products).map((f) => [f.name, f.label]);
  expect(deck).toEqual([
    ["title", "名称"],
    ["elements", "元素"],
    ["core.title", "核心组合 · 名称"],
    ["core.synergy", "核心组合 · 协同"],
    ["core.lead.title", "核心组合 · 主卡 · 名称"],
    ["core.lead.element", "核心组合 · 主卡 · 元素"],
    ["core.lead.rarity", "核心组合 · 主卡 · 稀有度"],
    ["core.lead.cost", "核心组合 · 主卡 · 费用"],
    ["core.lead.power", "核心组合 · 主卡 · 攻击"],
    ["core.support.title", "核心组合 · 辅卡 · 名称"],
    ["core.support.element", "核心组合 · 辅卡 · 元素"],
    ["core.support.rarity", "核心组合 · 辅卡 · 稀有度"],
    ["core.support.cost", "核心组合 · 辅卡 · 费用"],
    ["core.support.power", "核心组合 · 辅卡 · 攻击"],
    ["extra.title", "补充卡 · 名称"],
    ["extra.element", "补充卡 · 元素"],
    ["extra.rarity", "补充卡 · 稀有度"],
    ["extra.cost", "补充卡 · 费用"],
    ["extra.power", "补充卡 · 攻击"],
  ]);
  expect(conditionFields(CARD, products)).toHaveLength(5);
});

test("a many-role is not a path", () => {
  const collection = {
    ...COMBO,
    sources: [
      {
        role: "cards",
        title: "卡",
        product_id: "card",
        required: true,
        many: { min: 2, max: 3 },
        required_on_restore: false,
      },
    ],
  };
  expect(conditionFields(collection, products).map((f) => f.name)).toEqual(["title", "synergy"]);
});

test("ops are limited by attribute type as the server checks them", () => {
  expect(OPS_BY_TYPE.LIST).toEqual(["CONTAINS", "LENGTH", "EXISTS"]);
  expect(OPS_BY_TYPE.BOOLEAN).toEqual(["EQ", "EXISTS"]);
  expect(OPS_BY_TYPE.INTEGER).not.toContain("CONTAINS");
  expect(OPS_BY_TYPE.STRING).toContain("LENGTH");
  expect(OPS_BY_TYPE.ENUM).not.toContain("RANGE");
});

const LADDER: Condition[][] = [
  [{ attribute: "rarity", op: "IN", value: ["epic", "legendary"] }],
  [
    { attribute: "power", op: "RANGE", value: { min: 15 } },
    { attribute: "element", op: "EQ", value: "fire" },
  ],
];

test("groups round-trip through the builder's query: OR between groups, AND inside, two levels", () => {
  const fields = conditionFields(CARD, products);
  const query = toRuleGroup(LADDER, false);
  expect(query.combinator).toBe("or");
  expect(query.rules.every((group) => "rules" in group && group.combinator === "and")).toBe(true);
  expect(fromRuleGroup(query, fields)).toEqual({ ok: true, groups: LADDER });
  // Flat: one AND group at the root.
  const flat = toRuleGroup([LADDER[1] ?? []], true);
  expect(flat).toMatchObject({ combinator: "and", rules: [{ field: "power" }, { field: "element" }] });
  expect(fromRuleGroup(flat, fields)).toEqual({ ok: true, groups: [LADDER[1]] });
});

test("incomplete or out-of-shape queries are not ok and say why; nothing is dropped silently", () => {
  const fields = conditionFields(CARD, products);
  const rule = (field: string, operator: string, value?: unknown) => ({ field, operator, value });
  const flat = (...rules: ReturnType<typeof rule>[]) => ({ combinator: "and", rules });
  expect(fromRuleGroup(flat(rule("power", "RANGE", {})), fields)).toEqual({
    ok: false,
    reason: "「攻击」介于：至少填一端，且下限不大于上限",
  });
  expect(fromRuleGroup(flat(rule("power", "RANGE", { min: 9, max: 3 })), fields).ok).toBe(false);
  expect(fromRuleGroup(flat(rule("rarity", "IN", [])), fields)).toEqual({
    ok: false,
    reason: "「稀有度」属于：还没有填值",
  });
  expect(fromRuleGroup(flat(rule("rarity", "CONTAINS", "epic")), fields)).toEqual({
    ok: false,
    reason: "「稀有度」不能用「CONTAINS」",
  });
  expect(fromRuleGroup(flat(rule("nope", "EXISTS")), fields)).toEqual({ ok: false, reason: "有条件还没有选属性" });
  const nested = { combinator: "or", rules: [{ combinator: "and", rules: [flat(rule("power", "EXISTS"))] }] };
  expect(fromRuleGroup(nested, fields)).toEqual({ ok: false, reason: "组里不能再嵌套组" });
});

test("conditions read as one line each, with enum titles and units", () => {
  const fields = conditionFields(COMBO, products);
  expect(describeCondition({ attribute: "lead.rarity", op: "IN", value: ["epic", "legendary"] }, fields)).toBe(
    "主卡 · 稀有度 属于 史诗、传说",
  );
  expect(describeCondition({ attribute: "synergy", op: "RANGE", value: { max: 30 } }, fields)).toBe("协同 ≤ 30");
  expect(describeCondition({ attribute: "lead.element", op: "EXISTS" }, fields)).toBe("主卡 · 元素 有值");
  expect(describeCondition({ attribute: "title", op: "LENGTH", value: { min: 2, max: 8 } }, fields)).toBe(
    "名称 长度 2–8",
  );
});

test("the builder in groups mode shows 「或」 between groups and 「且」 inside, and reports edits as groups", () => {
  const onChange = vi.fn();
  render(
    <AntApp>
      <ConditionBuilder fields={conditionFields(CARD, products)} initial={LADDER} onChange={onChange} />
    </AntApp>,
  );
  expect(screen.getByText("或")).toBeDefined();
  expect(screen.getByText("且")).toBeDefined();
  // Groups hold conditions only: 「添加条件」 inside each group, 「添加「或」组」 only at the root.
  expect(screen.getAllByRole("button", { name: "添加条件" })).toHaveLength(2);
  expect(screen.getAllByRole("button", { name: "添加「或」组" })).toHaveLength(1);
  const groups = document.querySelectorAll<HTMLElement>(".ruleGroup .ruleGroup");
  fireEvent.change(within(groups[1] as HTMLElement).getByRole("spinbutton", { name: "下限" }), {
    target: { value: "12" },
  });
  expect(onChange).toHaveBeenLastCalledWith({
    ok: true,
    groups: [LADDER[0], [{ attribute: "power", op: "RANGE", value: { min: 12 } }, LADDER[1]?.[1]]],
  });
});

test("the lineage is laid out from the farthest upstream to the item, each node at its shortest distance", () => {
  const steps = lineageSteps(COMBO_LINEAGE, itemId(10));
  expect(steps.map((level) => level.map((entry) => [entry.node.id, entry.via?.role ?? null]))).toEqual([
    [
      [itemId(1), "lead"],
      [itemId(2), "support"],
    ],
    [[itemId(10), null]],
  ]);
  // A purged source keeps its place.
  const purged = lineageSteps({ ...COMBO_LINEAGE, nodes: COMBO_LINEAGE.nodes.slice(0, 2) }, itemId(10));
  expect(purged[0]?.[1]?.node).toEqual({ id: itemId(2), purged: true });
});
