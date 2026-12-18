import { expect, test, vi } from "vitest";
import { buildModel, checkBuildEnvironment, freezeBuild } from "../../application/model-build.ts";

const imageId = `sha256:${"a".repeat(64)}`;
const builder = {
  id: "orchard_coach",
  version: 1,
  source_sha256: "b".repeat(64),
  params: (p: Record<string, unknown>) => ({ paint: p.paint, luggage: p.luggage }),
};
const params = { name: "橘园小巴", paint: "CORAL", luggage: true };
const frozen = {
  game_id: "bead-bus2",
  builder_id: builder.id,
  version: 1,
  source_sha256: builder.source_sha256,
  image_id: imageId,
  params: { paint: "CORAL", luggage: true },
};
const signal = new AbortController().signal;

test("admission freezes the trusted builder and only its execution parameters", () => {
  expect(freezeBuild({ imageId, run: vi.fn() }, "bead-bus2", builder, params)).toEqual(frozen);
  expect(() => freezeBuild(undefined, "bead-bus2", builder, params)).toThrow(/Blender/);
});

test("execution sends only the fixed BUILD envelope and returns the exact bytes", async () => {
  const bytes = new Uint8Array([1, 2]);
  const executor = { imageId, run: vi.fn(async () => bytes) };
  expect(await buildModel(executor, "bead-bus2", builder, params, frozen, signal)).toBe(bytes);
  expect(executor.run).toHaveBeenCalledExactlyOnceWith(
    imageId,
    new Uint8Array(),
    new TextEncoder().encode(
      JSON.stringify({
        operation: "BUILD",
        game_id: "bead-bus2",
        builder_id: builder.id,
        version: 1,
        source_sha256: builder.source_sha256,
        params: frozen.params,
      }),
    ),
    signal,
  );
});

test("changed or missing environment, source, identity and parameters fail before execution or commit", async () => {
  const executor = { imageId, run: vi.fn() };
  for (const basis of [
    undefined,
    { ...frozen, game_id: "other" },
    { ...frozen, builder_id: "other" },
    { ...frozen, version: 2 },
    { ...frozen, source_sha256: "c".repeat(64) },
    { ...frozen, params: { paint: "TEAL", luggage: true } },
    { ...frozen, command: "bad" },
  ]) {
    expect(() => checkBuildEnvironment(executor, "bead-bus2", builder, params, basis)).toThrow();
    await expect(buildModel(executor, "bead-bus2", builder, params, basis, signal)).rejects.toMatchObject({
      code: "PRODUCTION_RENDER_FAILED",
    });
  }
  for (const changed of [undefined, { ...executor, imageId: `sha256:${"d".repeat(64)}` }])
    expect(() => checkBuildEnvironment(changed, "bead-bus2", builder, params, frozen)).toThrow();
  expect(executor.run).not.toHaveBeenCalled();
});

test("cancellation and executor errors propagate without accepting bytes", async () => {
  const controller = new AbortController();
  controller.abort();
  const run = vi.fn();
  await expect(buildModel({ imageId, run }, "bead-bus2", builder, params, frozen, controller.signal)).rejects.toThrow();
  expect(run).not.toHaveBeenCalled();
  const error = new Error("executor failed");
  run.mockRejectedValueOnce(error);
  await expect(buildModel({ imageId, run }, "bead-bus2", builder, params, frozen, signal)).rejects.toBe(error);
  const active = new AbortController();
  run.mockReset().mockImplementationOnce(async () => {
    active.abort();
    return new Uint8Array([1]);
  });
  await expect(buildModel({ imageId, run }, "bead-bus2", builder, params, frozen, active.signal)).rejects.toThrow();
});
