// 报告的 AUDIO 块（ADR-0023 §2、ADR-0042 §7）：每段一个标签、说明与播放按钮；挑中的标星；证据按报告所在游戏取。
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import { AudioListenProvider } from "../src/components/content/audio-listen.tsx";
import { ReportGame } from "../src/components/report/report-images.tsx";
import { ReportView } from "../src/components/report/report-view.tsx";
import { stubMedia } from "./media.ts";

beforeEach(() => {
  stubMedia();
});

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

test("each clip has its label and caption and a play button over the game's audio evidence; the chosen one is starred", () => {
  const { container } = render(
    <AudioListenProvider>
      <ReportGame.Provider value="bead-bus2">
        <ReportView document={doc} />
      </ReportGame.Provider>
    </AudioListenProvider>,
  );
  expect(screen.getByText("上车音效候选")).toBeTruthy();
  expect(screen.getByText("更清脆")).toBeTruthy();
  expect(screen.getByText(/★/).textContent).toContain("候选 2");
  // 点了才载入：没点之前共用的 <audio> 没有 src。
  expect(container.querySelector("audio")?.getAttribute("src")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "播放 候选 2" }));
  expect(container.querySelector("audio")?.getAttribute("src")).toBe("/api/games/bead-bus2/audio-evidence/a-2/content");
});

test("a clip outside a game's report is a wiring error, not a dead player", () => {
  expect(() =>
    render(
      <AudioListenProvider>
        <ReportView document={doc} />
      </AudioListenProvider>,
    ),
  ).toThrow(/ReportGame/);
});
