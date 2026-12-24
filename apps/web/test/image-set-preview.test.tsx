import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ProductionPreview } from "../src/pages/production-new/draft-preview.tsx";

vi.mock("../src/api/queries/games.ts", () => ({
  useProducts: () => ({
    data: { items: [{ id: "sample", media: { frames: { count: "n", layers: "rows", labels: null, anchors: null } } }] },
  }),
}));
vi.mock("../src/api/queries/items.ts", () => ({
  useItemsByIds: () => ({
    data: new Map(
      ["still", "sprite", "layered"].map((id) => [
        id,
        {
          id,
          product_id: "sample",
          title: id,
          media_type: "image/png",
          attributes: { n: id === "still" ? 1 : 9, rows: id === "layered" ? ["shade", "detail"] : null },
        },
      ]),
    ),
  }),
}));
vi.mock("../src/components/content/frame-player.tsx", () => ({
  FramePlayer: ({ frames }: { frames: number }) => <div>播放 {frames}</div>,
}));
afterEach(cleanup);
const props = {
  gameId: "demo",
  productId: "demo",
  schema: {
    properties: {
      body: { title: "动作图", "x-image-preview": true },
      avatar: { title: "展示图", "x-image-preview": true },
      other: { title: "其他" },
    },
  },
};
test("preview follows declared references, replacing a source closes its old player", async () => {
  const { rerender } = render(<ProductionPreview {...props} params={{ body: "sprite", other: "still" }} />);
  expect(screen.getByText("已选 1 / 2")).toBeTruthy();
  expect(screen.queryByText("其他")).toBeNull();
  fireEvent.click(screen.getByLabelText("动作图 · 播放动作"));
  expect(await screen.findByText("播放 9")).toBeTruthy();
  rerender(<ProductionPreview {...props} params={{ body: "layered", avatar: "still" }} />);
  expect(screen.queryByText("播放 9")).toBeNull();
  expect(screen.getByLabelText("动作图 · 查看分层")).toBeTruthy();
  expect(screen.getByLabelText("展示图 · 查看原图")).toBeTruthy();
  rerender(<ProductionPreview {...props} params={{ body: "still", avatar: "still" }} />);
  expect(screen.getByText("请为每个位置选择不同的图片")).toBeTruthy();
  rerender(<ProductionPreview {...props} params={{ body: "missing" }} />);
  expect(screen.getByText("图片不可用，请重新选择")).toBeTruthy();
});
