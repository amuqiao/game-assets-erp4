// 报告的 AUDIO 块（ADR-0023 §2、ADR-0042 §7）：每段一个标签、说明与播放条；挑中的标星；证据按报告所在游戏取。
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { ReportGame } from "../src/components/report/report-images.tsx";
import { ReportView } from "../src/components/report/report-view.tsx";

type Doc = Parameters<typeof ReportView>[0]["document"];

const doc: Doc = {
  blocks: [
    {
      kind: "AUDIO",
      title: "上车音效候选",
      clips: [
        { label: "候选 1", source: { kind: "AUDIO_EVIDENCE", evidence_id: "a-1" } },
        { label: "候选 2", caption: "更清脆", highlight: true, source: { kind: "AUDIO_EVIDENCE", evidence_id: "a-2" } },
      ],
    },
  ],
};

test("each clip has its label and caption and a player over the game's audio evidence; the chosen one is starred", () => {
  const { container } = render(
    <ReportGame.Provider value="bead-bus2">
      <ReportView document={doc} />
    </ReportGame.Provider>,
  );
  expect(screen.getByText("上车音效候选")).toBeTruthy();
  expect(screen.getByText("更清脆")).toBeTruthy();
  expect(screen.getByText(/★/).textContent).toContain("候选 2");
  expect([...container.querySelectorAll("audio")].map((a) => a.getAttribute("src"))).toEqual([
    "/api/games/bead-bus2/audio-evidence/a-1/content",
    "/api/games/bead-bus2/audio-evidence/a-2/content",
  ]);
});

test("a clip outside a game's report is a wiring error, not a dead player", () => {
  expect(() => render(<ReportView document={doc} />)).toThrow(/ReportGame/);
});
