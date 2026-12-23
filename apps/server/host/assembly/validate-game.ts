// One game's declarations (ADR-0027 §3): identity and error prefix, registry sizes, unique names, internal references,
// reserved parameter keys, parameter schemas that convert to JSON Schema, presets that fit their schemas, registries
// (factory-made, unique kinds).

import { errorDefinitionProblems } from "@erp4/platform";
import {
  type AnyJobDeclaration,
  BATCH_SELECTS,
  batchParams,
  type CurveDeclaration,
  GAME_JOB_KINDS,
  GAME_QUEUES,
  type GameDeclaration,
  gameErrorPrefix,
  isRegistry,
  JOB_EXECUTIONS,
  JOB_VISIBILITIES,
  jobNamespace,
  jsonSchemaOf,
  PLAYER_USES,
  productionParams,
  RECOMMEND_MAX,
  RESERVED_PARAM_KEYS,
  TOOL_EXTERNAL_NAME_MAX,
  toolExternalName,
  X_REF,
  z,
} from "@erp4/sdk";
import { CRON_5_FIELDS, isNonEmptyText, isPositiveInteger, JOB_TYPE, KEBAB, type Problems, SNAKE } from "./problems.ts";
import { nonStrictObjectPaths } from "./strict-schema.ts";
import { checkProducts } from "./validate-products.ts";
import { checkStudios } from "./validate-studios.ts";

const REGISTRY_MAX = 200;
const MAX_ITEMS = { min: 1, max: 20 };
const EXPORT_FORMAT = /^[a-z][a-z0-9-]*(\.[a-z0-9_-]+)*$/;
const PLAYER_ENTRY = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*\.html$/;

/** What a game is checked against: the platform and module names and codes known in phase 1. */
export interface GameCheckContext {
  readonly moduleNames: ReadonlySet<string>;
  readonly errorCodes: ReadonlySet<string>;
}

/** Every `x-ref` object in a JSON Schema. */
function refsIn(schema: unknown, found: { kind?: unknown; product?: unknown }[] = []): typeof found {
  if (Array.isArray(schema)) for (const entry of schema) refsIn(entry, found);
  else if (typeof schema === "object" && schema !== null) {
    for (const [key, value] of Object.entries(schema)) {
      if (key === X_REF && typeof value === "object" && value !== null) found.push(value as (typeof found)[number]);
      else refsIn(value, found);
    }
  }
  return found;
}

function checkSchema(
  problems: Problems,
  at: string,
  game: GameDeclaration,
  what: string,
  schema: z.ZodType,
  io: "input" | "output",
): Record<string, unknown> | undefined {
  let json: Record<string, unknown>;
  try {
    json = jsonSchemaOf(schema, io);
  } catch (error) {
    problems.add(
      at,
      `${what} cannot be expressed as JSON Schema (${error instanceof Error ? error.message : String(error)})`,
    );
    return undefined;
  }
  // 严格性按 input 模式查：output 模式下 zod 的普通 object 也带 additionalProperties:false，看不出区别。
  let strictness: Record<string, unknown>;
  try {
    strictness = io === "input" ? json : jsonSchemaOf(schema, "input");
  } catch (error) {
    problems.add(
      at,
      `${what} cannot be expressed as input JSON Schema (${error instanceof Error ? error.message : String(error)})`,
    );
    return json;
  }
  for (const path of nonStrictObjectPaths(strictness))
    problems.add(at, `${what} object at ${path} is not strict: write it with z.strictObject (ADR-0027 §7)`);
  for (const ref of refsIn(json)) {
    if (
      ref.kind !== "IMAGE_EVIDENCE" &&
      ref.kind !== "AUDIO_EVIDENCE" &&
      !game.products.some((p) => p.id === ref.product)
    )
      problems.add(at, `${what} references unknown product "${String(ref.product)}"`);
  }
  return json;
}

/**
 * The workbench shows game words, never keys (ADR-0011, ADR-0033): every top-level parameter has a title, and every
 * enum offers titled values (`choice()`); a plain `enum` has nowhere to put the titles.
 */
function checkParamWords(problems: Problems, at: string, params: Record<string, unknown>): void {
  const properties = (params.properties ?? {}) as Record<string, Record<string, unknown>>;
  for (const [name, schema] of Object.entries(properties)) {
    if (!isNonEmptyText(schema.title)) problems.add(at, `parameter "${name}" has no title`);
    walkEnums(schema, (where) =>
      problems.add(at, `parameter "${name}"${where}: enum values need titles (use choice())`),
    );
  }
}

function walkEnums(schema: unknown, report: (where: string) => void, where = ""): void {
  if (Array.isArray(schema)) {
    for (const entry of schema) walkEnums(entry, report, where);
    return;
  }
  if (typeof schema !== "object" || schema === null) return;
  const node = schema as Record<string, unknown>;
  if (Array.isArray(node.enum)) report(where);
  for (const key of ["anyOf", "oneOf"] as const) {
    const options = node[key];
    if (Array.isArray(options) && options.every((o) => typeof o === "object" && o !== null && "const" in o))
      if (options.some((o) => !isNonEmptyText((o as Record<string, unknown>).title))) report(where);
  }
  for (const [key, value] of Object.entries(node))
    if (key !== "enum") walkEnums(value, report, key === "items" ? `${where} items` : where);
}

function checkJob(problems: Problems, game: GameDeclaration, job: AnyJobDeclaration, context: GameCheckContext): void {
  const at = `game ${game.id} job "${job.type}"`;
  if (!JOB_TYPE.test(job.type)) problems.add(at, "type must be <namespace>.<name> in lower snake segments");
  else if (job.type.split(".")[0] !== jobNamespace(game.id))
    problems.add(at, `namespace must be the game's "${jobNamespace(game.id)}"`);
  if (!isNonEmptyText(job.title)) problems.add(at, "has no title");
  if (!isNonEmptyText(job.description)) problems.add(at, "has no description");
  if (!(GAME_JOB_KINDS as readonly string[]).includes(job.kind))
    problems.add(at, `kind must be one of ${GAME_JOB_KINDS.join(", ")}`);
  if (job.visibility !== undefined && !(JOB_VISIBILITIES as readonly string[]).includes(job.visibility))
    problems.add(at, `visibility must be one of ${JOB_VISIBILITIES.join(", ")}`);
  if (job.queue !== undefined && !(GAME_QUEUES as readonly string[]).includes(job.queue))
    problems.add(at, `queue must be one of ${GAME_QUEUES.join(", ")}`);
  if (job.timeout_ms !== undefined && !isPositiveInteger(job.timeout_ms))
    problems.add(at, "timeout_ms must be a positive integer");
  for (const code of job.errors ?? [])
    if (!context.errorCodes.has(code)) problems.add(at, `error code ${code} is not registered`);

  let paramsJson: Record<string, unknown> | undefined;
  if (!(job.params instanceof z.ZodObject)) problems.add(at, "params must be a zod object schema");
  else {
    for (const key of RESERVED_PARAM_KEYS)
      if (key in job.params.shape) problems.add(at, `parameter "${key}" is reserved by the platform`);
    paramsJson = checkSchema(problems, at, game, "params", job.params, "input");
    if (paramsJson !== undefined) checkParamWords(problems, at, paramsJson);
  }

  if (job.kind === "BATCH") {
    const entry = game.jobs.find((j) => j.type === job.entry_type);
    if (entry === undefined) problems.add(at, `entry_type "${job.entry_type}" is not a job of this game`);
    else if (entry.kind !== "PRODUCTION") problems.add(at, `entry_type "${job.entry_type}" is not a PRODUCTION job`);
    if (!(BATCH_SELECTS as readonly string[]).includes(job.select))
      problems.add(at, `select must be ${BATCH_SELECTS.join(" or ")}`);
    if (entry?.kind === "PRODUCTION" && job.select === "MATCHED") {
      const product = game.products.find((p) => p.id === entry.product);
      if (product !== undefined && (product.default_grades?.length ?? 0) === 0)
        problems.add(at, `MATCHED batch requires grading for product "${product.id}"`);
    }
    if (job.ranking !== undefined) checkRanking(problems, at, game, job, entry);
    if (typeof job.plan !== "function") problems.add(at, "plan must be a function");
    return;
  }

  if (!(JOB_EXECUTIONS as readonly string[]).includes(job.execution))
    problems.add(at, `execution must be ${JOB_EXECUTIONS.join(" or ")}`);
  else if (job.kind === "COMPOSITE" && job.execution !== "ORCHESTRATED")
    problems.add(at, "a COMPOSITE job orchestrates children, so execution must be ORCHESTRATED");
  else if (job.execution === "LEAF") {
    if (typeof job.execute !== "function") problems.add(at, "LEAF needs execute(ctx, params)");
    if (job.retry !== undefined) {
      if (!isPositiveInteger(job.retry.max) || !Number.isSafeInteger(job.retry.backoff_ms) || job.retry.backoff_ms < 0)
        problems.add(at, "retry needs max ≥ 1 and backoff_ms ≥ 0");
      for (const code of job.retry.on)
        if (!context.errorCodes.has(code)) problems.add(at, `retry.on code ${code} is not registered`);
    }
  } else {
    if (typeof job.run !== "function") problems.add(at, "ORCHESTRATED needs run(ctx, params)");
    if ("retry" in job) problems.add(at, "automatic retry is only for LEAF jobs");
    if (!Array.isArray(job.child_types)) problems.add(at, "ORCHESTRATED needs child_types (may be empty)");
    else {
      problems.duplicates(at, "child type", job.child_types, (t) => t);
      for (const child of job.child_types)
        if (!JOB_TYPE.test(child)) problems.add(at, `child type "${child}" must be <namespace>.<name>`);
    }
  }

  if (job.kind === "PRODUCTION") {
    const product = game.products.find((p) => p.id === job.product);
    if (product === undefined) problems.add(at, `product "${job.product}" is not a product of this game`);
    for (const role of job.inputs ?? []) {
      const source = product?.sources?.find((s) => s.role === role);
      if (product !== undefined && source === undefined)
        problems.add(at, `input "${role}" is not a source role of product ${job.product}`);
      else if (source !== undefined && paramsJson !== undefined) checkInputParam(problems, at, paramsJson, source);
    }
    if (!Number.isSafeInteger(job.max_items) || job.max_items < MAX_ITEMS.min || job.max_items > MAX_ITEMS.max)
      problems.add(at, `max_items must be ${MAX_ITEMS.min}–${MAX_ITEMS.max}`);
    if (
      job.recommend !== undefined &&
      (!Number.isSafeInteger(job.recommend) || job.recommend < 0 || job.recommend > job.max_items)
    )
      problems.add(at, "recommend must be 0–max_items");
    if (job.preferences !== undefined) checkPreferences(problems, at, game, "preferences", job.preferences);
  } else checkSchema(problems, at, game, "result", job.result, "output");
}

/** The preference list a type offers: non-empty, declared by the game, the default among them. */
function checkPreferences(
  problems: Problems,
  at: string,
  game: GameDeclaration,
  where: string,
  preferences: { readonly allowed: readonly string[]; readonly default: string },
): void {
  if (preferences.allowed.length === 0) problems.add(at, `${where}.allowed is empty`);
  for (const id of preferences.allowed)
    if (!game.preferences?.some((p) => p.id === id)) problems.add(at, `preference "${id}" is not declared`);
  if (!preferences.allowed.includes(preferences.default))
    problems.add(at, `default preference "${preferences.default}" is not in allowed`);
}

/**
 * A ranking batch (ADR-0015 §7): recommends 0–50 by default, offers declared preferences, selects ALL (the ranking is the
 * selection), and its entry type ranks nothing itself (no preference, `recommend` 0), so only the batch recommends.
 */
function checkRanking(
  problems: Problems,
  at: string,
  game: GameDeclaration,
  job: Extract<AnyJobDeclaration, { kind: "BATCH" }>,
  entry: AnyJobDeclaration | undefined,
): void {
  const ranking = job.ranking;
  if (ranking === undefined) return;
  if (!Number.isSafeInteger(ranking.recommend) || ranking.recommend < 0 || ranking.recommend > RECOMMEND_MAX)
    problems.add(at, `ranking.recommend must be 0–${RECOMMEND_MAX}`);
  checkPreferences(problems, at, game, "ranking.preferences", ranking.preferences);
  if (job.select !== "ALL") problems.add(at, "a ranking batch must select ALL");
  if (entry?.kind === "PRODUCTION" && (entry.preferences !== undefined || (entry.recommend ?? 0) !== 0))
    problems.add(at, `entry_type "${entry.type}" of a ranking batch must declare no preferences and recommend 0`);
}

/**
 * An input role is the top-level parameter of the same name (ADR-0025 §1): an item reference of the source's product
 * for a single role, an array of them for a many-role; required when the source is required.
 */
function checkInputParam(
  problems: Problems,
  at: string,
  paramsJson: Record<string, unknown>,
  source: { role: string; product: string; required: boolean; many?: { min: number; max: number } },
): void {
  const property = (paramsJson as { properties?: Record<string, unknown> }).properties?.[source.role];
  if (property === undefined) {
    problems.add(at, `input "${source.role}" needs a parameter "${source.role}"`);
    return;
  }
  const refOf = (schema: unknown) => (schema as { [X_REF]?: { kind?: unknown; product?: unknown } })?.[X_REF];
  const ref = source.many === undefined ? refOf(property) : refOf((property as { items?: unknown }).items);
  if (ref?.kind !== "ITEM" || ref.product !== source.product)
    problems.add(
      at,
      `parameter "${source.role}" must be ${source.many === undefined ? "itemRef" : "an array of itemRef"}("${source.product}")`,
    );
  const required = (paramsJson as { required?: string[] }).required ?? [];
  if (source.required && !required.includes(source.role))
    problems.add(at, `parameter "${source.role}" must be required: the source role is required`);
}

/**
 * Presets (ADR-0025 §4): parameters checked against what the type accepts (a production type's own parameters plus
 * `preference` and `target_grade`); keys listed in `fill` may be missing; a batch preset must be complete; object
 * action types (platform modules only) can never be preset.
 */
function checkPresets(problems: Problems, game: GameDeclaration): void {
  for (const preset of game.presets ?? []) {
    const at = `game ${game.id} preset "${preset.key}"`;
    if (!SNAKE.test(preset.key)) problems.add(at, "key must be snake_case");
    if (!isNonEmptyText(preset.title)) problems.add(at, "has no title");
    const job = game.jobs.find((j) => j.type === preset.job_type);
    if (job === undefined) {
      problems.add(at, `job_type "${preset.job_type}" is not a job of this game`);
      continue;
    }
    if ((job.kind as string) === "OBJECT_ACTION") {
      problems.add(at, `job_type "${preset.job_type}" is an object action, which cannot be preset`);
      continue;
    }
    if (!(job.params instanceof z.ZodObject)) continue;
    const entry = job.kind === "BATCH" ? game.jobs.find((j) => j.type === job.entry_type) : undefined;
    const productId =
      job.kind === "PRODUCTION" ? job.product : entry?.kind === "PRODUCTION" ? entry.product : undefined;
    const product = game.products.find((p) => p.id === productId);
    if (productId !== undefined && product === undefined) continue;
    if (job.kind === "BATCH" && job.select === "MATCHED" && (product?.default_grades?.length ?? 0) === 0) continue;
    const schema =
      job.kind === "PRODUCTION"
        ? productionParams(job, game.products)
        : job.kind === "BATCH" && entry?.kind === "PRODUCTION"
          ? batchParams(job, entry, game.products)
          : job.params;
    const fill = preset.fill ?? [];
    if (job.kind === "BATCH" && fill.length > 0) problems.add(at, "a batch preset must be complete (no fill)");
    for (const key of fill) if (!(key in schema.shape)) problems.add(at, `fill key "${key}" is not a parameter`);
    const parsed = schema.safeParse(preset.params);
    if (parsed.success) continue;
    for (const issue of parsed.error.issues) {
      const top = issue.path[0];
      const missingFill =
        issue.code === "invalid_type" &&
        issue.path.length === 1 &&
        preset.params[top as string] === undefined &&
        fill.includes(top as string);
      if (!missingFill) problems.add(at, `params ${issue.path.join(".") || "(root)"}: ${issue.message}`);
    }
  }
}

const CURVE_KEY_MAX = 40;
const SCALAR_TYPES: ReadonlySet<string> = new Set(["STRING", "INTEGER", "DECIMAL", "BOOLEAN", "ENUM"]);
const NUMERIC_TYPES: ReadonlySet<string> = new Set(["INTEGER", "DECIMAL"]);

/**
 * The curves an allocator or exporter carries (ADR-0026 §4, ADR-0027 §3): a known product (one the allocator covers),
 * at least one row, row keys, grades among the product's `default_grades` (M5's GRADE_REFERENCED_BY_CURVE reads the
 * same metadata), equality on plain scalar attributes and ranges on numeric ones (the selectors push both to the
 * condition compiler, so they must mean there what they mean in `matchesRow`).
 */
function checkCurves(
  problems: Problems,
  at: string,
  game: GameDeclaration,
  curves: readonly CurveDeclaration[],
  covered?: readonly string[],
): void {
  for (const curve of curves) {
    const where = `curve of ${curve.product}`;
    const product = game.products.find((p) => p.id === curve.product);
    if (product === undefined) {
      problems.add(at, `${where} names unknown product "${curve.product}"`);
      continue;
    }
    if (covered !== undefined && !covered.includes(curve.product))
      problems.add(at, `${where} is for a product the allocator does not cover`);
    const rows = [...curve.initial, ...curve.cycle];
    if (rows.length === 0) problems.add(at, `${where} has no row`);
    const grades = new Set((product.default_grades ?? []).map((g) => g.id));
    const typeOf = (name: string) => product.attributes.find((a) => a.name === name)?.type;
    rows.forEach((row, index) => {
      const r = `${where} row ${index + 1}`;
      if (!isNonEmptyText(row.key) || row.key.length > CURVE_KEY_MAX)
        problems.add(at, `${r} needs a key (1–${CURVE_KEY_MAX} characters)`);
      if ("grade" in row.match) {
        if (!grades.has(row.match.grade))
          problems.add(at, `${r} grade "${row.match.grade}" is not a default grade of ${product.id}`);
      } else {
        const names = Object.keys(row.match.attributes);
        if (names.length === 0) problems.add(at, `${r} matches no attribute`);
        for (const name of names)
          if (!SCALAR_TYPES.has(typeOf(name) ?? ""))
            problems.add(at, `${r} attribute "${name}" is not a scalar attribute of ${product.id}`);
      }
      for (const [name, range] of Object.entries(row.ranges ?? {})) {
        if (!NUMERIC_TYPES.has(typeOf(name) ?? ""))
          problems.add(at, `${r} range "${name}" is not on a numeric attribute of ${product.id}`);
        else if (
          (range.min === undefined && range.max === undefined) ||
          (range.min !== undefined && range.max !== undefined && range.min > range.max)
        )
          problems.add(at, `${r} range "${name}" needs min or max, min ≤ max`);
      }
    });
  }
}

function checkOperators(problems: Problems, game: GameDeclaration): void {
  const where = `game ${game.id}`;
  const hasProduct = (id: string) => game.products.some((p) => p.id === id);
  for (const preference of game.preferences ?? []) {
    const at = `${where} preference "${preference.id}"`;
    if (!SNAKE.test(preference.id)) problems.add(at, "id must be snake_case");
    if (!isNonEmptyText(preference.title)) problems.add(at, "has no title");
    if (typeof preference.rank !== "function") problems.add(at, "rank must be a function");
  }
  const defaults = new Map<string, string>();
  for (const allocator of game.allocators ?? []) {
    const at = `${where} allocator "${allocator.id}"`;
    if (!SNAKE.test(allocator.id)) problems.add(at, "id must be snake_case");
    if (!isNonEmptyText(allocator.title)) problems.add(at, "has no title");
    if (allocator.products.length === 0) problems.add(at, "lists no product");
    for (const product of allocator.products) {
      if (!hasProduct(product)) problems.add(at, `names unknown product "${product}"`);
      if (allocator.default) {
        const other = defaults.get(product);
        if (other !== undefined) problems.add(at, `is a second default for product ${product} (after ${other})`);
        defaults.set(product, allocator.id);
      }
    }
    if (typeof allocator.allocate !== "function") problems.add(at, "allocate must be a function");
    checkCurves(problems, at, game, allocator.curves ?? [], allocator.products);
  }
  const declaredFormats = new Set((game.exporters ?? []).map((e) => e.format));
  const claimedFormats = new Map<string, string>();
  for (const exporter of game.exporters ?? []) {
    const at = `${where} exporter "${exporter.format}"`;
    // 曾用名（ADR-0043 §8，规则同产品的 formerly）：格式名写法、不得仍在声明、不得被两个导出器认领。
    for (const old of exporter.formerly ?? []) {
      if (!EXPORT_FORMAT.test(old)) problems.add(at, `formerly "${old}" must be lower case segments separated by dots`);
      if (declaredFormats.has(old)) problems.add(at, `formerly "${old}" is still declared`);
      const other = claimedFormats.get(old);
      if (other !== undefined) problems.add(at, `formerly "${old}" is also claimed by exporter "${other}"`);
      claimedFormats.set(old, exporter.format);
    }
    if (!EXPORT_FORMAT.test(exporter.format)) problems.add(at, "format must be lower case segments separated by dots");
    if (!isNonEmptyText(exporter.title)) problems.add(at, "has no title");
    if (typeof exporter.export !== "function") problems.add(at, "export must be a function");
    checkCurves(problems, at, game, exporter.curves ?? []);
  }
  for (const upgrade of game.upgrades ?? []) {
    const at = `${where} upgrade "${upgrade.id}"`;
    if (!SNAKE.test(upgrade.id)) problems.add(at, "id must be snake_case");
    if (!isNonEmptyText(upgrade.title)) problems.add(at, "has no title");
    if (!Number.isSafeInteger(upgrade.revision) || upgrade.revision < 1)
      problems.add(at, "revision must be a positive safe integer");
    if (typeof upgrade.run !== "function") problems.add(at, "run must be a function");
  }
  for (const player of game.players ?? []) {
    const at = `${where} player "${player.id}"`;
    if (!SNAKE.test(player.id)) problems.add(at, "id must be snake_case");
    if (!isNonEmptyText(player.title)) problems.add(at, "has no title");
    for (const product of player.products)
      if (!hasProduct(product)) problems.add(at, `names unknown product "${product}"`);
    if (player.uses.length === 0 || !player.uses.every((u) => (PLAYER_USES as readonly string[]).includes(u)))
      problems.add(at, `uses must list ${PLAYER_USES.join(" and/or ")}`);
    if (!PLAYER_ENTRY.test(player.entry)) problems.add(at, `entry "${player.entry}" must be a relative .html path`);
  }
  for (const schedule of game.schedules ?? []) {
    const at = `${where} schedule "${schedule.key}"`;
    if (!SNAKE.test(schedule.key)) problems.add(at, "key must be snake_case");
    if (!isNonEmptyText(schedule.name)) problems.add(at, "has no name");
    if (!CRON_5_FIELDS.test(schedule.cron)) problems.add(at, "cron must have five fields");
    if (!game.jobs.some((j) => j.type === schedule.job.type))
      problems.add(at, `job type "${schedule.job.type}" is not a job of this game`);
  }
}

/** Records every problem of one game. */
export function checkGame(problems: Problems, game: GameDeclaration, context: GameCheckContext): void {
  const where = `game ${game.id}`;
  if (!KEBAB.test(game.id)) problems.add(where, "id must be kebab-case");
  if (!isNonEmptyText(game.title)) problems.add(where, "has no title");
  if (context.moduleNames.has(jobNamespace(game.id)))
    problems.add(where, `job namespace "${jobNamespace(game.id)}" is a platform module name`);

  const lists = {
    products: game.products,
    jobs: game.jobs,
    presets: game.presets ?? [],
    preferences: game.preferences ?? [],
    allocators: game.allocators ?? [],
    exporters: game.exporters ?? [],
    players: game.players ?? [],
    errors: game.errors ?? [],
    tools: game.tools ?? [],
    registries: game.registries ?? [],
  };
  for (const [name, list] of Object.entries(lists))
    if (list.length > REGISTRY_MAX) problems.add(where, `declares more than ${REGISTRY_MAX} ${name}`);

  problems.duplicates(where, "job type", game.jobs, (j) => j.type);
  problems.duplicates(where, "preset key", lists.presets, (p) => p.key);
  problems.duplicates(where, "preference id", lists.preferences, (p) => p.id);
  problems.duplicates(where, "allocator id", lists.allocators, (a) => a.id);
  problems.duplicates(where, "exporter format", lists.exporters, (e) => e.format);
  problems.duplicates(where, "upgrade id", game.upgrades ?? [], (u) => u.id);
  problems.duplicates(where, "player id", lists.players, (p) => p.id);
  problems.duplicates(where, "player title", lists.players, (p) => p.title);
  for (const product of game.products) {
    const previews = lists.players.filter((p) => p.uses.includes("PREVIEW") && p.products.includes(product.id));
    if (previews.length > 1)
      problems.add(
        where,
        `product "${product.id}" has ${previews.length} PREVIEW players (${previews.map((p) => p.id).join(", ")}); switching between previews is not implemented (ADR-0029 §6)`,
      );
  }
  problems.duplicates(where, "schedule key", game.schedules ?? [], (s) => s.key);
  problems.duplicates(where, "tool name", lists.tools, (t) => t.name);

  const prefix = gameErrorPrefix(game.id);
  for (const error of lists.errors) {
    for (const problem of errorDefinitionProblems(error)) problems.add(where, problem);
    if (!error.code.startsWith(`${prefix}_`))
      problems.add(where, `error code ${error.code} must start with ${prefix}_`);
  }

  checkProducts(problems, game);
  for (const job of game.jobs) checkJob(problems, game, job, context);
  checkPresets(problems, game);
  checkOperators(problems, game);
  checkTools(problems, game);
  checkRegistries(problems, game);
  checkStudios(problems, game);
}

/**
 * 登记表（ADR-0027 §9）：表内（名字、`kind` 后缀、版本、标题、meta）已由工厂在构造时校验，这里只查跨表的——是工厂造的
 * 表、`kind` 在本游戏唯一。
 */
function checkRegistries(problems: Problems, game: GameDeclaration): void {
  const where = `game ${game.id}`;
  const registries = (game.registries ?? []).filter((registry, index) => {
    if (isRegistry(registry)) return true;
    problems.add(where, `registry #${index + 1} is not made by defineRegistry`);
    return false;
  });
  problems.duplicates(where, "registry kind", registries, (r) => r.kind);
}

/**
 * 工具（ADR-0027 §8）：名字 snake_case、对外名不超长；有标题与说明；入参与出参是 strict 对象、能转成 JSON Schema、
 * 字段名 snake_case、不含引用（工具只收纯值，不解析 id）。
 */
function checkTools(problems: Problems, game: GameDeclaration): void {
  for (const tool of game.tools ?? []) {
    const at = `game ${game.id} tool "${tool.name}"`;
    if (!SNAKE.test(tool.name)) problems.add(at, "name must be snake_case");
    const external = toolExternalName(game.id, tool.name);
    if (external.length > TOOL_EXTERNAL_NAME_MAX)
      problems.add(at, `external name "${external}" is longer than ${TOOL_EXTERNAL_NAME_MAX} characters`);
    if (!isNonEmptyText(tool.title)) problems.add(at, "has no title");
    if (!isNonEmptyText(tool.description)) problems.add(at, "has no description");
    for (const [what, schema, io] of [
      ["input", tool.input, "input"],
      ["output", tool.output, "output"],
    ] as const) {
      const json = checkSchema(problems, at, game, what, schema, io);
      if (json === undefined) continue;
      if (json.type !== "object") problems.add(at, `${what} must be an object`);
      if (refsIn(json).length > 0) problems.add(at, `${what} must not reference items, grades or evidence (x-ref)`);
      for (const name of propertyNames(json))
        if (!SNAKE.test(name)) problems.add(at, `${what} field "${name}" must be snake_case`);
    }
  }
}

/** Every property name declared anywhere in a JSON Schema (`properties` keys, nested included). */
function propertyNames(schema: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(schema)) for (const entry of schema) propertyNames(entry, found);
  else if (typeof schema === "object" && schema !== null)
    for (const [key, value] of Object.entries(schema)) {
      if (key === "properties" && typeof value === "object" && value !== null)
        for (const name of Object.keys(value)) found.add(name);
      propertyNames(value, found);
    }
  return found;
}
