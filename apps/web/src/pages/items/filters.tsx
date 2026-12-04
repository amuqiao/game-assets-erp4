// The item library's filters (ADR-0036 §2 素材库): the grade filter (the product's ladder from L2, with counts from
// `items:count` by grade under the other filters), the attribute conditions (react-querybuilder, one AND group — the
// contract's `ItemQuery.conditions`), the sort control (fixed sorts and every scalar attribute) and the applied-filter
// chips. All of it reads and writes the URL through the page.
import { FilterOutlined } from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { Badge, Button, Card, Flex, Select, Tag, Typography } from "antd";
import { type MouseEvent, useState } from "react";
import type { GradeLadder } from "../../api/queries/items.ts";
import { ConditionBuilder } from "../../components/forms/condition-builder.tsx";
import type { FilterChip } from "../../components/list/filter-chips.tsx";
import { RESERVED_GRADES } from "../../dicts/index.ts";
import { type Condition, type ConditionField, describeCondition, type GroupsResult } from "../../lib/conditions.ts";
import { FIXED_SORTS, type FixedSort, type ItemsSearch } from "./search.ts";

type Product = components["schemas"]["Product"];

/** The ladder's grades, then the reserved values, as `{ id, title }`. */
export function gradeChoices(ladder: GradeLadder | undefined): { readonly id: string; readonly title: string }[] {
  return [
    ...(ladder?.grades.map((grade) => ({ id: grade.id, title: grade.title })) ?? []),
    ...Object.entries(RESERVED_GRADES).map(([id, entry]) => ({ id, title: entry.title })),
  ];
}

export function GradeFilter({
  ladder,
  counts,
  value,
  onChange,
}: {
  readonly ladder: GradeLadder | undefined;
  readonly counts: ReadonlyMap<string, number> | undefined;
  readonly value: readonly string[] | undefined;
  readonly onChange: (grades: string[] | undefined) => void;
}) {
  return (
    <Select<string[]>
      aria-label="档位"
      mode="multiple"
      allowClear
      placeholder="档位"
      // 选中的档位逐个以标签显示在框里，框随标签变宽，放不下再换行；不折叠成「+N」。
      style={{ minWidth: 160, maxWidth: 560 }}
      popupMatchSelectWidth={false}
      value={value === undefined ? [] : [...value]}
      tagRender={({ value: grade, closable, onClose }) => (
        <GradeChip grade={String(grade)} ladder={ladder} closable={closable} onClose={onClose} />
      )}
      options={gradeChoices(ladder).map((grade) => ({
        value: grade.id,
        label: counts === undefined ? grade.title : `${grade.title}（${counts.get(grade.id) ?? 0}）`,
      }))}
      onChange={(next) => onChange(next.length === 0 ? undefined : next)}
    />
  );
}

/** 档位筛选框里的一个已选档位：只写档位名（计数只在下拉里），可点叉移除；按下不抢焦点（antd tagRender 示例）。 */
function GradeChip({
  grade,
  ladder,
  closable,
  onClose,
}: {
  readonly grade: string;
  readonly ladder: GradeLadder | undefined;
  readonly closable: boolean;
  readonly onClose: () => void;
}) {
  const title = gradeChoices(ladder).find((g) => g.id === grade)?.title ?? grade;
  return (
    <Tag
      closable={closable}
      onClose={onClose}
      onMouseDown={(event: MouseEvent) => event.preventDefault()}
      style={{ marginInlineEnd: 4 }}
    >
      {title}
    </Tag>
  );
}

/** The button that opens the condition panel, with the number of applied conditions. */
export function ConditionToggle({
  count,
  open,
  onToggle,
}: {
  readonly count: number;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <Badge count={count} size="small" color="blue">
      <Button icon={<FilterOutlined />} type={open ? "primary" : "default"} ghost={open} onClick={onToggle}>
        属性条件
      </Button>
    </Badge>
  );
}

/** The condition builder with 应用 / 清空: edits stay local until applied, so typing does not fetch. */
export function ConditionPanel({
  fields,
  applied,
  onApply,
}: {
  readonly fields: readonly ConditionField[];
  readonly applied: readonly Condition[] | undefined;
  readonly onApply: (conditions: Condition[] | undefined) => void;
}) {
  const [draft, setDraft] = useState<GroupsResult>({ ok: true, groups: applied ? [[...applied]] : [] });
  return (
    <Card size="small" title="属性条件（同时满足）">
      <Flex vertical gap="small">
        <ConditionBuilder fields={fields} initial={applied ? [applied] : []} onChange={setDraft} flat />
        <Flex align="center" gap="small">
          <Button
            type="primary"
            disabled={!draft.ok}
            onClick={() =>
              draft.ok && onApply(draft.groups[0] && draft.groups[0].length > 0 ? draft.groups[0] : undefined)
            }
          >
            应用
          </Button>
          <Button onClick={() => onApply(undefined)}>清空</Button>
          {draft.ok ? null : <Typography.Text type="warning">{draft.reason}</Typography.Text>}
        </Flex>
      </Flex>
    </Card>
  );
}

/** A sort choice: a fixed sort, or a scalar attribute and a direction. */
const attributeSortValue = (name: string, order: "ASC" | "DESC") => `attr:${name}:${order}`;
const FIXED_TITLES: Readonly<Record<FixedSort, string>> = {
  "-created_at": "最新创建",
  created_at: "最早创建",
  title: "名称升序",
  "-title": "名称降序",
  "-grade": "档位从高到低",
  grade: "档位从低到高",
};

export function SortSelect({
  product,
  graded,
  search,
  onChange,
}: {
  readonly product: Product;
  /** 产品有档位阶梯时才给「按档位」排序。 */
  readonly graded: boolean;
  readonly search: ItemsSearch;
  readonly onChange: (patch: Pick<ItemsSearch, "sort" | "sort_attribute">) => void;
}) {
  const value = search.sort_attribute
    ? attributeSortValue(search.sort_attribute.attribute, search.sort_attribute.order)
    : (search.sort ?? "-created_at");
  const scalar = product.attributes.filter((a) => a.type !== "LIST" && a.name !== product.title_attribute);
  return (
    <Select<string>
      aria-label="排序"
      style={{ minWidth: 140 }}
      value={value}
      options={[
        ...FIXED_SORTS.filter((sort) => graded || !sort.endsWith("grade")).map((sort) => ({
          value: sort,
          label: FIXED_TITLES[sort],
        })),
        ...scalar.flatMap((a) => [
          { value: attributeSortValue(a.name, "ASC"), label: `${a.title}升序` },
          { value: attributeSortValue(a.name, "DESC"), label: `${a.title}降序` },
        ]),
      ]}
      onChange={(next) => {
        const fixed = FIXED_SORTS.find((sort) => sort === next);
        if (fixed !== undefined)
          return onChange({ sort: fixed === "-created_at" ? undefined : fixed, sort_attribute: undefined });
        const [, attribute = "", order] = next.split(":");
        onChange({ sort: undefined, sort_attribute: { attribute, order: order === "DESC" ? "DESC" : "ASC" } });
      }}
    />
  );
}

/** One chip per applied filter: the search text, the grades, each condition. */
export function filterChips(
  search: ItemsSearch,
  ladder: GradeLadder | undefined,
  fields: readonly ConditionField[],
  set: (patch: Partial<ItemsSearch>) => void,
): FilterChip[] {
  const chips: FilterChip[] = [];
  if (search.q !== undefined)
    chips.push({ key: "q", label: `名称：${search.q}`, onClose: () => set({ q: undefined }) });
  if (search.grade !== undefined) {
    const titles = new Map(gradeChoices(ladder).map((g) => [g.id, g.title]));
    chips.push({
      key: "grade",
      label: `档位：${search.grade.map((id) => titles.get(id) ?? id).join("、")}`,
      onClose: () => set({ grade: undefined }),
    });
  }
  const conditions = search.conditions ?? [];
  conditions.forEach((condition, index) => {
    const rest = conditions.filter((_, i) => i !== index);
    chips.push({
      key: `condition-${index}`,
      label: describeCondition(condition, fields),
      onClose: () => set({ conditions: rest.length === 0 ? undefined : rest }),
    });
  });
  return chips;
}
