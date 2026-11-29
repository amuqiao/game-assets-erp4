// The list toolbar (ADR-0034 §1, white-listed in ADR-0032 §2), one layout for every list:
//   [search] [main filters] [filter entry]                [sort] [view 表格|卡片] [列] [常用视图]
// The page decides what goes in each slot; the toolbar only arranges them. No search box without a search ability;
// the view switch only on object lists that can show cards.
import { AppstoreOutlined, TableOutlined } from "@ant-design/icons";
import { Flex, Input, Segmented } from "antd";
import { type ReactNode, useEffect, useState } from "react";

export type ListView = "table" | "card";

export interface ToolbarProps {
  /** The search box: `value` is the applied search; typing is local until Enter or the search button. */
  readonly search?: { readonly value: string; readonly placeholder: string; readonly onSearch: (q: string) => void };
  /** Main filters (one or two controls) and the entry to further filters. */
  readonly filters?: ReactNode;
  /** Right side before the view switch: the sort control. */
  readonly sort?: ReactNode;
  readonly view?: { readonly value: ListView; readonly onChange: (view: ListView) => void };
  /** Right of the view switch: the column setting (`ColumnSetting`). */
  readonly columns?: ReactNode;
  /** Last on the right: the saved views (`SavedViews`). */
  readonly views?: ReactNode;
}

export function Toolbar({ search, filters, sort, view, columns, views }: ToolbarProps) {
  const [draft, setDraft] = useState(search?.value ?? "");
  // A search applied elsewhere (a chip cleared, the URL changed) replaces what is typed.
  useEffect(() => setDraft(search?.value ?? ""), [search?.value]);
  return (
    <Flex align="center" justify="space-between" gap="small" wrap>
      <Flex align="center" gap="small" wrap>
        {search ? (
          <Input.Search
            aria-label="搜索"
            allowClear
            style={{ width: 240 }}
            placeholder={search.placeholder}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onSearch={(value) => search.onSearch(value.trim())}
          />
        ) : null}
        {filters}
      </Flex>
      <Flex align="center" gap="small" wrap>
        {sort}
        {view ? (
          <Segmented<ListView>
            aria-label="视图"
            value={view.value}
            onChange={view.onChange}
            options={[
              { value: "table", label: "表格", icon: <TableOutlined /> },
              { value: "card", label: "卡片", icon: <AppstoreOutlined /> },
            ]}
          />
        ) : null}
        {columns}
        {views}
      </Flex>
    </Flex>
  );
}
