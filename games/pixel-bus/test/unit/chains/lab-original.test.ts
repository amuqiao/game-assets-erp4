import { createFakeContext } from "@erp4/sdk/testing";
import { expect, test, vi } from "vitest";
import { artworkPng } from "../../../src/server/art/artwork-file.ts";
import { labPerfect, labPixelOE } from "../../../src/server/art/chains/lab/convert.ts";
import { runOriginal } from "../../../src/server/art/chains/lab/original.ts";
import { presetGrid } from "../support/presets.ts";

vi.mock("../../../src/server/art/chains/lab/original.ts", () => ({ runOriginal: vi.fn() }));
for (const [lab, method] of [
  [labPerfect, "perfect"],
  [labPixelOE, "pixeloe"],
] as const) {
  test(method + " uses only its own adapter, rejects failures and does not accept executable paths", async () => {
    const { job } = lab;
    if (job.kind !== "PRODUCTION" || job.execution !== "LEAF") throw Error("Expected leaf");
    const p = job.params.parse({ name: "格图", evidence: "ev-1" });
    expect(job.params.safeParse({ ...p, python: "custom" }).success).toBe(false);
    const content = artworkPng(presetGrid("s38x52"));
    const context = () =>
      createFakeContext({ params: p, evidence: [{ id: "ev-1", media_type: "image/png", content }] });
    vi.mocked(runOriginal).mockRejectedValueOnce(Error("尺寸偏差"));
    await expect(job.execute(context(), p)).rejects.toThrow("尺寸偏差");
    expect(runOriginal).toHaveBeenLastCalledWith(
      method,
      expect.anything(),
      expect.objectContaining({ width: 38, height: 52 }),
    );
  });
}
