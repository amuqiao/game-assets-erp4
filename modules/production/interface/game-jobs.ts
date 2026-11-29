// Game Job declarations (ADR-0027) as engine types (ADR-0014 §2), built once at assembly. Game code sees only the SDK's
// `GameContext` / `OrchestrationContext`; the engine's contexts stay in the platform. Production types get the
// admission hook (lock inputs, freeze the target grade's ladder), a step that writes files and returns references, and
// the success hook (create items, rank, judge `matched`); batches freeze their plan, run one optional production child
// per entry and register the selection; composite and plain types only run the game's code.
import {
  type AdmitDecision,
  type AdmitRequest,
  type AnyJobType,
  DEFAULT_QUEUE,
  defineJob,
  type JobContext,
  type LeafContext,
  ORCHESTRATION_QUEUE,
  type OrchestrationContext,
  type SuccessInput,
} from "@erp4/jobs";
import { AppError, type Tx } from "@erp4/platform";
import {
  type AnyJobDeclaration,
  type BatchJobDeclaration,
  type GameContext,
  type GameDeclaration,
  type OrchestrationContext as GameOrchestrationContext,
  type InputItem,
  isGameFailure,
  jsonSchemaOf,
  type ProductDeclaration,
  type ProductionJobDeclaration,
  type ProductionOutput,
} from "@erp4/sdk";
import { freezeGrade, lockItemRefs, requireProduct } from "../application/admit.ts";
import { type BatchRun, commitBatch, commitProduction } from "../application/commit.ts";
import { planEntries } from "../application/plan.ts";
import { BATCH_PLAN, GRADE_LADDER, type ProductionDeps } from "../application/ports.ts";
import { readInputItem } from "../application/read-input.ts";
import { type StoredOutput, storeOutput } from "../application/store-output.ts";
import { BATCH_RESULT, batchParams, PRODUCTION_RESULT, productionParams } from "../contract/shapes.ts";
import { bindings, boundId, type RoleBinding } from "../domain/inputs.ts";
import { refsIn } from "../domain/refs.ts";
import { select } from "../domain/selection.ts";

/** What both engine contexts offer game code (leaf and orchestration). */
type ComputingContext<P> = JobContext<P> & Pick<LeafContext<P>, "compute">;

/** Reads the item bound at `role[index]`, or null when nothing is bound there. */
type InputReader = (role: string, index: number | undefined) => Promise<InputItem | null>;

const noInputs: InputReader = async (role) => {
  throw new Error(`"${role}" is not an input role: this Job type reads no inputs`);
};

function inputReader(deps: ProductionDeps, gameId: string, roles: readonly RoleBinding[]): InputReader {
  return async (role, index) => {
    const id = boundId(roles, role, index);
    return id === undefined ? null : readInputItem(deps, gameId, id);
  };
}

function gameContext<P>(ctx: ComputingContext<P>, read: InputReader): GameContext<P> {
  return {
    job_id: ctx.job_id,
    params: ctx.params,
    readInput: async (role, index) => {
      const item = await read(role, index);
      if (item === null) throw new Error(`readInput(${role}${index === undefined ? "" : `, ${index}`}): not bound`);
      return item;
    },
    readOptionalInput: (role, index) => read(role, index),
    readEvidence: async (id) => {
      throw new Error(`readEvidence(${id}): evidence needs the images module (M4)`);
    },
    compute: (task, input) => ctx.compute(task, input),
    progress: (done, total) => ctx.progress(done, total),
    now: () => ctx.now(),
    seed: () => ctx.seed(),
    fail: (code, detail) => {
      throw new AppError(code, detail === undefined ? {} : { detail });
    },
    log: {
      info: (event, fields) => ctx.log.info({ event, ...fields }, event),
      warn: (event, fields) => ctx.log.warn({ event, ...fields }, event),
      error: (event, fields) => ctx.log.error({ event, ...fields }, event),
    },
  };
}

function orchestrationContext<P>(ctx: OrchestrationContext<P>, read: InputReader): GameOrchestrationContext<P> {
  return {
    ...gameContext(ctx, read),
    step: (name, work) => ctx.step(name, () => work()),
    submitChild: (callKey, type, params, options) => ctx.submitChild(callKey, type, params, options),
    awaitChildren: (callKeys) => ctx.awaitChildren(callKeys),
  };
}

/** A `GameFailure` thrown by game code ends the Job with its declared code, like `ctx.fail`. */
async function asGameRun<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isGameFailure(error)) throw error;
    throw new AppError(error.code, error.detail === undefined ? {} : { detail: error.detail });
  }
}

/** The fields every adapted type copies from its declaration. */
function common(declaration: AnyJobDeclaration) {
  return {
    type: declaration.type,
    title: declaration.title,
    description: declaration.description,
    visibility: declaration.visibility ?? "PUBLIC",
    ...(declaration.timeout_ms === undefined ? {} : { timeout_ms: declaration.timeout_ms }),
  } as const;
}

/** Codes a production may end with besides the game's: invalid output and what creating its items may refuse. */
const PRODUCTION_CODES = [
  "PRODUCTION_OUTPUT_INVALID",
  "PRODUCT_DEACTIVATED",
  "ITEM_ATTRIBUTE_INVALID",
  "MEDIA_TYPE_NOT_ALLOWED",
  "ITEM_CONTENT_MISSING",
  "ITEM_DELETED",
];

const unique = (codes: readonly string[]) => [...new Set(codes)];

function sameGame(game: GameDeclaration, gameId: string | null): string {
  if (gameId !== game.id) throw new Error(`A Job of game ${game.id} was admitted under ${gameId ?? "the platform"}`);
  return game.id;
}

type Params = Record<string, unknown>;

function productionType(deps: ProductionDeps, game: GameDeclaration, declaration: ProductionJobDeclaration) {
  const product = game.products.find((p) => p.id === declaration.product) as ProductDeclaration;
  const roles = (declaration.inputs ?? []).map((role) => ({
    role,
    many: product.sources?.find((s) => s.role === role)?.many !== undefined,
  }));
  const params = productionParams(declaration);
  const schema = jsonSchemaOf(params, "input");
  const recommend = declaration.recommend ?? (declaration.preferences === undefined ? 0 : 1);
  const preferenceOf = (id: unknown) => (id === undefined ? undefined : game.preferences?.find((p) => p.id === id));
  const store = (output: ProductionOutput) => storeOutput(deps, product, declaration.max_items, output);
  const admit = async (tx: Tx, request: AdmitRequest<Params>): Promise<AdmitDecision> => {
    const gameId = sameGame(game, request.game_id);
    requireProduct(game, declaration.product);
    const inputs = await lockItemRefs(tx, deps, gameId, refsIn(schema, request.params), (r) => `/params${r.pointer}`);
    const target = request.params.target_grade as string | undefined;
    if (target === undefined) return { inputs };
    const snapshot = await freezeGrade(
      tx,
      deps,
      gameId,
      declaration.product,
      target,
      request.parent?.basis ?? null,
      "/params/target_grade",
    );
    return { inputs, basis: { [GRADE_LADDER]: snapshot } };
  };
  const commit = (tx: Tx, success: SuccessInput<Params, StoredOutput>) =>
    commitProduction(tx, deps, {
      job_id: success.job_id,
      game_id: game.id,
      product_id: declaration.product,
      inputs: bindings(roles, success.params),
      preference: preferenceOf(success.params.preference),
      recommend,
      target_grade: success.params.target_grade as string | undefined,
      basis: success.basis,
      stored: success.result,
    });
  const base = {
    ...common(declaration),
    kind: "PRODUCTION",
    params,
    result: PRODUCTION_RESULT,
    errors: unique([...(declaration.errors ?? []), ...PRODUCTION_CODES]),
    admit,
    commit,
  } as const;
  const readerOf = (p: Params) => inputReader(deps, game.id, bindings(roles, p));
  if (declaration.execution === "LEAF") {
    const execute = declaration.execute;
    return defineJob({
      ...base,
      execution: "LEAF",
      queue: declaration.queue ?? DEFAULT_QUEUE.name,
      ...(declaration.retry === undefined ? {} : { retry: declaration.retry }),
      execute: async (ctx, p: Params): Promise<StoredOutput> =>
        store(await asGameRun(() => execute(gameContext(ctx, readerOf(p)), p as never))),
    });
  }
  const run = declaration.run;
  return defineJob({
    ...base,
    execution: "ORCHESTRATED",
    queue: declaration.queue ?? ORCHESTRATION_QUEUE.name,
    childTypes: declaration.child_types,
    run: async (ctx, p: Params): Promise<StoredOutput> => {
      const output = await asGameRun(() => run(orchestrationContext(ctx, readerOf(p)), p as never));
      // Bytes never enter a checkpoint: the files are written in one step that records only their references.
      return ctx.step("production.store", () => store(output));
    },
  });
}

/** The failure of a batch with failed entries: one entry's own code when it cannot be retried, else the batch code. */
function batchFailure(deps: ProductionDeps, failed: readonly { key: string; code: string }[]): AppError {
  const final = failed.find((f) => deps.registry.errors.get(f.code)?.retryable === false);
  const detail = failed.map((f) => `${f.key} ${f.code}`).join("；");
  return final === undefined
    ? new AppError("JOB_BATCH_ENTRY_FAILED", { detail })
    : new AppError(final.code, { detail: `${final.key}；${detail}` });
}

function batchType(deps: ProductionDeps, game: GameDeclaration, declaration: BatchJobDeclaration) {
  const entry = game.jobs.find((j) => j.type === declaration.entry_type) as ProductionJobDeclaration;
  const entryType = productionType(deps, game, entry);
  const entryParams = productionParams(entry);
  const entrySchema = jsonSchemaOf(entryParams, "input");
  return defineJob({
    ...common(declaration),
    kind: "BATCH",
    execution: "ORCHESTRATED",
    params: batchParams(declaration, entry),
    result: BATCH_RESULT,
    errors: unique([...(declaration.errors ?? []), ...entryType.errors, "JOB_BATCH_ENTRY_FAILED"]),
    queue: declaration.queue ?? ORCHESTRATION_QUEUE.name,
    childTypes: [entry.type],
    async admit(tx, request) {
      const gameId = sameGame(game, request.game_id);
      requireProduct(game, entry.product);
      const plan = planEntries(declaration, entryParams, request.params as Params);
      // Every planned input is locked and bound to the batch: none can be deleted while the batch runs.
      const inputs = await lockItemRefs(
        tx,
        deps,
        gameId,
        plan.flatMap((entryParamsValue) => refsIn(entrySchema, entryParamsValue)),
        () => "/params",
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
      return { inputs, basis: { [BATCH_PLAN]: plan, ...grade } };
    },
    async run(ctx): Promise<BatchRun> {
      const plan = ctx.basis[BATCH_PLAN] as Params[] | undefined;
      if (plan === undefined) throw new Error(`Batch ${ctx.job_id} has no frozen plan`);
      const keys = plan.map((_, index) => `entry:${index}`);
      // Optional children: one failing entry does not cancel the others (ADR-0015 §7).
      for (const [index, params] of plan.entries())
        await ctx.submitChild(keys[index] as string, entry.type, params, { required: false });
      const { children } = await ctx.awaitChildren(keys);
      const failed = keys.flatMap((key) => {
        const outcome = children[key];
        return outcome === undefined || outcome.state === "SUCCEEDED" ? [] : [{ key, code: outcome.code }];
      });
      if (failed.length > 0) throw batchFailure(deps, failed);
      const entries = keys.map((key, index) => {
        const outcome = children[key];
        if (outcome?.state !== "SUCCEEDED") throw new Error(`Entry ${key} did not succeed`);
        return { index, call_key: key, job_id: outcome.job_id, items: PRODUCTION_RESULT.parse(outcome.result).items };
      });
      return {
        entries: entries.map(({ index, call_key, job_id }) => ({ index, call_key, job_id, state: "SUCCEEDED" })),
        selected: select(entries, declaration.select),
      };
    },
    commit: (tx, success) => commitBatch(tx, deps, game.id, success.result),
  });
}

function plainOrComposite(declaration: AnyJobDeclaration): AnyJobType {
  if (declaration.kind === "PRODUCTION" || declaration.kind === "BATCH")
    throw new Error(`${declaration.type} is not a plain or composite type`);
  const base = { ...common(declaration), kind: declaration.kind, result: declaration.result };
  const params = declaration.params;
  const errors = declaration.errors ?? [];
  if (declaration.execution === "LEAF") {
    const execute = declaration.execute;
    return defineJob({
      ...base,
      execution: "LEAF",
      params,
      errors,
      queue: declaration.queue ?? DEFAULT_QUEUE.name,
      ...(declaration.retry === undefined ? {} : { retry: declaration.retry }),
      execute: (ctx, p) => asGameRun(() => execute(gameContext(ctx, noInputs), p)),
    });
  }
  const run = declaration.run;
  return defineJob({
    ...base,
    execution: "ORCHESTRATED",
    params,
    errors,
    queue: declaration.queue ?? ORCHESTRATION_QUEUE.name,
    childTypes: declaration.child_types,
    run: (ctx, p) => asGameRun(() => run(orchestrationContext(ctx, noInputs), p)),
  });
}

function adapt(deps: ProductionDeps, game: GameDeclaration, declaration: AnyJobDeclaration): AnyJobType {
  switch (declaration.kind) {
    case "PRODUCTION":
      return productionType(deps, game, declaration) as AnyJobType;
    case "BATCH":
      return batchType(deps, game, declaration) as AnyJobType;
    default:
      return plainOrComposite(declaration);
  }
}

/** Every game's Job types as engine types, in game then declaration order (assembly validated the declarations). */
export function gameJobTypes(deps: ProductionDeps): AnyJobType[] {
  return deps.registry.games.flatMap((game) => game.jobs.map((declaration) => adapt(deps, game, declaration)));
}
