// 候选音频（ADR-0042 §7、§12）：会生成音频的 Job（`audio.generate` 或经子类型到达它）在详情里列出本树未过期的音频证据，
// 用 V1 按 Job 子树筛，V2 试听；播放失败时显示 410 的原因。jsdom 没有媒体播放，替身见 `media.ts`。
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { generatesAudio } from "../src/pages/jobs/job-audio-evidence.tsx";
import { jobType, page } from "./fixtures.ts";
import { job, jobId } from "./job-fixtures.ts";
import { stubMedia } from "./media.ts";
import { problem, server } from "./msw.ts";
import { renderApp } from "./render.tsx";

const SOUND = jobType("sound.make", "生成音效", {
  kind: "PLAIN",
  execution: "ORCHESTRATED",
  child_types: ["audio.generate"],
});
const AUDIO = jobType("audio.generate", "生成音频", { origin: "PLATFORM", visibility: "INTERNAL", paid: true });
const OTHER = jobType("card.other", "别的");
const TYPES = page([SOUND, AUDIO, OTHER]);
const ROOT = job(90, { type: "sound.make", child_count: 1 });
const CHILD = job(91, { type: "audio.generate", parent_job_id: jobId(90), root_job_id: jobId(90), call_key: "a" });
const evidenceId = (n: number) => `01a22560-0000-7000-8000-${String(n).padStart(12, "0")}`;
const clip = (n: number, jobN: number) => ({
  id: evidenceId(n),
  job_id: jobId(jobN),
  root_job_id: jobId(90),
  media_type: "audio/mpeg",
  size_bytes: 4096,
  created_at: "2026-12-13T05:00:00.000Z",
  expires_at: "2026-12-20T05:00:00.000Z",
  pinned: false,
});

const queries: URLSearchParams[] = [];
let expired = false;

beforeEach(() => {
  stubMedia();
  queries.length = 0;
  expired = false;
  server.use(
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(TYPES)),
    http.get("/api/games/card-lab/jobs", () => HttpResponse.json(page([ROOT, CHILD]))),
    http.get("/api/games/card-lab/jobs/:id", ({ params }) => {
      const found = [ROOT, CHILD].find((j) => j.id === params.id);
      return found ? HttpResponse.json(found) : problem(404, "NOT_FOUND", "Job 不存在");
    }),
    http.get("/api/games/card-lab/jobs/:id/attempts", () => HttpResponse.json(page([]))),
    http.get("/api/games/card-lab/image-evidence", () => HttpResponse.json(page([]))),
    http.get("/api/games/card-lab/audio-evidence", ({ request }) => {
      const query = new URL(request.url).searchParams;
      queries.push(query);
      const jobs = query.getAll("job_id");
      const all = [clip(2, 91), clip(1, 91)];
      return HttpResponse.json({
        ...page(all.filter((e) => jobs.length === 0 || jobs.includes(e.job_id))),
        page_size: 200,
      });
    }),
    http.get("/api/games/card-lab/audio-evidence/:id/content", () =>
      expired ? problem(410, "EVIDENCE_EXPIRED", "证据已过期，已按保留设置清理") : new HttpResponse(new Uint8Array(4)),
    ),
  );
});
afterEach(() => vi.restoreAllMocks());

const drawer = async () => within(await screen.findByRole("dialog"));

test("a Job reaching audio.generate lists the tree's evidence; others do not", () => {
  expect(generatesAudio("sound.make", TYPES.items)).toBe(true);
  expect(generatesAudio("audio.generate", TYPES.items)).toBe(true);
  expect(generatesAudio("card.other", TYPES.items)).toBe(false);
});

test("a root Job asks V1 for its root tree and plays through V2", async () => {
  renderApp(`/games/card-lab/jobs?open=%22job%3A${jobId(90)}%22`);
  const list = await (await drawer()).findByRole("list", { name: "候选音频" });
  expect(within(list).getAllByRole("listitem")).toHaveLength(2);
  expect(queries.at(-1)?.get("root_job_id")).toBe(jobId(90));
  fireEvent.click(within(list).getAllByRole("button", { name: /^播放 / })[0] as HTMLElement);
  expect(document.querySelector("audio")?.getAttribute("src")).toBe(
    `/api/games/card-lab/audio-evidence/${evidenceId(2)}/content`,
  );
});

test("a child Job filters V1 by its subtree", async () => {
  renderApp(`/games/card-lab/jobs?open=%22job%3A${jobId(91)}%22`);
  await (await drawer()).findByRole("list", { name: "候选音频" });
  await waitFor(() => expect(queries.some((q) => q.getAll("job_id").includes(jobId(91)))).toBe(true));
  expect(queries.some((q) => q.has("root_job_id"))).toBe(false);
});

test("evidence that expired while listening shows the 410's reason", async () => {
  expired = true;
  renderApp(`/games/card-lab/jobs?open=%22job%3A${jobId(90)}%22`);
  const list = await (await drawer()).findByRole("list", { name: "候选音频" });
  const item = within(list).getAllByRole("listitem")[0] as HTMLElement;
  const play = vi
    .spyOn(HTMLMediaElement.prototype, "play")
    .mockRejectedValue(new DOMException("gone", "NotSupportedError"));
  fireEvent.click(within(item).getByRole("button", { name: /^播放 / }));
  expect(play).toHaveBeenCalled();
  expect(await within(item).findByText("证据已过期，已按保留设置清理")).toBeDefined();
});

test("a non-audio Job has no candidate audio section", async () => {
  renderApp(`/games/card-lab/jobs?open=%22job%3A${jobId(90)}%22`);
  const detail = await drawer();
  await detail.findByRole("list", { name: "候选音频" });
  expect(detail.queryByRole("region", { name: "候选图" })).toBeNull();
});
