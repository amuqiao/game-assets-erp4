import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { ItemThumb } from "../src/components/item/item-thumb.tsx";
import { ListTable } from "../src/components/list-table.tsx";
import { ReportView } from "../src/components/report/report-view.tsx";
import { StatusTag } from "../src/components/status-tag.tsx";

test("each tag class has its own look", () => {
  render(
    <>
      <StatusTag tone={{ kind: "attention", color: "error" }}>失败</StatusTag>
      <StatusTag tone={{ kind: "settled", dot: "success" }}>已完成</StatusTag>
      <StatusTag tone={{ kind: "mark" }}>推荐</StatusTag>
      <StatusTag tone={{ kind: "neutral" }}>平台</StatusTag>
      <StatusTag tone={{ kind: "enum", index: 7 }}>明快</StatusTag>
      <StatusTag tone={{ kind: "grade", graded: false }}>未分级</StatusTag>
    </>,
  );
  expect(screen.getByText("失败").className).toContain("ant-tag-solid");
  expect(screen.getByText("已完成").closest(".ant-badge")?.querySelector(".ant-badge-status-success")).not.toBeNull();
  expect(screen.getByText("推荐").className).toContain("ant-tag-outlined");
  expect(screen.getByText("明快").className).toContain("ant-tag-purple");
  expect(screen.getByText("未分级").className).not.toContain("ant-tag-blue");
});

test("report tables render matching tag values in declared order and keep other cells readable", () => {
  render(
    <ReportView
      document={{
        blocks: [
          {
            kind: "TABLE",
            columns: [
              { key: "category", label: "类别", format: "TAG", tags: ["任务参数", "策略", "内部超参数"] },
              { key: "value", label: "值" },
              { key: "legacy", label: "旧列", format: "TAG" } as never,
            ],
            rows: [
              { category: "内部超参数", value: 512, legacy: "旧列文字" },
              { category: "任务参数", value: "策略" },
              { category: "策略", value: { a: 1 } },
              { category: "实际用量", value: 4 },
              { category: 42, value: null },
            ],
          },
        ],
      }}
    />,
  );
  expect(screen.getByText("任务参数").className).toContain("ant-tag-cyan");
  expect(screen.getByText("内部超参数").className).toContain("ant-tag-magenta");
  expect(screen.getAllByText("策略").filter((cell) => cell.className.includes("ant-tag-purple"))).toHaveLength(1);
  for (const value of ["实际用量", "旧列文字", "42", '{"a":1}']) {
    expect(screen.getByRole("cell", { name: value }).querySelector(".ant-tag")).toBeNull();
  }
  expect(screen.getAllByRole("cell", { name: "—" }).length).toBeGreaterThan(0);
});

interface Row {
  readonly id: string;
  readonly name: string;
}

const rows: Row[] = [{ id: "a", name: "甲" }];

test("a dragged column width kept in this browser is applied; undragged columns stay automatic", () => {
  localStorage.setItem("erp4:column-widths:example:rows", JSON.stringify({ name: 240 }));
  render(
    <ListTable<Row>
      dataSource={rows}
      total={1}
      loading={false}
      columns={[
        { key: "name", title: "名称", dataIndex: "name" },
        { key: "id", title: "编号", dataIndex: "id" },
      ]}
      rowKey={(row) => row.id}
      widthKey="example:rows"
    />,
  );
  const name = screen.getByRole("columnheader", { name: /名称/ });
  const id = screen.getByRole("columnheader", { name: /编号/ });
  expect(name.style.position).toBe("sticky");
  expect(screen.getByRole("button", { name: "调整「名称」列宽" })).toBeDefined();
  const widths = [...document.querySelectorAll("col")].map((col) => col.style.width);
  expect(widths).toContain("240px");
  expect(id.style.width).toBe("");
});

test("arrow keys on a column's handle resize it and keep the width", () => {
  localStorage.setItem("erp4:column-widths:example:keys", JSON.stringify({ name: 100 }));
  render(
    <ListTable<Row>
      dataSource={rows}
      total={1}
      loading={false}
      columns={[{ key: "name", title: "名称", dataIndex: "name" }]}
      rowKey={(row) => row.id}
      widthKey="example:keys"
    />,
  );
  const handle = screen.getByRole("button", { name: "调整「名称」列宽" });
  fireEvent.keyDown(handle, { key: "ArrowRight" });
  fireEvent.keyDown(handle, { key: "ArrowRight" });
  fireEvent.keyDown(handle, { key: "ArrowLeft" });
  expect(JSON.parse(localStorage.getItem("erp4:column-widths:example:keys") ?? "{}")).toEqual({ name: 108 });
});

test("item thumbnails keep pixel art crisp: no smoothing when scaled up", () => {
  render(<ItemThumb gameId="g" thumbnail={{ item_id: "i1" }} product={undefined} alt="像素画" size={64} />);
  expect((screen.getByAltText("像素画") as HTMLImageElement).style.imageRendering).toBe("pixelated");
});
