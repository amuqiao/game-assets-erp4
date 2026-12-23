// 生产与浏览共用同一份产品导航。数量只代表当前素材查询，未加载不当作零。
import { DownOutlined, UpOutlined } from "@ant-design/icons";
import { Button, Empty, Input } from "antd";
import { useEffect, useRef, useState } from "react";
import type { Product } from "../../api/queries/games.ts";
import { ProductIcon } from "./item-thumb.tsx";

export function ProductDirectory({
  products,
  selected,
  counts,
  onSelect,
}: {
  readonly products: readonly Product[];
  readonly selected: string;
  readonly counts?: Readonly<Record<string, number>> | undefined;
  readonly onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const current = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const needle = query.trim().toLowerCase();
  const shown = products.filter(
    (p) => !needle || p.title.toLowerCase().includes(needle) || p.id.toLowerCase().includes(needle),
  );
  useEffect(() => {
    if (selected && !needle && !open) current.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selected, needle, open]);
  return (
    <nav
      aria-label="产品目录"
      className="product-directory"
      data-open={open}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          setQuery("");
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <Button
        className="directory-toggle"
        ref={trigger}
        aria-expanded={open}
        onClick={() => {
          setQuery("");
          setOpen(!open);
        }}
        icon={open ? <UpOutlined /> : <DownOutlined />}
      >
        {open ? "收起产品" : "全部产品"}
      </Button>
      <div className="directory-search">
        <Input
          allowClear
          type="search"
          aria-label="查找产品"
          placeholder="查找产品"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="directory-list">
        {shown.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-label={p.title}
            aria-current={selected === p.id ? "page" : undefined}
            ref={selected === p.id ? current : null}
            onClick={() => {
              setQuery("");
              setOpen(false);
              if (selected !== p.id) onSelect(p.id);
            }}
          >
            <ProductIcon product={p} />
            <span>{p.title}</span>
            {counts?.[p.id] !== undefined && <small>{counts[p.id]}</small>}
          </button>
        ))}
        {shown.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配产品" />}
      </div>
    </nav>
  );
}
