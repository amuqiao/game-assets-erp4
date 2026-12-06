// 报告的 IMAGES 块（ADR-0023 §2）：缩略图、标签与说明、挑中的标记；证据按报告所在游戏取图，内嵌小图用 data URL。
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { ReportGame } from "../src/components/report/report-images.tsx";
import { ReportView } from "../src/components/report/report-view.tsx";

type Doc = Parameters<typeof ReportView>[0]["document"];

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const doc: Doc = {
  blocks: [
    {
      kind: "IMAGES",
      title: "原图 1 · 粗线条",
      images: [
        { label: "原图", source: { kind: "EVIDENCE", evidence_id: "e-1" } },
        {
          label: "补线 #1",
          caption: "损失 0.42",
          highlight: true,
          source: { kind: "INLINE", media_type: "image/png", data: PNG },
        },
      ],
    },
  ],
};

test("thumbnails carry labels and captions; the chosen one is starred; sources resolve per kind", () => {
  render(
    <ReportGame.Provider value="bead-bus2">
      <ReportView document={doc} />
    </ReportGame.Provider>,
  );
  expect(screen.getByText("原图 1 · 粗线条")).toBeTruthy();
  expect(screen.getByAltText("原图").getAttribute("src")).toBe("/api/games/bead-bus2/image-evidence/e-1/content");
  expect(screen.getByAltText("补线 #1").getAttribute("src")).toBe(`data:image/png;base64,${PNG}`);
  expect(screen.getByText("损失 0.42")).toBeTruthy();
  expect(screen.getByText(/★/).textContent).toContain("补线 #1");
});

test("an evidence image outside a game's report is a wiring error, not a broken picture", () => {
  expect(() => render(<ReportView document={doc} />)).toThrow(/ReportGame/);
});
