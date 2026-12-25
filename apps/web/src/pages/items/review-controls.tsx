// 素材库的人工审核筛选保持在 URL，可直接定位历史原件和待审候选。
import { Select } from "antd";
import type { ItemsSearch } from "./search.ts";

export function ReviewFilter({
  value,
  onChange,
}: {
  readonly value: NonNullable<ItemsSearch["review"]>;
  readonly onChange: (value: ItemsSearch["review"]) => void;
}) {
  return (
    <Select
      aria-label="审核状态"
      value={value}
      options={[
        { value: "ALL", label: "全部审核状态" },
        { value: "PENDING", label: "待审核" },
        { value: "REWORK", label: "待修改" },
        { value: "REJECTED", label: "已淘汰" },
        { value: "REFERENCE", label: "竞品参考" },
        { value: "APPROVED", label: "已采用" },
      ]}
      onChange={onChange}
      style={{ minWidth: 120 }}
    />
  );
}
