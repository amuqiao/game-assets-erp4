// 生产记录的筛选（ADR-0036 §2 生产记录，ADR-0034 §1）：类型与状态是主筛选；来源、创建时间、按件反查、已处理与是否显示
// 内部类型放在「筛选」里；每个已选条件一个标签。全部经页面读写网址。
import { FilterOutlined } from "@ant-design/icons";
import { Badge, Button, Checkbox, Flex, Input, Popover, Select, Typography } from "antd";
import { useState } from "react";
import type { JobType, Product } from "../../api/queries/games.ts";
import type { FilterChip } from "../../components/list/filter-chips.tsx";
import { JOB_STATE, REQUEST_SOURCE } from "../../dicts/index.ts";
import { formatAbsolute, shortCode } from "../../lib/format.ts";
import { JOB_STATES, type JobsSearch, REQUEST_SOURCES } from "./search.ts";

type Set = (patch: Partial<JobsSearch>) => void;

/** The Job types the type filter offers: the public ones, and the internal ones when they are shown. */
export const shownTypes = (jobTypes: readonly JobType[], internal: boolean): JobType[] =>
  jobTypes.filter((jobType) => internal || jobType.visibility === "PUBLIC");

export function TypeFilter({
  jobTypes,
  search,
  set,
}: {
  readonly jobTypes: readonly JobType[];
  readonly search: JobsSearch;
  readonly set: Set;
}) {
  return (
    <Select<string[]>
      aria-label="类型"
      mode="multiple"
      allowClear
      placeholder="类型"
      style={{ minWidth: 160 }}
      maxTagCount="responsive"
      value={search.type ?? []}
      options={shownTypes(jobTypes, search.internal === true).map((jobType) => ({
        value: jobType.type,
        label: jobType.title,
      }))}
      onChange={(next) => set({ type: next.length === 0 ? undefined : next })}
    />
  );
}

export function TargetFilter({
  products,
  search,
  set,
}: {
  readonly products: readonly Product[];
  readonly search: JobsSearch;
  readonly set: Set;
}) {
  return (
    <Select<string>
      aria-label="目标产品"
      placeholder="全部目标产品"
      allowClear
      style={{ minWidth: 150 }}
      value={
        search.output_type ??
        (search.output_type_known === false ? "__unknown" : search.output_type_known === true ? "__known" : null)
      }
      options={[
        ...products.map((product) => ({ value: product.id, label: product.title })),
        { value: "__unknown", label: "目标未记录" },
        { value: "__known", label: "已记录目标" },
      ]}
      onChange={(value) =>
        set({
          output_type: value === "__unknown" || value === "__known" ? undefined : value,
          output_type_known: value === "__unknown" ? false : value === "__known" ? true : undefined,
        })
      }
    />
  );
}

export function StateFilter({ search, set }: { readonly search: JobsSearch; readonly set: Set }) {
  return (
    <Select<JobsSearch["state"] & {}>
      aria-label="状态"
      mode="multiple"
      allowClear
      placeholder="状态"
      style={{ minWidth: 140 }}
      maxTagCount="responsive"
      value={search.state ?? []}
      options={JOB_STATES.map((state) => ({ value: state, label: JOB_STATE[state].title }))}
      onChange={(next) => set({ state: next.length === 0 ? undefined : next })}
    />
  );
}

const WINDOWS = [
  { key: "1h", label: "最近 1 小时", ms: 3_600_000 },
  { key: "24h", label: "最近 24 小时", ms: 86_400_000 },
  { key: "7d", label: "最近 7 天", ms: 7 * 86_400_000 },
  { key: "30d", label: "最近 30 天", ms: 30 * 86_400_000 },
] as const;

const UUID = /^[0-9a-f-]{36}$/;

/** 「筛选」: the further filters in a popover, with the number applied. */
export function MoreFilters({ search, set }: { readonly search: JobsSearch; readonly set: Set }) {
  const [itemDraft, setItemDraft] = useState(search.item ?? "");
  const [role, setRole] = useState<"input" | "output">(search.item_role ?? "output");
  const count = [search.source, search.from, search.item, search.handled, search.internal].filter(
    (v) => v !== undefined,
  ).length;
  const content = (
    <Flex vertical gap="middle" style={{ width: 340 }}>
      <Flex vertical gap={4}>
        <Typography.Text type="secondary">来源</Typography.Text>
        <Select<JobsSearch["source"] & {}>
          aria-label="来源"
          mode="multiple"
          allowClear
          placeholder="全部来源"
          value={search.source ?? []}
          options={REQUEST_SOURCES.map((source) => ({ value: source, label: REQUEST_SOURCE[source].title }))}
          onChange={(next) => set({ source: next.length === 0 ? undefined : next })}
        />
      </Flex>
      <Flex vertical gap={4}>
        <Typography.Text type="secondary">创建时间</Typography.Text>
        <Select<string>
          aria-label="创建时间"
          allowClear
          placeholder="不限"
          value={null}
          options={WINDOWS.map((w) => ({ value: w.key, label: w.label }))}
          onChange={(key) => {
            const window = WINDOWS.find((w) => w.key === key);
            set({ from: window ? new Date(Date.now() - window.ms).toISOString() : undefined });
          }}
        />
      </Flex>
      <Flex vertical gap={4}>
        <Typography.Text type="secondary">按件反查（件的完整 id）</Typography.Text>
        <Flex gap={4}>
          <Select<"input" | "output">
            aria-label="反查方式"
            value={role}
            style={{ width: 110 }}
            options={[
              { value: "output", label: "产出了它" },
              { value: "input", label: "用了它" },
            ]}
            onChange={setRole}
          />
          <Input.Search
            aria-label="件 id"
            allowClear
            placeholder="件 id"
            value={itemDraft}
            status={itemDraft === "" || UUID.test(itemDraft) ? "" : "error"}
            onChange={(event) => setItemDraft(event.target.value.trim())}
            onSearch={(value) =>
              value === ""
                ? set({ item: undefined, item_role: undefined })
                : UUID.test(value) && set({ item: value, item_role: role })
            }
          />
        </Flex>
      </Flex>
      <Flex vertical gap={4}>
        <Typography.Text type="secondary">已处理（只对失败的 Job 有意义）</Typography.Text>
        <Select<"yes" | "no">
          aria-label="已处理"
          allowClear
          placeholder="不限"
          value={search.handled === undefined ? null : search.handled ? "yes" : "no"}
          options={[
            { value: "no", label: "未处理" },
            { value: "yes", label: "已处理" },
          ]}
          onChange={(next) => set({ handled: next === undefined ? undefined : next === "yes" })}
        />
      </Flex>
      <Checkbox checked={search.internal === true} onChange={(e) => set({ internal: e.target.checked || undefined })}>
        显示内部类型的 Job
      </Checkbox>
    </Flex>
  );
  return (
    <Popover trigger="click" placement="bottomLeft" content={content}>
      <Badge count={count} size="small" color="blue">
        <Button icon={<FilterOutlined />}>筛选</Button>
      </Badge>
    </Popover>
  );
}

/** One chip per applied filter. */
export function filterChips(
  search: JobsSearch,
  jobTypes: readonly JobType[],
  set: Set,
  products: readonly Product[] = [],
): FilterChip[] {
  const chips: FilterChip[] = [];
  if (search.output_type !== undefined || search.output_type_known !== undefined)
    chips.push({
      key: "output_type",
      label: search.output_type
        ? `目标产品：${products.find((p) => p.id === search.output_type)?.title ?? search.output_type}`
        : search.output_type_known === false
          ? "目标未记录"
          : "已记录目标",
      onClose: () => set({ output_type: undefined, output_type_known: undefined }),
    });
  const titles = new Map(jobTypes.map((jobType) => [jobType.type, jobType.title]));
  if (search.q !== undefined)
    chips.push({ key: "q", label: `短码：${search.q}`, onClose: () => set({ q: undefined }) });
  if (search.type !== undefined)
    chips.push({
      key: "type",
      label: `类型：${search.type.map((type) => titles.get(type) ?? type).join("、")}`,
      onClose: () => set({ type: undefined }),
    });
  if (search.state !== undefined)
    chips.push({
      key: "state",
      label: `状态：${search.state.map((state) => JOB_STATE[state].title).join("、")}`,
      onClose: () => set({ state: undefined }),
    });
  if (search.source !== undefined)
    chips.push({
      key: "source",
      label: `来源：${search.source.map((source) => REQUEST_SOURCE[source].title).join("、")}`,
      onClose: () => set({ source: undefined }),
    });
  if (search.from !== undefined)
    chips.push({
      key: "from",
      label: `创建于 ${formatAbsolute(search.from)} 之后`,
      onClose: () => set({ from: undefined }),
    });
  if (search.item !== undefined)
    chips.push({
      key: "item",
      label: `${search.item_role === "input" ? "用了" : "产出了"}件 ${shortCode(search.item)}`,
      onClose: () => set({ item: undefined, item_role: undefined }),
    });
  if (search.handled !== undefined)
    chips.push({
      key: "handled",
      label: search.handled ? "已处理" : "未处理",
      onClose: () => set({ handled: undefined }),
    });
  if (search.internal)
    chips.push({ key: "internal", label: "含内部类型", onClose: () => set({ internal: undefined }) });
  return chips;
}

/** The filters' part of the URL, all cleared. */
export const CLEARED: Partial<JobsSearch> = {
  q: undefined,
  output_type: undefined,
  output_type_known: undefined,
  type: undefined,
  state: undefined,
  source: undefined,
  from: undefined,
  item: undefined,
  item_role: undefined,
  handled: undefined,
  internal: undefined,
};
