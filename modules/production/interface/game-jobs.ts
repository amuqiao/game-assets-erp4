import { isDeepStrictEqual } from "node:util";
// Game Job declarations (ADR-0027) as engine types (ADR-0014 §2), built once at assembly. Game code sees only the SDK's
// `GameContext` / `OrchestrationContext`; the engine's contexts stay in the platform. Production types get the
// admission hook (lock inputs, freeze the target grade's ladder), a step that writes files and returns references, and
// the success hook (create items, rank, judge `matched`); batches freeze their plan, run one optional production child
// per entry and register the selection; composite and plain types only run the game's code. Every game type binds the
// items and evidence its parameters reference (`x-ref`) at admission, productions and batches also the attached inputs
// (`propagate` sources of a referenced item, granted to `images.generate` as references, ADR-0042 §6); `readEvidence`
// reads through the images service;
// an orchestration stops buying once a paid child's spending turned unknown or the breaker refused it (ADR-0019 §4).
import {
  type AdmitDecision,
  type AdmitRequest,
  type AnyJobType,
  AppFailure,
  DEFAULT_QUEUE,
  defineJob,
  defineQueue,
  ENGINE_ONLY_CODES,
  infrastructureCall,
  type JobContext,
  type LeafContext,
  ORCHESTRATION_QUEUE,
  type OrchestrationContext,
  type SuccessInput,
} from "@erp4/jobs";
import { AUDIO_GENERATE_JOB_TYPE, AUDIO_PROVIDER_BASIS_KEY, type FrozenAudio } from "@erp4/mod-audio";
import { IMAGES_GENERATE_JOB_TYPE } from "@erp4/mod-images";
import { AppError, type Tx } from "@erp4/platform";
import {
  type AnyJobDeclaration,
  type AttachedInputRole,
  attachedInputRoles,
  type BatchJobDeclaration,
  batchParams,
  compositeInputRoles,
  type GameContext,
  type GameDeclaration,
  type OrchestrationContext as GameOrchestrationContext,
  type InputItem,
  isGameFailure,
  jobProductIds,
  jsonSchemaOf,
  type ProductDeclaration,
  type ProductionJobDeclaration,
  type ProductionOutput,
  productionParams,
} from "@erp4/sdk";
import { freezeGrade, lockRefs, requireProduct } from "../application/admit.ts";
import {
  attachedIds,
  attachInputs,
  consumerOf,
  grantReferences,
  mergeGrants,
  specifiedReferences,
} from "../application/attach.ts";
import { type BatchRanking, type BatchRun, commitBatch, commitProduction } from "../application/commit.ts";
import {
  type BuildOutput,
  bakeSeries,
  commitBake,
  commitModel,
  splitBake,
  storeBake,
  storePreview,
  storeSeries,
} from "../application/model-bake.ts";
import {
  buildModel,
  checkBuildEnvironment,
  freezeBuild,
  inspectBuildImage,
  validateBuilder,
} from "../application/model-build.ts";
import { bindModelRender, readModelRender } from "../application/model-render.ts";
import { planEntries } from "../application/plan.ts";
import {
  type AudioPort,
  BATCH_PLAN,
  GRADE_LADDER,
  type ImagesPort,
  type ProductionDeps,
} from "../application/ports.ts";
import { readInputItem } from "../application/read-input.ts";
import { type StoredOutput, storeOutput } from "../application/store-output.ts";
import { BATCH_RESULT, PRODUCTION_RESULT } from "../contract/shapes.ts";
import { bindings, boundId, type RoleBinding } from "../domain/inputs.ts";
import { plannedRefs, refsIn } from "../domain/refs.ts";
import { select } from "../domain/selection.ts";

/**
 * The orchestration queue of batches (ADR-0015 §3): a waiting batch holds its slot, and its entries may orchestrate
 * themselves on `jobs.orchestration` (example.art_draw → images.generate), so batches wait on a queue of their own; no batch
 * descendant runs on it (the engine's dead-lock check refuses one that would). Unlimited but per worker.
 */
export const MODEL_RENDER_QUEUE = defineQueue({ name: "production.render", workerConcurrency: 1 });
export const BATCH_QUEUE = defineQueue({ name: "production.batch", workerConcurrency: 16 });

/** What both engine contexts offer game code (leaf and orchestration). */
type ComputingContext<P> = JobContext<P> & Pick<LeafContext<P>, "compute">;

/** Reads the item bound at `role[index]`, or null when nothing is bound there. */
type InputReader = (role: string, index: number | undefined) => Promise<InputItem | null>;

const noInputs: InputReader = async (role) => {
  throw new Error(`"${role}" is not an input role: this Job type reads no inputs`);
};

function inputReader(
  deps: ProductionDeps,
  gameId: string,
  roles: readonly RoleBinding[],
  attached: readonly AttachedInputRole[] = [],
  params: Readonly<Record<string, unknown>> = {},
): InputReader {
  return async (role, index) => {
    const extra = attached.find((a) => a.role === role);
    if (extra === undefined) {
      const id = boundId(roles, role, index);
      return id === undefined ? null : readInputItem(deps, gameId, id);
    }
    if (extra.many && index === undefined) throw new Error(`Input role ${role} holds several items; give an index`);
    if (!extra.many && index !== undefined && index !== 0)
      throw new Error(`Input role ${role} holds one item; it takes no index`);
    const owner = params[extra.parameter];
    if (typeof owner !== "string") return null;
    const ids = await deps.database.transaction((tx) => attachedIds(tx, deps, gameId, owner, extra.source));
    const id = ids[index ?? 0];
    return id === undefined ? null : readInputItem(deps, gameId, id);
  };
}

/** What the SDK context reads besides inputs: evidence of the Job's game, through the images service. */
type EvidenceReader = ImagesPort["readEvidence"];
type AudioEvidenceReader = AudioPort["readEvidence"];
interface EvidenceReaders {
  readonly image: EvidenceReader;
  readonly audio: AudioEvidenceReader;
  /** The audio model problems of a request against the pairs a tree froze (`audioModelProblems`). */
  readonly audioProblems: AudioPort["modelProblems"];
}

function gameContext<P>(ctx: ComputingContext<P>, read: InputReader, readers: EvidenceReaders): GameContext<P> {
  const gameId = ctx.game_id;
  return {
    job_id: ctx.job_id,
    params: ctx.params,
    readInput: async (role, index) => {
      const item = await infrastructureCall(() => read(role, index));
      if (item === null) throw new Error(`readInput(${role}${index === undefined ? "" : `, ${index}`}): not bound`);
      return item;
    },
    readOptionalInput: (role, index) => infrastructureCall(() => read(role, index)),
    // Missing evidence (cleaned up after the retention setting, ADR-0018 §2, §4) ends the Job with EVIDENCE_EXPIRED, not retried.
    readEvidence: async (id) => {
      if (gameId === null) throw new Error(`readEvidence(${id}): a game Job runs without a game`);
      const evidence = await infrastructureCall(() => readers.image(gameId, id));
      return { id: evidence.id, media_type: evidence.media_type, content: evidence.content };
    },
    readAudioEvidence: async (id) => {
      if (gameId === null) throw new Error(`readAudioEvidence(${id}): a game Job runs without a game`);
      const evidence = await infrastructureCall(() => readers.audio(gameId, id));
      return { id: evidence.id, media_type: evidence.media_type, content: evidence.content };
    },
    compute: (task, input) => ctx.compute(task, input),
    progress: (done, total) => ctx.progress(done, total),
    now: () => ctx.now(),
    seed: () => ctx.seed(),
    fail: (code, detail) => {
      throw gameFailure(code, detail);
    },
    log: {
      info: (event, fields) => ctx.log.info({ event, ...fields }, event),
      warn: (event, fields) => ctx.log.warn({ event, ...fields }, event),
      error: (event, fields) => ctx.log.error({ event, ...fields }, event),
    },
  };
}

/**
 * Failure codes of a paid child after which the orchestration buys nothing more (ADR-0019 §4, requirement
 * C-images-03 「停止购买」): its spending is unknown, or the purchase breaker refused it.
 */
const PURCHASE_STOPPERS: ReadonlySet<string> = new Set([
  "COST_UNKNOWN",
  "IMAGE_PURCHASE_HALTED",
  "AUDIO_PURCHASE_HALTED",
]);

/**
 * The game's orchestration context. Stop buying: once waiting returned a paid child (`paid` types, `images.generate`
 * and `audio.generate` among them) that failed with a stopper code, submitting another paid child ends the Job with
 * IMAGE_PURCHASE_HALTED (AUDIO_PURCHASE_HALTED for an `audio.generate` child) instead (nothing is submitted). Replay-safe: the state is rebuilt from the same submissions and the same awaited
 * outcomes (a checkpoint) on every replay.
 */
function orchestrationContext<P>(
  ctx: OrchestrationContext<P>,
  read: InputReader,
  readers: EvidenceReaders,
  paid: ReadonlySet<string>,
): GameOrchestrationContext<P> {
  const typeOf = new Map<string, string>();
  let stopped: { readonly callKey: string; readonly code: string } | null = null;
  return {
    ...gameContext(ctx, read, readers),
    audioModelProblems: (needs, model) => {
      const frozen = ctx.basis[AUDIO_PROVIDER_BASIS_KEY] as FrozenAudio | undefined;
      if (frozen === undefined)
        throw new Error(
          "audioModelProblems: no frozen audio provider in the basis (the type must reach audio.generate)",
        );
      return readers.audioProblems(frozen, needs, model).map((problem) => problem.message);
    },
    step: (name, work) => ctx.step(name, () => work()),
    submitChild: async (callKey, type, params, options) => {
      if (stopped !== null && paid.has(type))
        throw new AppError(type === AUDIO_GENERATE_JOB_TYPE ? "AUDIO_PURCHASE_HALTED" : "IMAGE_PURCHASE_HALTED", {
          detail: `${stopped.callKey} 以 ${stopped.code} 结束，不再提交付费子 ${callKey}`,
        });
      typeOf.set(callKey, type);
      await ctx.submitChild(callKey, type, params, options);
    },
    awaitChildren: async (callKeys) => {
      const outcome = await ctx.awaitChildren(callKeys);
      for (const callKey of callKeys) {
        const child = outcome.children[callKey];
        if (stopped === null && child !== undefined && child.state === "FAILED" && PURCHASE_STOPPERS.has(child.code))
          if (paid.has(typeOf.get(callKey) ?? "")) stopped = { callKey, code: child.code };
      }
      return outcome;
    },
  };
}

/**
 * The error that ends a Job with a code game code chose (`ctx.fail`, a thrown `GameFailure`). The engine's own codes
 * (timeout, lost, result invalid, ...) are the engine's to write: using one is a programming error of the game, which
 * ends as JOB_EXECUTION_ERROR (ADR-0014 §5).
 */
function gameFailure(code: string, detail: string | undefined): Error {
  if (ENGINE_ONLY_CODES.has(code))
    return new Error(`code ${code} is reserved for the engine and cannot be used by a game`);
  return new AppError(code, detail === undefined ? {} : { detail });
}

/** A `GameFailure` thrown by game code ends the Job with its declared code, like `ctx.fail`. */
async function asGameRun<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isGameFailure(error)) throw error;
    throw gameFailure(error.code, error.detail);
  }
}

/** The fields every adapted type copies from its declaration. */
function common(declaration: AnyJobDeclaration) {
  return {
    type: declaration.type,
    title: declaration.title,
    description: declaration.description,
    visibility: declaration.visibility ?? "PUBLIC",
    paid: declaration.paid ?? false,
    ...(declaration.timeout_ms === undefined ? {} : { timeout_ms: declaration.timeout_ms }),
    ...(declaration.steps === undefined
      ? {}
      : { steps: declaration.steps.map((s) => ({ key: s.key, title: s.title })) }),
  } as const;
}

/** Codes every game type may end with besides its own: evidence that is gone (`readEvidence`, ADR-0018 §2). */
const GAME_CODES = ["EVIDENCE_EXPIRED"];
/**
 * Codes an orchestrated game type may end with besides those: it stopped buying (`orchestrationContext`), or an
 * `images.generate` child was refused at its admission or could not read a reference (ADR-0042 §6).
 */
const ORCHESTRATION_CODES = [
  ...GAME_CODES,
  "IMAGE_PURCHASE_HALTED",
  "AUDIO_PURCHASE_HALTED",
  "AUDIO_MODEL_UNSUPPORTED",
  "AUDIO_PROMPT_TOO_LONG",
  "AUDIO_PROVIDER_NOT_SET",
  "IMAGE_MODEL_UNSUPPORTED",
  "IMAGE_REFERENCE_NOT_GRANTED",
  "IMAGE_REFERENCE_MEDIA_TYPE",
  "IMAGE_REFERENCE_MISSING",
];

/** The child types that may cost money: `images.generate`, `audio.generate` and the game's types declared `paid`. */
function paidTypes(game: GameDeclaration): ReadonlySet<string> {
  return new Set([
    IMAGES_GENERATE_JOB_TYPE,
    AUDIO_GENERATE_JOB_TYPE,
    ...game.jobs.filter((j) => j.paid === true).map((j) => j.type),
  ]);
}

/** The admission hook of a game type: binds the items and evidence its parameters reference. */
function refsAdmit(
  deps: ProductionDeps,
  game: GameDeclaration,
  schema: Record<string, unknown>,
  outputTypes: string[],
) {
  return async (tx: Tx, request: AdmitRequest<Params>): Promise<AdmitDecision> => {
    const gameId = sameGame(game, request.game_id);
    return {
      basis: { output_types: outputTypes },
      inputs: await lockRefs(tx, deps, gameId, refsIn(schema, request.params), (r) => `/params${r.pointer}`),
    };
  };
}

/** Codes a production may end with besides the game's: invalid output and what creating its items may refuse. */
const PRODUCTION_CODES = [
  "PRODUCTION_OUTPUT_INVALID",
  "PRODUCT_FROZEN",
  "ITEM_ATTRIBUTE_INVALID",
  "MEDIA_TYPE_NOT_ALLOWED",
  "ITEM_CONTENT_MISSING",
  "ITEM_DELETED",
  "ITEM_NOT_APPROVED",
];

const unique = (codes: readonly string[]) => [...new Set(codes)];

function sameGame(game: GameDeclaration, gameId: string | null): string {
  if (gameId !== game.id) throw new Error(`A Job of game ${game.id} was admitted under ${gameId ?? "the platform"}`);
  return game.id;
}

type Params = Record<string, unknown>;

function productionType(deps: ProductionDeps, game: GameDeclaration, declaration: ProductionJobDeclaration) {
  const product = game.products.find((p) => p.id === declaration.product) as ProductDeclaration;
  const fromRender = declaration.model_render_source === true;
  const builder = declaration.model_builder;
  const bake = builder?.bake;
  const series = builder?.series;
  const executor = series ? deps.builders?.get(builder.source_sha256) : bake ? deps.bake : deps.blender;
  const model = game.products.find((p) => p.id === "model_asset");
  if (builder !== undefined) {
    const target =
      bake || series
        ? model &&
          product.media.content.includes("image/png") &&
          !declaration.inputs?.length &&
          product.sources?.some((s) => s.role === "model" && s.product === model.id && s.production_only && !s.many)
        : product.id === "model_asset";
    if (
      declaration.execution !== "LEAF" ||
      declaration.max_items !== (series?.operations.length ?? 1) ||
      (series && declaration.preferences) ||
      !target ||
      fromRender
    )
      throw new Error(`Invalid model builder declaration: ${declaration.type}`);
    validateBuilder(game.id, builder);
  }
  if (
    fromRender &&
    (declaration.execution !== "LEAF" || declaration.max_items !== 1 || !declaration.inputs?.includes("model"))
  )
    throw new Error(`Invalid model render source declaration: ${declaration.type}`);
  const roles = (declaration.inputs ?? []).map((role) => ({
    role,
    many: product.sources?.find((s) => s.role === role)?.many !== undefined,
  }));
  const params = productionParams(declaration, game.products);
  const schema = jsonSchemaOf(params, "input");
  const attached = attachedInputRoles(game.products, params);
  const referenceRoles = referenceRolesOf(game, declaration);
  const recommend = declaration.recommend ?? (declaration.preferences === undefined ? 0 : 1);
  const preferenceOf = (id: unknown) => (id === undefined ? undefined : game.preferences?.find((p) => p.id === id));
  const store = (output: ProductionOutput) =>
    storeOutput(deps, product, declaration.max_items, deps.items.contentMaxBytes(game.id, product.id), output);
  const evidence: EvidenceReaders = {
    image: (gameId, id) => deps.images.readEvidence(gameId, id),
    audio: (gameId, id) => deps.audio.readEvidence(gameId, id),
    audioProblems: (frozen, needs, model) => deps.audio.modelProblems(frozen, needs, model),
  };
  const admit = async (tx: Tx, request: AdmitRequest<Params>): Promise<AdmitDecision> => {
    const gameId = sameGame(game, request.game_id);
    if (bake || series) await deps.games.lockProducts(tx, game.id, ["model_asset", product.id].sort());
    else await requireProduct(tx, deps, game, declaration.product);
    const refs = await lockRefs(tx, deps, gameId, refsIn(schema, request.params), (r) => `/params${r.pointer}`);
    const extra = await attachInputs(tx, deps, gameId, attached, request.params);
    const inputs = [...refs, ...extra.inputs];
    const inherited = request.parent?.basis ?? null;
    const grants = mergeGrants(
      await specifiedReferences(tx, deps, gameId, referenceRoles, request.params),
      extra.grants,
    );
    const granted = await grantReferences(
      tx,
      deps,
      gameId,
      grants,
      grants.length,
      inherited,
      consumerOf(game, declaration.type),
    );
    const target = request.params.target_grade as string | undefined;
    const basis =
      builder !== undefined
        ? { ...granted, model_build: freezeBuild(executor, game.id, builder, request.params) }
        : fromRender
          ? {
              ...granted,
              model_render_source: await bindModelRender(
                tx,
                deps,
                game.id,
                String(request.params.model),
                String(request.params.render_id),
              ),
            }
          : granted;
    const frozen = { ...basis, output_types: jobProductIds(game, declaration) };
    if (target === undefined) return { inputs, basis: frozen };
    const snapshot = await freezeGrade(
      tx,
      deps,
      gameId,
      declaration.product,
      target,
      request.parent?.basis ?? null,
      "/params/target_grade",
    );
    return { inputs, basis: { ...frozen, [GRADE_LADDER]: snapshot } };
  };
  const commit = async (tx: Tx, success: SuccessInput<Params, BuildOutput>) => {
    if (builder !== undefined)
      checkBuildEnvironment(executor, game.id, builder, success.params, success.basis.model_build);
    if (fromRender) {
      const record = await bindModelRender(
        tx,
        deps,
        game.id,
        String(success.params.model),
        String(success.params.render_id),
      );
      if (
        !isDeepStrictEqual(record, success.basis.model_render_source) ||
        success.result.items[0]?.attributes.render_id !== record.render_id ||
        success.result.items[0]?.content.sha256 !== record.content_sha256
      )
        throw new AppError("PRODUCTION_OUTPUT_INVALID", { detail: "产件与绑定渲染图不一致" });
    }
    const input = {
      job_id: success.job_id,
      game_id: game.id,
      product_id: declaration.product,
      inputs: bindings(roles, success.params),
      preference: preferenceOf(success.params.preference),
      recommend,
      target_grade: success.params.target_grade as string | undefined,
      basis: success.basis,
      stored: success.result,
    };
    if (!builder) return commitProduction(tx, deps, input);
    if (!executor) throw Error("Missing builder executor");
    return bake || series
      ? commitBake(tx, deps, input, success.result, builder, executor.imageId)
      : commitModel(tx, deps, input, success.result, executor.imageId);
  };
  const base = {
    ...common(declaration),
    kind: "PRODUCTION",
    params,
    result: PRODUCTION_RESULT,
    admit,
    commit,
  } as const;
  const errorsWith = (extra: readonly string[]) =>
    unique([...(declaration.errors ?? []), ...PRODUCTION_CODES, ...extra]);
  const readerOf = (p: Params) => inputReader(deps, game.id, bindings(roles, p), attached, p);
  if (declaration.execution === "LEAF") {
    const execute = declaration.execute;
    return defineJob({
      ...base,
      errors: errorsWith([
        ...GAME_CODES,
        ...(fromRender || builder !== undefined ? ["PRODUCTION_RENDER_FAILED"] : []),
        ...(builder !== undefined ? ["PRODUCTION_BUILDER_IMAGE_INVALID", "PRODUCTION_BUILDER_UNAVAILABLE"] : []),
      ]),
      execution: "LEAF",
      queue: builder === undefined ? (declaration.queue ?? DEFAULT_QUEUE.name) : MODEL_RENDER_QUEUE.name,
      ...(builder === undefined
        ? {}
        : {
            timeout_ms: 160000 * (1 + (series?.operations.length ?? 0)),
            // 受理指纹用于在重试前拒绝换包或换镜像。建模调用或产件语义变化时同步升版。
            codeVersion: JSON.stringify([
              series
                ? ["model-series/1", ...series.operations]
                : bake
                  ? `model-bake/2/${bake.operation}`
                  : "model-build/2",
              builder.id,
              builder.version,
              builder.source_sha256,
              executor?.imageId,
            ]),
          }),
      ...(declaration.retry === undefined ? {} : { retry: declaration.retry }),
      execute: async (ctx, p: Params): Promise<StoredOutput> => {
        const context = gameContext(ctx, readerOf(p), evidence);
        if (builder !== undefined) {
          checkBuildEnvironment(executor, game.id, builder, p, ctx.basis.model_build);
          if (!executor) throw Error("Missing configured Blender executor");
          await inspectBuildImage(executor, builder, ctx.signal);
          const build = () => buildModel(executor, game.id, builder, p, ctx.basis.model_build, ctx.signal);
          if (series && model && executor) {
            const bytes = await build();
            const images = await bakeSeries(executor, game.id, builder, bytes, p, ctx.signal);
            const output = await asGameRun(() =>
              execute(
                {
                  ...context,
                  modelSeries: images.map(({ operation, png, width, height }) => ({ operation, png, width, height })),
                },
                p as never,
              ),
            );
            ctx.signal.throwIfAborted();
            return storeSeries(deps, game.id, model, series, p, bytes, images, await store(output));
          }
          if (bake && model && executor) {
            const pair = splitBake(await build(), executor.imageId);
            const output = await asGameRun(() =>
              execute({ ...context, readModelRender: async () => pair.render }, p as never),
            );
            ctx.signal.throwIfAborted();
            return storeBake(deps, game.id, model, bake, p, pair, await store(output));
          }
          const output = await asGameRun(() => execute({ ...context, buildModel: build }, p as never));
          ctx.signal.throwIfAborted();
          const stored = await store(output);
          const file = output.items[0];
          if (!executor || !file) throw Error("Missing validated model");
          return storePreview(deps, executor, stored, file.content.bytes, ctx.signal, ctx.now().toISOString());
        }
        if (!fromRender) return store(await asGameRun(() => execute(context, p as never)));
        const read = () =>
          readModelRender(deps, game.id, String(p.model), String(p.render_id), ctx.basis.model_render_source);
        const output = await asGameRun(() => execute({ ...context, readModelRender: read }, p as never));
        ctx.signal.throwIfAborted();
        return store(output);
      },
    });
  }
  const run = declaration.run;
  const paid = paidTypes(game);
  return defineJob({
    ...base,
    errors: errorsWith(ORCHESTRATION_CODES),
    execution: "ORCHESTRATED",
    queue: declaration.queue ?? ORCHESTRATION_QUEUE.name,
    childTypes: declaration.child_types,
    run: async (ctx, p: Params): Promise<StoredOutput> => {
      const output = await asGameRun(() => run(orchestrationContext(ctx, readerOf(p), evidence, paid), p as never));
      // Bytes never enter a checkpoint: the files are written in one step that records only their references.
      return ctx.step("production.store", async (signal, compute) => {
        const produced = typeof output === "function" ? await asGameRun(() => output(compute)) : output;
        signal.throwIfAborted();
        return store(produced);
      });
    },
  });
}

/** The failure of a batch with failed entries: one entry's own code when it cannot be retried, else the batch code. */
function batchFailure(failed: readonly { key: string; code: string; retryable: boolean }[]): AppError {
  // 可重试性取自条目的失败记录，不读错误码的注册默认值（ADR-0015 §4）：不可重试的条目失败不能经批量变回可重试。
  const final = failed.find((f) => !f.retryable);
  const detail = failed.map((f) => `${f.key} ${f.code}`).join("；");
  return final === undefined
    ? new AppFailure("JOB_BATCH_ENTRY_FAILED", true, { detail })
    : new AppFailure(final.code, false, { detail: `${final.key}；${detail}` });
}

/** Entry failures that leave spending unknown: a ranking batch fails on them too, they must not hide in a success. */
const COST_UNCERTAIN: ReadonlySet<string> = new Set(["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"]);

/** Input roles of a production whose source declaration is `reference` (specified references, ADR-0042 §6). */
function referenceRolesOf(game: GameDeclaration, declaration: ProductionJobDeclaration): string[] {
  const product = game.products.find((p) => p.id === declaration.product);
  return (declaration.inputs ?? []).filter(
    (role) => product?.sources?.find((s) => s.role === role)?.reference === true,
  );
}

function batchType(deps: ProductionDeps, game: GameDeclaration, declaration: BatchJobDeclaration) {
  const entry = game.jobs.find((j) => j.type === declaration.entry_type) as ProductionJobDeclaration;
  const rankingOf = (p: Params): BatchRanking | null => {
    if (declaration.ranking === undefined) return null;
    const preference = game.preferences?.find((x) => x.id === p.preference);
    if (preference === undefined)
      throw new Error(`Batch ${declaration.type} has no preference ${String(p.preference)}`);
    return { preference, recommend: p.recommend as number };
  };
  const entryType = productionType(deps, game, entry);
  const entryParams = productionParams(entry, game.products);
  const entrySchema = jsonSchemaOf(entryParams, "input");
  const params = batchParams(declaration, entry, game.products);
  const batchSchema = jsonSchemaOf(params, "input");
  const entryAttached = attachedInputRoles(game.products, entryParams);
  const entryReferenceRoles = referenceRolesOf(game, entry);
  return defineJob({
    ...common(declaration),
    kind: "BATCH",
    execution: "ORCHESTRATED",
    params,
    result: BATCH_RESULT,
    errors: unique([...(declaration.errors ?? []), ...entryType.errors, "JOB_BATCH_ENTRY_FAILED"]),
    queue: declaration.queue ?? BATCH_QUEUE.name,
    childTypes: [entry.type],
    async admit(tx, request) {
      const gameId = sameGame(game, request.game_id);
      await requireProduct(tx, deps, game, entry.product);
      const plan = planEntries(declaration, entryParams, request.params as Params);
      // Every planned input (items and evidence) is locked and bound to the batch: none can be deleted while it runs.
      const inputs = await lockRefs(
        tx,
        deps,
        gameId,
        plannedRefs(batchSchema, request.params, entrySchema, plan),
        (r) => `/params${r.pointer}`,
      );
      // Each entry's attached inputs are bound to the batch too; the batch grants all their digests at once.
      const attached = [];
      const perEntry: ReturnType<typeof mergeGrants>[] = [];
      for (const entryParamsValue of plan) {
        const one = await attachInputs(tx, deps, gameId, entryAttached, entryParamsValue);
        attached.push(one);
        perEntry.push(
          mergeGrants(await specifiedReferences(tx, deps, gameId, entryReferenceRoles, entryParamsValue), one.grants),
        );
      }
      const grants = mergeGrants(...perEntry);
      const largest = Math.max(0, ...perEntry.map((g) => g.length));
      const granted = await grantReferences(
        tx,
        deps,
        gameId,
        grants,
        largest,
        request.parent?.basis ?? null,
        consumerOf(game, declaration.type),
      );
      const target = (request.params as Params).target_grade as string | undefined;
      const grade =
        target === undefined
          ? {}
          : {
              [GRADE_LADDER]: await freezeGrade(
                tx,
                deps,
                gameId,
                entry.product,
                target,
                request.parent?.basis ?? null,
                "/params/target_grade",
              ),
            };
      return {
        inputs: [...inputs, ...attached.flatMap((a) => a.inputs)],
        basis: { [BATCH_PLAN]: plan, ...grade, ...granted, output_types: jobProductIds(game, declaration) },
      };
    },
    async run(ctx): Promise<BatchRun> {
      const plan = ctx.basis[BATCH_PLAN] as Params[] | undefined;
      if (plan === undefined) throw new Error(`Batch ${ctx.job_id} has no frozen plan`);
      const keys = plan.map((_, index) => `entry:${index}`);
      // Optional children: one failing entry does not cancel the others (ADR-0015 §7).
      for (const [index, params] of plan.entries())
        await ctx.submitChild(keys[index] as string, entry.type, params, { required: false });
      const { children } = await ctx.awaitChildren(keys);
      const outcomes = keys.map((key) => {
        const outcome = children[key];
        if (outcome === undefined) throw new Error(`awaitChildren returned no outcome for ${key}`);
        return { key, outcome };
      });
      const failed = outcomes.flatMap(({ key, outcome }) =>
        outcome.state === "SUCCEEDED" ? [] : [{ key, code: outcome.code, retryable: outcome.retryable }],
      );
      // A ranking batch tolerates failed entries while one succeeded, unless spending became unknown (ADR-0015 §7).
      if (
        failed.length > 0 &&
        (declaration.ranking === undefined ||
          failed.length === keys.length ||
          failed.some((f) => COST_UNCERTAIN.has(f.code)))
      )
        throw batchFailure(failed);
      const succeeded = outcomes.flatMap(({ outcome }, index) =>
        outcome.state === "SUCCEEDED" ? [{ index, items: PRODUCTION_RESULT.parse(outcome.result).items }] : [],
      );
      return {
        entries: outcomes.map(({ key, outcome }, index) => ({
          index,
          call_key: key,
          job_id: outcome.job_id,
          state: outcome.state,
          code: outcome.state === "SUCCEEDED" ? null : outcome.code,
        })),
        selected: select(succeeded, declaration.select),
      };
    },
    commit: (tx, success) => commitBatch(tx, deps, game.id, success.result, rankingOf(success.params)),
  });
}

function plainOrComposite(deps: ProductionDeps, game: GameDeclaration, declaration: AnyJobDeclaration): AnyJobType {
  if (declaration.kind === "PRODUCTION" || declaration.kind === "BATCH")
    throw new Error(`${declaration.type} is not a plain or composite type`);
  const params = declaration.params;
  const roles = declaration.kind === "COMPOSITE" ? compositeInputRoles(params) : [];
  const base = {
    ...common(declaration),
    kind: declaration.kind,
    result: declaration.result,
    admit: refsAdmit(deps, game, jsonSchemaOf(params, "input"), jobProductIds(game, declaration)),
  };
  const errorsWith = (extra: readonly string[]) => unique([...(declaration.errors ?? []), ...extra]);
  const evidence: EvidenceReaders = {
    image: (gameId, id) => deps.images.readEvidence(gameId, id),
    audio: (gameId, id) => deps.audio.readEvidence(gameId, id),
    audioProblems: (frozen, needs, model) => deps.audio.modelProblems(frozen, needs, model),
  };
  if (declaration.execution === "LEAF") {
    const execute = declaration.execute;
    return defineJob({
      ...base,
      execution: "LEAF",
      params,
      errors: errorsWith(GAME_CODES),
      queue: declaration.queue ?? DEFAULT_QUEUE.name,
      ...(declaration.retry === undefined ? {} : { retry: declaration.retry }),
      execute: (ctx, p) => asGameRun(() => execute(gameContext(ctx, noInputs, evidence), p)),
    });
  }
  const run = declaration.run;
  const paid = paidTypes(game);
  // 等待普通编排的复合父任务与批量共用上层队列。完整后代闭包仍由引擎检查。
  const nested =
    declaration.kind === "COMPOSITE" &&
    game.jobs.some(
      (child) =>
        declaration.child_types.includes(child.type) &&
        child.kind !== "BATCH" &&
        child.execution === "ORCHESTRATED" &&
        !child.queue,
    );
  return defineJob({
    ...base,
    execution: "ORCHESTRATED",
    params,
    errors: errorsWith(ORCHESTRATION_CODES),
    queue: declaration.queue ?? (nested ? BATCH_QUEUE.name : ORCHESTRATION_QUEUE.name),
    childTypes: declaration.child_types,
    run: (ctx, p) =>
      asGameRun(() =>
        run(
          orchestrationContext(
            ctx,
            declaration.kind === "COMPOSITE" ? inputReader(deps, game.id, bindings(roles, p)) : noInputs,
            evidence,
            paid,
          ),
          p,
        ),
      ),
  });
}

function adapt(deps: ProductionDeps, game: GameDeclaration, declaration: AnyJobDeclaration): AnyJobType {
  switch (declaration.kind) {
    case "PRODUCTION":
      return productionType(deps, game, declaration) as AnyJobType;
    case "BATCH":
      return batchType(deps, game, declaration) as AnyJobType;
    default:
      return plainOrComposite(deps, game, declaration);
  }
}

/** Every game's Job types as engine types, in game then declaration order (assembly validated the declarations). */
export function gameJobTypes(deps: ProductionDeps): AnyJobType[] {
  return deps.registry.games.flatMap((game) => game.jobs.map((declaration) => adapt(deps, game, declaration)));
}
