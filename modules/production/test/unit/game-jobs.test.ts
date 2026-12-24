// Game declarations as engine types (no database): kinds, queues and child types; the platform parameters of
// production and batch types; the batch plan check; a composite running the game's code with the SDK's context;
// evidence read through the images service; an orchestration that stops buying after a paid child's spending turned
// unknown or the breaker refused it.
import type { AnyJobType, OrchestrationContext } from "@erp4/jobs";
import { createErrorRegistry, PLATFORM_ERRORS } from "@erp4/platform";
import {
  defineGame,
  defineJob,
  defineProduct,
  type GameDeclaration,
  GameFailure,
  itemRef,
  jobProductIds,
  productionParams,
  z,
} from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { planEntries } from "../../application/plan.ts";
import type { ProductionDeps } from "../../application/ports.ts";
import { gameJobTypes } from "../../interface/game-jobs.ts";

const card = defineProduct({
  id: "card",
  title: "卡",
  attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN" }],
  title_attribute: "name",
  default_grades: [{ id: "top", title: "优", groups: [[]] }],
  media: { content: ["text/plain"] },
  sources: [{ role: "base", title: "底卡", product: "card", required: false }],
});

const noItems = async () => ({ items: [] });
const draw = defineJob({
  type: "card_lab.card_draw",
  title: "抽卡",
  description: "抽",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "card",
  inputs: ["base"],
  max_items: 3,
  params: z.strictObject({
    count: z.int().min(1).meta({ title: "张数" }),
    base: itemRef("card").optional().meta({ title: "底卡" }),
  }),
  execute: noItems,
});
const drawMany = defineJob({
  type: "card_lab.card_draw_many",
  title: "批量抽卡",
  description: "批量",
  kind: "BATCH",
  entry_type: "card_lab.card_draw",
  select: "MATCHED",
  params: z.strictObject({ counts: z.array(z.int()).min(1).meta({ title: "各次张数" }) }),
  plan: (params) => params.counts.map((count) => ({ count })),
});
const combo = defineJob({
  type: "card.combo",
  title: "组合",
  description: "组合",
  kind: "COMPOSITE",
  products: ["card"],
  execution: "ORCHESTRATED",
  child_types: ["card_lab.card_draw"],
  params: z.strictObject({}),
  result: z.unknown(),
  async run(ctx) {
    const before = await ctx.step("count", async () => 2);
    await ctx.submitChild("a", "card_lab.card_draw", { count: 1 }, { required: false });
    const waited = await ctx.awaitChildren(["a"]);
    const child = waited.children.a;
    if (child?.state !== "SUCCEEDED") ctx.fail("LAB_BROKEN", child?.code);
    return { before, waited };
  },
});

/** Buys up to `rounds` images one after another until one succeeds; reads the evidence it got. */
const rounds = defineJob({
  type: "card.rounds",
  title: "多轮买图",
  description: "一轮一张，买到为止",
  kind: "PLAIN",
  execution: "ORCHESTRATED",
  child_types: ["images.generate"],
  params: z.strictObject({ rounds: z.int().min(1), audio_id: z.string().optional() }),
  result: z.unknown(),
  async run(ctx, params) {
    if (params.audio_id !== undefined)
      return { audio_bytes: (await ctx.readAudioEvidence(params.audio_id)).content.length };
    for (let round = 0; round < params.rounds; round++) {
      const key = `img${round}`;
      await ctx.submitChild(
        key,
        "images.generate",
        { prompt: "p", size: "1024x1024", quality: "low" },
        { required: false },
      );
      const child = (await ctx.awaitChildren([key])).children[key];
      if (child?.state === "SUCCEEDED") {
        const evidence = await ctx.readEvidence((child.result as { evidence_id: string }).evidence_id);
        return { round, bytes: evidence.content.length };
      }
    }
    return { round: null };
  },
});

/** Asks the frozen audio model first, then buys clips one after another until one succeeds. */
const sounds = defineJob({
  type: "card.sounds",
  title: "买音频",
  description: "先问冻结的模型，再买",
  kind: "PLAIN",
  execution: "ORCHESTRATED",
  child_types: ["audio.generate"],
  params: z.strictObject({ type: z.enum(["MUSIC", "VOICE"]), rounds: z.int().min(1) }),
  result: z.unknown(),
  async run(ctx, params) {
    const problems = ctx.audioModelProblems({ type: params.type, prompt_length: 3 });
    if (problems.length > 0) return ctx.fail("LAB_NO_MODEL", problems.join("；"));
    for (let round = 0; round < params.rounds; round++) {
      const key = `clip${round}`;
      await ctx.submitChild(key, "audio.generate", { type: params.type, prompt: "p" }, { required: false });
      const child = (await ctx.awaitChildren([key])).children[key];
      if (child?.state === "SUCCEEDED") return { round };
    }
    return { round: null };
  },
});

/** Game code that uses a code the engine alone writes (ADR-0014 §5), through `ctx.fail` or a thrown GameFailure. */
const reserved = defineJob({
  type: "card.reserved",
  title: "用引擎码",
  description: "用引擎专用码失败",
  kind: "PLAIN",
  execution: "ORCHESTRATED",
  child_types: [],
  params: z.strictObject({ how: z.enum(["fail", "throw"]) }),
  result: z.unknown(),
  async run(ctx, params) {
    if (params.how === "throw") throw new GameFailure("JOB_LOST");
    return ctx.fail("JOB_TIMEOUT");
  },
});

const game: GameDeclaration = defineGame({
  id: "lab",
  title: "实验",
  products: [card],
  jobs: [draw, drawMany, combo, rounds, sounds, reserved],
});

test("formal outputs are explicit even if an orchestrator calls additional helpers", () => {
  expect(jobProductIds(game, draw)).toEqual(["card"]);
  expect(jobProductIds(game, drawMany)).toEqual(["card"]);
  expect(jobProductIds(game, combo)).toEqual(["card"]);
  expect(jobProductIds(game, rounds)).toEqual([]);
  if (combo.kind !== "COMPOSITE") throw Error("Expected composite");
  for (const products of [["card", "card"], ["unknown"]])
    expect(() => jobProductIds(game, { ...combo, products })).toThrow(/Invalid formal products/);
});
const evidenceReads: string[] = [];
const audioReads: string[] = [];

const deps = {
  items: {} as ProductionDeps["items"],
  audio: {
    lockEvidence: async () => [],
    pinEvidence: async () => [],
    frozenProviders: async () => ({ sfx: null, music: null, voice: null }),
    modelProblems: (_frozen: unknown, needs: { type: string }) =>
      needs.type === "VOICE" ? [{ code: "AUDIO_MODEL_UNSUPPORTED", message: "no voice model" }] : [],
    canTakeReferences: () => true,
    readEvidence: async (gameId: string, id: string) => {
      audioReads.push(`${gameId}/${id}`);
      return { id, media_type: "audio/mpeg", content: new Uint8Array(5) };
    },
  },
  images: {
    lockEvidence: async () => [],
    pinEvidence: async () => [],
    frozenProvider: async () => ({ provider: "FAKE" as const, model: "fake-flat" }),
    checkModel: () => undefined,
    readEvidence: async (gameId: string, id: string) => {
      evidenceReads.push(`${gameId}/${id}`);
      return { id, media_type: "image/png", content: new Uint8Array(3) };
    },
  },
  database: {} as ProductionDeps["database"],
  games: { lockProducts: async () => undefined },
  registry: {
    games: [game],
    game: (id: string) => (id === "lab" ? game : undefined),
    errors: createErrorRegistry([...PLATFORM_ERRORS]),
  },
} satisfies ProductionDeps;

const types = () => new Map(gameJobTypes(deps).map((t) => [t.type, t]));

describe("game Job types", () => {
  test("every game kind becomes an engine type with hooks where the platform does work", () => {
    expect(
      [...types().values()].map((t) => [
        t.type,
        t.kind,
        t.execution,
        t.queue,
        t.execution === "ORCHESTRATED" ? t.childTypes : null,
        typeof t.admit,
        typeof t.commit,
      ]),
    ).toEqual([
      ["card_lab.card_draw", "PRODUCTION", "LEAF", "jobs.default", null, "function", "function"],
      [
        "card_lab.card_draw_many",
        "BATCH",
        "ORCHESTRATED",
        "production.batch",
        ["card_lab.card_draw"],
        "function",
        "function",
      ],
      [
        "card.combo",
        "COMPOSITE",
        "ORCHESTRATED",
        "jobs.orchestration",
        ["card_lab.card_draw"],
        "function",
        "undefined",
      ],
      ["card.rounds", "PLAIN", "ORCHESTRATED", "jobs.orchestration", ["images.generate"], "function", "undefined"],
      ["card.sounds", "PLAIN", "ORCHESTRATED", "jobs.orchestration", ["audio.generate"], "function", "undefined"],
      ["card.reserved", "PLAIN", "ORCHESTRATED", "jobs.orchestration", [], "function", "undefined"],
    ]);
  });

  test("a composite waiting for another orchestration uses a separate parent queue", () => {
    const parent = { ...combo, child_types: [sounds.type] };
    const scoped = { ...game, jobs: [parent, sounds] };
    const adapted = gameJobTypes({ ...deps, registry: { ...deps.registry, games: [scoped], game: () => scoped } });
    expect(adapted.map((t) => t.queue)).toEqual(["production.batch", "jobs.orchestration"]);
  });

  test("a game leaf that declares the CPU queue runs on it (ADR-0015 §3)", () => {
    const cpu = { ...draw, queue: "jobs.compute" } as typeof draw;
    const only = { ...game, jobs: [cpu] };
    const adapted = gameJobTypes({ ...deps, registry: { ...deps.registry, games: [only], game: () => only } });
    expect(adapted.map((t) => [t.type, t.queue])).toEqual([["card_lab.card_draw", "jobs.compute"]]);
  });

  test("a production type may end with its output and item codes; a batch also with its entry's and its own", () => {
    const all = types();
    expect(all.get("card_lab.card_draw")?.errors).toEqual([
      "PRODUCTION_OUTPUT_INVALID",
      "PRODUCT_FROZEN",
      "ITEM_ATTRIBUTE_INVALID",
      "MEDIA_TYPE_NOT_ALLOWED",
      "ITEM_CONTENT_MISSING",
      "ITEM_DELETED",
      "EVIDENCE_EXPIRED",
    ]);
    expect(all.get("card_lab.card_draw_many")?.errors).toContain("JOB_BATCH_ENTRY_FAILED");
    // Orchestrations may also stop buying, or have an images.generate child refused (ADR-0042 §6).
    expect(all.get("card.combo")?.errors).toEqual([
      "EVIDENCE_EXPIRED",
      "IMAGE_PURCHASE_HALTED",
      "AUDIO_PURCHASE_HALTED",
      "AUDIO_MODEL_UNSUPPORTED",
      "AUDIO_PROMPT_TOO_LONG",
      "AUDIO_PROVIDER_NOT_SET",
      "IMAGE_MODEL_UNSUPPORTED",
      "IMAGE_REFERENCE_NOT_GRANTED",
      "IMAGE_REFERENCE_MEDIA_TYPE",
      "IMAGE_REFERENCE_MISSING",
    ]);
  });

  test("a production type takes target_grade; a MATCHED batch requires it", () => {
    const all = types();
    const production = all.get("card_lab.card_draw") as AnyJobType;
    expect(z.toJSONSchema(production.params, { io: "input" })).toMatchObject({
      properties: { target_grade: { type: "string", "x-ref": { kind: "GRADE", product: "card" } } },
      required: ["count"],
    });
    const batch = all.get("card_lab.card_draw_many") as AnyJobType;
    expect(batch.params.safeParse({ counts: [1] }).success).toBe(false);
    expect(batch.params.parse({ counts: [1], target_grade: "top" })).toEqual({ counts: [1], target_grade: "top" });
  });

  test("a batch plan gets the platform parameters and is parsed with the entry's; bad plans are refused", () => {
    if (drawMany.kind !== "BATCH" || draw.kind !== "PRODUCTION") throw new Error("fixture kinds");
    expect(planEntries(drawMany, productionParams(draw, [card]), { counts: [1, 2], target_grade: "top" })).toEqual([
      { count: 1, target_grade: "top" },
      { count: 2, target_grade: "top" },
    ]);
    expect(() => planEntries(drawMany, productionParams(draw, [card]), { counts: [0], target_grade: "top" })).toThrow(
      expect.objectContaining({ code: "VALIDATION_FAILED" }),
    );
    expect(() => planEntries(drawMany, productionParams(draw, [card]), { counts: [] })).toThrow(
      expect.objectContaining({ code: "VALIDATION_FAILED" }),
    );
  });

  test("a composite runs the game's code with the SDK's orchestration context", async () => {
    const type = types().get("card.combo");
    if (type?.execution !== "ORCHESTRATED") throw new Error("expected an orchestrated type");
    const submitted: unknown[] = [];
    const outcome = (state: "SUCCEEDED" | "FAILED") =>
      ({
        kind: "DONE",
        children: {
          a:
            state === "SUCCEEDED"
              ? { state, job_id: "c", result: 1 }
              : { state, job_id: "c", code: "X", retryable: true },
        },
      }) as const;
    const engineContext = (state: "SUCCEEDED" | "FAILED") =>
      ({
        job_id: "j",
        params: {},
        step: async (_name: string, work: (signal: AbortSignal) => Promise<unknown>) =>
          work(new AbortController().signal),
        submitChild: async (...args: unknown[]) => {
          submitted.push(args);
        },
        awaitChildren: async () => outcome(state),
      }) as unknown as OrchestrationContext<unknown>;
    await expect(type.run(engineContext("SUCCEEDED"), {})).resolves.toEqual({
      before: 2,
      waited: outcome("SUCCEEDED"),
    });
    expect(submitted).toEqual([["a", "card_lab.card_draw", { count: 1 }, { required: false }]]);
    await expect(type.run(engineContext("FAILED"), {})).rejects.toMatchObject({
      name: "AppError",
      code: "LAB_BROKEN",
      detail: "X",
    });
  });
});

describe("failures a game may not write", () => {
  const run = (how: "fail" | "throw") => {
    const type = types().get("card.reserved");
    if (type?.execution !== "ORCHESTRATED") throw new Error("expected an orchestrated type");
    return type.run({ job_id: "j", game_id: "lab", params: { how } } as unknown as OrchestrationContext<unknown>, {
      how,
    });
  };

  test.each(["fail", "throw"] as const)(
    "an engine-only code via %s is a programming error, not the code itself",
    async (how) => {
      await expect(run(how)).rejects.toThrow(/reserved for the engine/);
      await expect(run(how)).rejects.not.toMatchObject({ name: "AppError" });
    },
  );
});

describe("a batch's failure takes its entries' retryability, not their codes' defaults (ADR-0015 §4)", () => {
  type Failed = { state: "FAILED"; job_id: string; code: string; retryable: boolean };
  const runBatch = (outcomes: readonly Failed[]) => {
    const type = types().get("card_lab.card_draw_many");
    if (type?.execution !== "ORCHESTRATED") throw new Error("expected an orchestrated type");
    const plan = outcomes.map(() => ({ count: 1 }));
    const ctx = {
      job_id: "j",
      game_id: "lab",
      params: {},
      basis: { batch_plan: plan },
      submitChild: async () => undefined,
      awaitChildren: async (keys: readonly string[]) => ({
        kind: "DONE",
        children: Object.fromEntries(keys.map((key, i) => [key, outcomes[i]])),
      }),
    } as unknown as OrchestrationContext<unknown>;
    return type.run(ctx, {});
  };

  test("all entries retryable: JOB_BATCH_ENTRY_FAILED, retryable", async () => {
    const error = await runBatch([
      { state: "FAILED", job_id: "a", code: "IMAGE_PROVIDER_REJECTED", retryable: true },
    ]).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "JOB_BATCH_ENTRY_FAILED", retryable: true });
  });

  test("one entry that cannot be retried: the batch takes its code and is not retryable, whatever the code's default", async () => {
    const error = await runBatch([
      { state: "FAILED", job_id: "a", code: "IMAGE_PROVIDER_REJECTED", retryable: true },
      { state: "FAILED", job_id: "b", code: "JOB_CHILD_FAILED", retryable: false },
    ]).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "JOB_CHILD_FAILED", retryable: false });
  });
});

describe("buying in an orchestration", () => {
  type Outcome = { state: "SUCCEEDED"; result: unknown } | { state: "FAILED"; code: string; retryable: boolean };
  /** An engine context answering each wait from `outcomes` in order; records what was submitted. */
  function engineContext(outcomes: readonly Outcome[]) {
    const submitted: string[] = [];
    let waited = 0;
    const ctx = {
      job_id: "j",
      game_id: "lab",
      params: {},
      step: async (_name: string, work: (signal: AbortSignal) => Promise<unknown>) =>
        work(new AbortController().signal),
      submitChild: async (callKey: string) => {
        submitted.push(callKey);
      },
      awaitChildren: async (keys: readonly string[]) => {
        const outcome = outcomes[waited++] as Outcome;
        return { kind: "DONE", children: { [keys[0] as string]: { job_id: "c", ...outcome } } };
      },
    } as unknown as OrchestrationContext<unknown>;
    return { ctx, submitted };
  }
  const run = (ctx: OrchestrationContext<unknown>, params: { rounds: number; audio_id?: string }) => {
    const type = types().get("card.rounds");
    if (type?.execution !== "ORCHESTRATED") throw new Error("expected an orchestrated type");
    return type.run(ctx, params);
  };

  test("evidence of a succeeded child is read through the images service, under the Job's game", async () => {
    evidenceReads.length = 0;
    const { ctx } = engineContext([{ state: "SUCCEEDED", result: { evidence_id: "e1" } }]);
    await expect(run(ctx, { rounds: 2 })).resolves.toEqual({ round: 0, bytes: 3 });
    expect(evidenceReads).toEqual(["lab/e1"]);
  });

  test("audio evidence is read through the audio service, under the Job's game", async () => {
    audioReads.length = 0;
    evidenceReads.length = 0;
    const { ctx } = engineContext([]);
    await expect(run(ctx, { rounds: 1, audio_id: "a1" })).resolves.toEqual({ audio_bytes: 5 });
    expect(audioReads).toEqual(["lab/a1"]);
    expect(evidenceReads).toEqual([]);
  });

  test.each(["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"])(
    "after a paid child failed with %s, the next paid child is not submitted: IMAGE_PURCHASE_HALTED",
    async (code) => {
      const { ctx, submitted } = engineContext([{ state: "FAILED", code, retryable: true }]);
      await expect(run(ctx, { rounds: 3 })).rejects.toMatchObject({ code: "IMAGE_PURCHASE_HALTED" });
      expect(submitted).toEqual(["img0"]);
    },
  );

  describe("audio children", () => {
    const frozen = { sfx: null, music: { provider: "FAKE", model: "fake-audio" }, voice: null };
    const runSounds = (ctx: OrchestrationContext<unknown>, params: { type: "MUSIC" | "VOICE"; rounds: number }) => {
      const type = types().get("card.sounds");
      if (type?.execution !== "ORCHESTRATED") throw new Error("expected an orchestrated type");
      return type.run(ctx, params);
    };
    const withBasis = (outcomes: readonly Outcome[]) => {
      const made = engineContext(outcomes);
      return {
        ...made,
        ctx: { ...made.ctx, basis: { audio_provider: frozen } } as unknown as OrchestrationContext<unknown>,
      };
    };

    test("audioModelProblems asks the frozen pairs of the tree: the game fails with its own code before submitting", async () => {
      const ok = withBasis([{ state: "SUCCEEDED", result: { evidence_id: "e" } }]);
      await expect(runSounds(ok.ctx, { type: "MUSIC", rounds: 1 })).resolves.toEqual({ round: 0 });
      const refused = withBasis([]);
      await expect(runSounds(refused.ctx, { type: "VOICE", rounds: 1 })).rejects.toMatchObject({
        code: "LAB_NO_MODEL",
      });
      expect(refused.submitted).toEqual([]);
    });

    test("a tree without frozen audio pairs is a wiring bug, not an empty answer", async () => {
      const made = engineContext([]);
      const ctx = { ...made.ctx, basis: {} } as unknown as OrchestrationContext<unknown>;
      await expect(runSounds(ctx, { type: "MUSIC", rounds: 1 })).rejects.toThrow(/no frozen audio provider/);
    });

    test("after an audio child's spending turned unknown, the next one is AUDIO_PURCHASE_HALTED", async () => {
      const { ctx, submitted } = withBasis([{ state: "FAILED", code: "COST_UNKNOWN", retryable: true }]);
      await expect(runSounds(ctx, { type: "MUSIC", rounds: 3 })).rejects.toMatchObject({
        code: "AUDIO_PURCHASE_HALTED",
      });
      expect(submitted).toEqual(["clip0"]);
    });
  });

  test("a refusal or a bad image costs nothing unknown: the next round still buys", async () => {
    const { ctx, submitted } = engineContext([
      { state: "FAILED", code: "IMAGE_PROVIDER_REJECTED", retryable: true },
      { state: "FAILED", code: "IMAGE_CORRUPT", retryable: false },
      { state: "SUCCEEDED", result: { evidence_id: "e3" } },
    ]);
    await expect(run(ctx, { rounds: 3 })).resolves.toEqual({ round: 2, bytes: 3 });
    expect(submitted).toEqual(["img0", "img1", "img2"]);
  });
});

test("every game admission freezes its own flow alongside the original basis", async () => {
  const many = { ...drawMany, select: "ALL" } as const;
  const declared = defineGame({ ...game, jobs: [draw, many, combo, rounds] });
  const adapted = gameJobTypes({ ...deps, registry: { ...deps.registry, games: [declared], game: () => declared } });
  for (const type of adapted) {
    const params = type.type === many.type ? { counts: [1] } : type.type === draw.type ? { count: 1 } : {};
    const decision = await type.admit?.({} as never, {
      game_id: declared.id,
      type: type.type,
      params,
      parent: { job_id: "parent", basis: { flow: [{ key: "old", title: "父工序", kind: "JOB", after: [] }] } },
    });
    expect(decision?.basis).toHaveProperty("flow");
    expect(decision?.basis?.flow).not.toContainEqual(expect.objectContaining({ key: "old" }));
    if (type.type === many.type) {
      expect(decision?.basis).toHaveProperty("batch_plan", [{ count: 1 }]);
      expect(decision?.basis?.flow).toMatchObject([{ kind: "CHILD", child_types: [draw.type] }]);
    } else expect(decision?.basis?.flow).toMatchObject([{ kind: "JOB", title: type.title }]);
  }
});
