import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AudioHead } from "../src/api/queries/audio-workspace.ts";
import { BatchDialog } from "../src/pages/audio/batch-dialog.tsx";

const fixture = vi.hoisted(() => ({
  jobs: new Map<string, Record<string, unknown>>(),
  query: vi.fn(),
  submit: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
vi.mock("../src/api/queries/games.ts", () => ({
  useJobTypes: () => ({
    data: {
      items: [
        { type: "example.audio_batch" },
        {
          type: "example.audio_synthesize",
          params_schema: { properties: { preset: { oneOf: [{ const: "click", title: "轻敲" }] } } },
        },
      ],
    },
  }),
}));
vi.mock("../src/api/queries/jobs.ts", () => ({
  isUnfinished: () => false,
  useJobs: (_game: string, query: unknown) => {
    fixture.query(query);
    return { data: { items: [...fixture.jobs.values()] } };
  },
  useJob: (_game: string, id: string) => ({ data: fixture.jobs.get(id) }),
  useSubmitJob: () => ({ mutateAsync: fixture.submit, isPending: false }),
}));
const head = (): AudioHead => ({
  etag: '"revision"',
  data: {
    activation: "a".repeat(64),
    design: {
      schema_version: 1,
      game_id: "example",
      contract_id: "example",
      revision: 1,
      intent: "玩具",
      cues: [
        {
          key: "sfx.one",
          name: "敲击",
          group: "动作",
          trigger: "点击",
          purpose: "确认",
          requirements: ["清楚"],
          avoid: [],
          acceptance: ["可辨认"],
        },
      ],
    },
    workspace: {
      directions: [
        { id: "a", name: "木头", style: "温暖", cells: [{ key: "sfx.one", brief: "轻敲", items: [] }] },
        { id: "b", name: "金属", style: "明亮", cells: [{ key: "sfx.one", brief: "叮当", items: [] }] },
      ],
      stars: [],
      combinations: [],
      reviews: [],
    },
    eligible_ids: [],
  },
});
const make = (id: string, suffix: string, direction: "a" | "b") => {
  const source = head().data.workspace.directions.find((d) => d.id === direction);
  if (!source) throw Error("Missing direction");
  return {
    id,
    type: `example.${suffix}`,
    state: "SUCCEEDED",
    params: {
      activation: head().data.activation,
      direction_id: direction,
      style: source.style,
      rounds: 1,
      entries: [{ key: "sfx.one", brief: source.cells[0]?.brief }],
    },
    result: { entries: [{ key: "sfx.one", round: 1, job_id: "child", item_id: `item-${id}`, code: null }] },
  };
};
const choose = async (label: string, title: string) => {
  fireEvent.mouseDown(screen.getByRole("combobox", { name: label }));
  fireEvent.click(await screen.findByText(title, { selector: ".ant-select-item-option-content" }));
};
beforeEach(() => {
  fixture.jobs = new Map([
    ["job-generate-12345678", make("job-generate-12345678", "audio_generate_batch", "b")],
    ["job-conform-87654321", make("job-conform-87654321", "audio_conform_batch", "a")],
  ]);
  fixture.query.mockClear();
  fixture.submit.mockReset();
});
afterEach(cleanup);

test("all batch kinds restore to their original direction and a previous association cannot mark the next job", async () => {
  let resolve!: () => void;
  const associate = vi.fn(
    () =>
      new Promise<void>((done) => {
        resolve = done;
      }),
  );
  render(
    <BatchDialog
      effectKeys={["sfx.one"]}
      gameId="example"
      head={head()}
      onClose={() => undefined}
      onAssociate={associate}
    />,
  );
  expect(fixture.query).toHaveBeenLastCalledWith(
    expect.objectContaining({
      type: ["example.audio_batch", "example.audio_generate_batch", "example.audio_conform_batch"],
    }),
  );
  await choose("恢复最近的成组任务", "AI 生成 · 付费 · 12345678 · 已完成");
  expect(screen.getByText(/原设计方向 金属/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /将 1 个成功结果加入原设计方向$/ }));
  expect(associate).toHaveBeenCalledWith(
    "b",
    [{ key: "sfx.one", item_id: "item-job-generate-12345678" }],
    expect.objectContaining({ style: "明亮" }),
  );
  await choose("恢复最近的成组任务", "已有音频规整 · 87654321 · 已完成");
  await screen.findByText(/原设计方向 木头/);
  expect((screen.getByRole("button", { name: /将 1 个成功结果加入原设计方向$/ }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  await act(async () => resolve());
  await waitFor(() =>
    expect((screen.getByRole("button", { name: /将 1 个成功结果加入原设计方向$/ }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  expect(screen.queryByRole("button", { name: "已加入矩阵" })).toBeNull();
  expect(screen.getByText(/原设计方向 木头/)).toBeTruthy();
});

test("restored results with a changed contract cannot be associated", async () => {
  const associate = vi.fn(async () => undefined);
  const props = { gameId: "example", head: head(), onClose: () => undefined, onAssociate: associate };
  const view = render(<BatchDialog effectKeys={["sfx.one"]} {...props} />);
  await choose("恢复最近的成组任务", "AI 生成 · 付费 · 12345678 · 已完成");
  view.rerender(
    <BatchDialog
      effectKeys={["sfx.one"]}
      {...props}
      head={{ ...props.head, data: { ...props.head.data, activation: "changed" } }}
    />,
  );
  expect(screen.getByText("原设计方向、合同或设计说明已变化")).toBeTruthy();
  expect((screen.getByRole("button", { name: /将 1 个成功结果加入原设计方向$/ }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(associate).not.toHaveBeenCalled();
});

test("local submission carries its selected tone and never submits a paid batch", async () => {
  fixture.submit.mockResolvedValue({ id: "local-job" });
  render(
    <BatchDialog
      effectKeys={["sfx.one"]}
      gameId="example"
      head={head()}
      onClose={() => undefined}
      onAssociate={async () => undefined}
    />,
  );
  await choose("本地合成音色", "柔和");
  await choose("敲击合成预设", "轻敲");
  fireEvent.click(screen.getByRole("checkbox", { name: "Select row" }));
  fireEvent.click(screen.getByRole("button", { name: "制作 2 个候选" }));
  expect(fixture.submit).toHaveBeenCalledWith(
    expect.objectContaining({
      submission: expect.objectContaining({
        type: "example.audio_batch",
        params: expect.objectContaining({
          tone: "soft",
          direction_id: "a",
          entries: [{ key: "sfx.one", brief: "轻敲", preset: "click" }],
        }),
      }),
    }),
  );
});
