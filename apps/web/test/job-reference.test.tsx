import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "antd";
import { afterEach, expect, test, vi } from "vitest";
import { CopyJobInfo } from "../src/components/production/job-reference.tsx";
import { CARD } from "./item-fixtures.ts";
import { DRAW, DRAW_BATCH, job } from "./job-fixtures.ts";

const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
afterEach(() => {
  if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});
function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  return writeText;
}
function copy() {
  fireEvent.click(screen.getByRole("button", { name: "复制任务信息" }));
}

test("copy only the visible definition and example, never a job id or draft", async () => {
  const write = mockClipboard();
  const scene = (batch: boolean) => (
    <App>
      <CopyJobInfo
        gameId="card-lab"
        products={[CARD]}
        definition={batch ? DRAW_BATCH : DRAW}
        example={batch ? undefined : "自动抽卡"}
      />
    </App>
  );
  const view = render(scene(false));
  copy();
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  const first = write.mock.calls[0]?.[0];
  expect(first).toContain("产品：卡（card）");
  expect(first).toContain("Job Type：card_lab.card_draw");
  expect(first).toContain("示例场景：自动抽卡");
  expect(first).not.toMatch(/Job ID|seed|params/);
  view.rerender(scene(true));
  copy();
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  expect(write.mock.calls[1]?.[0]).toContain(DRAW_BATCH.type);
  expect(write.mock.calls[1]?.[0]).not.toContain("示例场景");
});

test("record copy uses frozen product ids and full ids, even for a retired type", async () => {
  const write = mockClipboard();
  const current = job(17, {
    type: "archived.tool",
    root_job_id: job(10).id,
    parent_job_id: job(12).id,
    state: "FAILED",
    basis: { output_types: ["old"] },
    params: { secret: "private" },
  });
  render(
    <App>
      <CopyJobInfo gameId="card-lab" products={[CARD]} definition={undefined} record={current} />
    </App>,
  );
  copy();
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  const info = write.mock.calls[0]?.[0];
  for (const value of ["card-lab", "archived.tool", current.id, current.root_job_id, "FAILED", "产品：old"])
    expect(info).toContain(value);
  expect(info).not.toMatch(/private|secret|执行方式|示例场景/);
});

test("clipboard denial is visible", async () => {
  mockClipboard().mockRejectedValueOnce(new Error("denied"));
  render(
    <App>
      <CopyJobInfo gameId="card-lab" products={[CARD]} definition={DRAW} />
    </App>,
  );
  copy();
  expect(await screen.findByText(/复制失败/)).toBeDefined();
});
