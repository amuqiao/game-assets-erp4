import { randomUUID } from "node:crypto";
import { measureAudio, SynthRecipe } from "@erp4/sdk/audio";
import { type ChildCall, runJob, runProduction } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { activation, audioBatch, audioConformBatch, audioDesign } from "../../src/server/audio/batch.ts";
import { deliveryContract } from "../../src/server/export/contract.ts";

const synth = "pixel_bus.audio_synthesize";
const input = () => ({
  activation,
  direction_id: "soft-toy",
  style: "低沉柔和，起音清晰",
  rounds: 2,
  entries: [
    { key: "sfx.car.start", preset: "car_roll", brief: "短促前进，不遮住落座声" },
    { key: "sfx.board", preset: "board", brief: "单个乘客轻轻落座" },
  ],
});
function results(value: unknown) {
  if (audioBatch.kind !== "COMPOSITE") throw new Error("Audio batch must be a composite job");
  return audioBatch.result.parse(value).entries;
}

test("a batch preserves its design and expands distinct reproducible recipes for every purpose and round", async () => {
  const ids = new Map<string, string>();
  const run = await runJob(pixelBusGame, audioBatch.type, input(), {
    seed: 18,
    stubs: {
      [synth]: (call) => {
        const item_id = randomUUID();
        ids.set(call.callKey, item_id);
        return { result: { items: [{ item_id }] } };
      },
    },
  });
  expect(run.params).toEqual({ ...input(), production_usage: "production" });
  const expected = input()
    .entries.flatMap((entry) => [1, 2].map((round) => [entry.key, round]))
    .sort();
  expect(
    results(run.result)
      .map((r) => [r.key, r.round])
      .sort(),
  ).toEqual(expected);
  expect(run.submitted).toHaveLength(4);
  expect(new Set(run.submitted.map((call) => call.callKey)).size).toBe(4);
  const seeds = new Set<number>();
  for (const call of run.submitted) {
    expect(call.type).toBe(synth);
    expect(call.required).toBe(false);
    const recipe = SynthRecipe.parse(call.params.recipe);
    seeds.add(recipe.seed);
    expect(typeof call.params.name).toBe("string");
    expect(String(call.params.description).length).toBeGreaterThan(0);
    const row = results(run.result).find((r) => r.item_id === ids.get(call.callKey));
    expect(row).toMatchObject({ key: call.params.target_slot, code: null });
    const spec = deliveryContract.definition.slots.find((s) => s.name === row?.key)?.spec;
    const preferred = audioDesign.cues.find((cue) => cue.key === row?.key)?.recommended_max_duration_ms;
    const defaultCeiling = spec?.max_duration_ms ?? preferred;
    expect(recipe.duration_seconds * 1000).toBeLessThanOrEqual(defaultCeiling as number);
  }
  expect(seeds.size).toBe(4);
});

test("boarding batch accepts longer explicit takes and does not infer a cut from the duration advice", async () => {
  const { submitted } = await runJob(
    pixelBusGame,
    audioBatch.type,
    {
      ...input(),
      rounds: 1,
      entries: [{ ...input().entries[1], duration_seconds: 0.25 }],
    },
    {
      stubs: { [synth]: () => ({ result: { items: [{ item_id: randomUUID() }] } }) },
    },
  );
  expect(SynthRecipe.parse(submitted[0]?.params.recipe).duration_seconds).toBe(0.25);
  const source = randomUUID();
  const normalized = await runJob(
    pixelBusGame,
    audioConformBatch.type,
    {
      activation,
      direction_id: "full-take",
      style: "保留完整落座",
      entries: [{ key: "sfx.board", brief: "保留原始节奏", source }],
    },
    {
      stubs: { "pixel_bus.audio_conform": () => ({ result: { items: [{ item_id: randomUUID() }] } }) },
    },
  );
  expect(normalized.submitted[0]?.params).toMatchObject({ target_slot: "sfx.board", derived_from: [source] });
  expect(normalized.submitted[0]?.params).not.toHaveProperty("trim");
});

test("a partial failure leaves successful candidates and the exact failed purpose and round available", async () => {
  let failure: ChildCall | undefined;
  const run = await runJob(pixelBusGame, audioBatch.type, input(), {
    stubs: {
      [synth]: (call) => {
        if (!failure && call.params.target_slot === "sfx.board") {
          failure = call;
          return { failed: "PIXEL_BUS_AUDIO_RANGE" };
        }
        return { result: { items: [{ item_id: randomUUID() }] } };
      },
    },
  });
  const rows = results(run.result);
  expect(failure).toBeDefined();
  expect(rows).toHaveLength(4);
  expect(rows.filter((r) => r.item_id !== null)).toHaveLength(3);
  expect(rows.filter((r) => r.item_id === null)).toEqual([
    expect.objectContaining({
      key: "sfx.board",
      round: 1,
      code: "PIXEL_BUS_AUDIO_RANGE",
      job_id: expect.any(String),
    }),
  ]);
});

test("a completely unsuccessful batch fails instead of claiming it produced candidates", async () => {
  const submitted: ChildCall[] = [];
  await expect(
    runJob(pixelBusGame, audioBatch.type, input(), {
      observe: { submitted: (call) => submitted.push(call) },
      stubs: { [synth]: () => ({ failed: "PIXEL_BUS_AUDIO_RANGE" }) },
    }),
  ).rejects.toMatchObject({ code: "PIXEL_BUS_AUDIO_UNUSABLE" });
  expect(submitted).toHaveLength(4);
});

test("stale declarations and unsupported or repeated purposes are rejected before any production", async () => {
  const original = input();
  const submitted: ChildCall[] = [];
  const invalid = [
    { ...original, activation: "outdated" },
    { ...original, entries: [original.entries[0], original.entries[0]] },
    { ...original, entries: [{ ...original.entries[0], key: "music.bgm" }] },
    { ...original, entries: [{ ...original.entries[0], duration_seconds: 10 }] },
  ];
  for (const params of invalid)
    await expect(
      runJob(pixelBusGame, audioBatch.type, params, { observe: { submitted: (call) => submitted.push(call) } }),
    ).rejects.toThrow();
  expect(submitted).toEqual([]);
});

test("the saved recipe recreates actual WAV bytes while the next round remains a different candidate", async () => {
  const bytes: Uint8Array[] = [];
  const run = await runJob(
    pixelBusGame,
    audioBatch.type,
    { ...input(), entries: [input().entries[0]] },
    {
      seed: 73,
      stubs: {
        [synth]: async (call) => {
          const production = await runProduction(pixelBusGame, synth, call.params);
          const item = production.output.items[0];
          expect(item?.attributes.target_slot).toBe("sfx.car.start");
          bytes.push(item?.content.bytes as Uint8Array);
          return { result: { items: [{ item_id: randomUUID() }] } };
        },
      },
    },
  );
  expect(bytes).toHaveLength(2);
  expect(bytes[1]).not.toEqual(bytes[0]);
  for (const wav of bytes) {
    const reading = measureAudio(wav);
    expect(Number.isFinite(reading.loudness_lufs)).toBe(true);
    expect(reading.channels).toBe(1);
  }
  const recipe = run.submitted[0]?.params;
  expect(recipe).toBeDefined();
  const replay = await runProduction(pixelBusGame, synth, recipe);
  expect(replay.output.items[0]?.content.bytes).toEqual(bytes[0]);
});

const paidType = "pixel_bus.audio_generate_batch";
const paid = "pixel_bus.audio_generate";
const plan = () => ({
  ...input(),
  entries: [
    { key: "sfx.board", brief: "落座像木琴" },
    { key: "music.bgm", brief: "舒缓纯器乐" },
  ],
});
test("a later unsupported cue prevents the first purchase and overflowing prompts never start", async () => {
  const calls: ChildCall[] = [];
  await expect(
    runJob(pixelBusGame, paidType, plan(), {
      audio_model_problems: (needs) => (needs.type === "MUSIC" ? ["unsupported"] : []),
      observe: { submitted: (c) => calls.push(c) },
    }),
  ).rejects.toMatchObject({ code: "AUDIO_MODEL_UNSUPPORTED" });
  await expect(
    runJob(
      pixelBusGame,
      paidType,
      { ...plan(), style: "x".repeat(4000) },
      { observe: { submitted: (c) => calls.push(c) } },
    ),
  ).rejects.toThrow();
  expect(calls).toEqual([]);
});
test("generated sources keep the requested model duration independently of slot length", async () => {
  const { submitted } = await runJob(
    pixelBusGame,
    paidType,
    { ...plan(), rounds: 1, entries: plan().entries.map((e) => ({ ...e, duration_ms: 30000 })) },
    {
      stubs: { [paid]: ({ callKey }) => ({ result: { items: [{ item_id: callKey }] } }) },
    },
  );
  expect(submitted).toHaveLength(2);
  for (const c of submitted) {
    expect(c.params.duration_ms).toBe(30000);
    expect(c.params.trim).toBeUndefined();
    expect(c.params.loop).toBeUndefined();
  }
});

test("paid candidates expand their design and stop the batch on an uncertain purchase", async () => {
  const calls: ChildCall[] = [];
  await expect(
    runJob(pixelBusGame, paidType, plan(), {
      stubs: {
        [paid]: (c) => {
          calls.push(c);
          return { failed: "AUDIO_PURCHASE_HALTED", retryable: false };
        },
      },
    }),
  ).rejects.toMatchObject({ code: "JOB_CHILD_FAILED" });
  expect(calls).toHaveLength(1);
  expect(calls[0]?.required).toBe(true);
  expect(calls[0]?.params.prompt).toContain(plan().style);
  expect(calls[0]?.params.prompt).toContain("落座像木琴");
  const ok = await runJob(pixelBusGame, paidType, plan(), {
    stubs: { [paid]: ({ callKey }) => ({ result: { items: [{ item_id: callKey }] } }) },
  });
  expect(ok.submitted[1]?.params).toMatchObject({ type: "MUSIC", target_slot: "music.bgm" });
  expect(ok.submitted[2]?.params.prompt).not.toEqual(ok.submitted[0]?.params.prompt);
});
test("a shared timbre changes actual sound at equal seed and target length", async () => {
  const sounds: string[] = [];
  for (const tone of ["natural", "soft", "bright"]) {
    await runJob(
      pixelBusGame,
      audioBatch.type,
      { ...input(), tone, rounds: 1, entries: [input().entries[0]] },
      {
        seed: 32,
        stubs: {
          [synth]: async (call) => {
            const production = await runProduction(pixelBusGame, synth, call.params);
            const bytes = production.output.items[0]?.content.bytes;
            if (!bytes) throw Error("missing sound");
            sounds.push(Buffer.from(bytes).toString("base64"));
            return { result: { items: [{ item_id: "a" }] } };
          },
        },
      },
    );
  }
  expect(new Set(sounds).size).toBe(3);
});
test("an interrupted free batch exposes a retryable result instead of blaming the input", async () => {
  await expect(
    runJob(pixelBusGame, audioBatch.type, input(), {
      stubs: { [synth]: () => ({ failed: "JOB_CANCELED", retryable: true }) },
    }),
  ).rejects.toMatchObject({ code: "PIXEL_BUS_AUDIO_INTERRUPTED" });
});
