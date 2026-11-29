// The OpenAPI rule checks (ADR-0006 §3, ADR-0008 §4, ADR-0041 §5) as pure functions over the generated document:
// each returns violations as `<rule>: <detail>`, so the contract test can run them on the real document (no violations)
// and on broken samples (each rule must fire).
import { ADMISSION_CODES, type Inventory, MILESTONES, milestoneIndex } from "./inventory.ts";

type Json = Record<string, unknown>;

export interface OpenApiDocument {
  readonly paths?: Record<string, Record<string, Operation>>;
  readonly components?: { readonly schemas?: Record<string, Json> };
}

interface Parameter {
  readonly name: string;
  readonly in: "query" | "path" | "header" | "cookie";
  readonly required?: boolean;
  readonly schema?: Json;
}

interface Operation {
  readonly tags?: readonly string[];
  readonly parameters?: readonly Parameter[];
  readonly requestBody?: { readonly content?: Record<string, { schema?: Json }> };
  readonly responses?: Record<string, { readonly content?: Record<string, { schema?: Json }> }>;
}

export interface RuleContext {
  readonly inventory: Inventory;
  readonly milestone: string;
  readonly capabilities: ReadonlySet<string>;
  /** Problem members allowed besides the base ones (ADR-0040 §1.5). */
  readonly problemExtensions: readonly string[];
}

const METHODS = ["get", "put", "post", "delete", "patch", "head", "options"] as const;
const SNAKE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const UPPER_SNAKE = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/;
const PROBLEM_TYPE = "application/problem+json";
const PROBLEM_REF = "#/components/schemas/Problem";
const PROBLEM_BASE = ["type", "title", "status", "detail", "code", "errors", "request_id"];
/** Nouns whose plural is the same word: a collection named by one is still plural (`/image-evidence`, ADR-0040 §2.4). */
const SAME_PLURAL = new Set(["evidence"]);
const isPlural = (segment: string) => segment.endsWith("s") || SAME_PLURAL.has(segment.split("-").at(-1) as string);
const BOOLEAN_PARAMS = /^(is_|has_)|_only$|^(handled|recommended|filled)$/;
const BLACKLIST = new Set(["label", "color", "icon", "width", "layout", "order_for_display"]);
const BLACKLIST_PREFIXES = ["ui_", "display_"];
/** Response subtrees exempt from the blacklist: the report data format (ADR-0041 §4–5). */
const BLACKLIST_EXEMPT_COMPONENTS = new Set(["ReportDocument", "ReportBlock"]);
const INTEGER_FORMATS = new Set(["int32", "int64"]);
const NUMBER_FORMATS = new Set(["double", "float"]);

interface Op {
  readonly method: string;
  readonly path: string;
  readonly key: string;
  readonly operation: Operation;
}

function operations(doc: OpenApiDocument): Op[] {
  const ops: Op[] = [];
  for (const [path, item] of Object.entries(doc.paths ?? {}))
    for (const method of METHODS) {
      const operation = item[method];
      if (operation !== undefined) ops.push({ method, path, key: `${method.toUpperCase()} ${path}`, operation });
    }
  return ops;
}

const normalise = (path: string) => path.replaceAll(/\{[^}]+\}/g, "{}");
const isPlayGateway = (op: Op) =>
  op.operation.tags?.includes("play-gateway") === true || op.path.startsWith("/api/play/");
const isDev = (op: Op) => op.operation.tags?.includes("dev") === true;
const refName = (ref: string) => ref.replace("#/components/schemas/", "");

function typesOf(schema: Json): string[] {
  const type = schema.type;
  return Array.isArray(type) ? (type as string[]) : typeof type === "string" ? [type] : [];
}

/** Calls `visit` on `schema` and every nested schema, with the property name that led there (not following $ref). */
function walk(schema: unknown, visit: (s: Json, property: string | undefined) => void, property?: string): void {
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) return;
  const s = schema as Json;
  visit(s, property);
  for (const [name, child] of Object.entries((s.properties as Json | undefined) ?? {})) walk(child, visit, name);
  for (const key of ["items", "additionalProperties", "not", "contains", "propertyNames"] as const)
    walk(s[key], visit, property);
  for (const key of ["anyOf", "oneOf", "allOf", "prefixItems"] as const)
    for (const child of (s[key] as unknown[] | undefined) ?? []) walk(child, visit, property);
}

/** Request and response body schemas of an operation (parameters are checked on their own). */
function bodySchemasOf(op: Op): Json[] {
  const found: Json[] = [];
  for (const media of Object.values(op.operation.requestBody?.content ?? {}))
    if (media.schema) found.push(media.schema);
  for (const response of Object.values(op.operation.responses ?? {}))
    for (const media of Object.values(response.content ?? {})) if (media.schema) found.push(media.schema);
  return found;
}

/** Component names reachable from `schema` through $ref. */
function referenced(doc: OpenApiDocument, schema: unknown, seen = new Set<string>()): Set<string> {
  walk(schema, (s) => {
    if (typeof s.$ref === "string") {
      const name = refName(s.$ref);
      if (!seen.has(name)) {
        seen.add(name);
        referenced(doc, doc.components?.schemas?.[name], seen);
      }
    }
  });
  return seen;
}

function resolve(doc: OpenApiDocument, schema: Json | undefined): Json | undefined {
  if (schema === undefined || typeof schema.$ref !== "string") return schema;
  return resolve(doc, doc.components?.schemas?.[refName(schema.$ref)]);
}

// ---- rules ----

function pathRules(doc: OpenApiDocument, ctx: RuleContext, out: string[]): void {
  const singletons = new Set(ctx.inventory.singletons.map(normalise));
  const noPrefix = ctx.inventory.noPrefix;
  const verbs = ctx.inventory.customMethods.map((entry) => {
    const at = entry.lastIndexOf(":");
    return { resource: normalise(entry.slice(0, at)), verb: entry.slice(at + 1) };
  });
  for (const path of Object.keys(doc.paths ?? {})) {
    const prefixed = path.startsWith("/api/games/{game_id}/");
    const allowedBare = noPrefix.some((p) => (p.endsWith("/*") ? path.startsWith(p.slice(0, -1)) : path === p));
    if (!prefixed && !allowedBare)
      out.push(`game-prefix: ${path} is outside /api/games/{game_id}/ and not in ADR-0040 §5.5`);
    const segments = path.split("/").filter((s) => s !== "");
    const singleton = singletons.has(normalise(path));
    segments.forEach((segment, index) => {
      const param = /^\{(.+)\}(:.*)?$/.exec(segment);
      const [base, verb] = param ? [undefined, param[2]?.slice(1)] : (segment.split(":") as [string, string?]);
      if (param && !SNAKE.test(param[1] as string)) out.push(`snake-case: path parameter {${param[1]}} in ${path}`);
      if (base !== undefined && base !== "" && !KEBAB.test(base.replace(/\.json$/, "")))
        out.push(`path-kebab: segment "${base}" in ${path}`);
      const last = index === segments.length - 1;
      if (
        base !== undefined &&
        base !== "api" &&
        !(last && singleton) &&
        !path.startsWith("/api/play/") &&
        !isPlural(base)
      )
        out.push(`path-plural: segment "${base}" in ${path} is not a plural collection (singletons: ADR-0040 §5.5)`);
      if (verb !== undefined) {
        const resource = normalise(segments.slice(0, index).join("/") + (base ? `/${base}` : "/{}"));
        const allowed = verbs.some(
          (v) => v.verb === verb && (v.resource === "" || `/${resource}`.endsWith(`/${v.resource}`)),
        );
        if (!allowed) out.push(`custom-method: ${path} uses :${verb}, not in ADR-0040 §5.1`);
      }
    });
  }
}

function namingRules(doc: OpenApiDocument, ops: readonly Op[], out: string[]): void {
  const sortComponents = new Set<string>();
  for (const op of ops)
    for (const p of op.operation.parameters ?? []) {
      if (p.in !== "header" && !SNAKE.test(p.name)) out.push(`snake-case: parameter "${p.name}" of ${op.key}`);
      if (p.name === "sort") for (const name of referenced(doc, p.schema)) sortComponents.add(name);
    }
  const check = (schema: unknown, where: string, inSort: boolean) =>
    walk(schema, (s, property) => {
      for (const name of Object.keys((s.properties as Json | undefined) ?? {}))
        if (!SNAKE.test(name)) out.push(`snake-case: property "${name}" in ${where}`);
      if (Array.isArray(s.enum) && !inSort && property !== "sort") {
        if (s.enum.length === 0) out.push(`enum-upper: empty enum in ${where}`);
        for (const value of s.enum)
          if (typeof value === "string" && !UPPER_SNAKE.test(value))
            out.push(`enum-upper: value "${value}" in ${where}`);
      }
      const types = typesOf(s);
      const format = typeof s.format === "string" ? s.format : "";
      if (types.includes("integer") && !INTEGER_FORMATS.has(format))
        out.push(`number-format: integer without int32/int64 format in ${where}`);
      if (types.includes("number") && !NUMBER_FORMATS.has(format))
        out.push(`number-format: number without double format in ${where}`);
    });
  for (const [name, schema] of Object.entries(doc.components?.schemas ?? {}))
    check(schema, `component ${name}`, sortComponents.has(name));
  for (const op of ops)
    for (const p of op.operation.parameters ?? [])
      check(p.schema, `parameter ${p.name} of ${op.key}`, p.name === "sort");
  for (const op of ops) for (const schema of bodySchemasOf(op)) if (!("$ref" in schema)) check(schema, op.key, false);
}

function parameterRules(doc: OpenApiDocument, ops: readonly Op[], ctx: RuleContext, out: string[]): void {
  const validateOnly = new Set(ctx.inventory.validateOnly);
  for (const op of ops) {
    const query = (op.operation.parameters ?? []).filter((p) => p.in === "query");
    for (const p of query) {
      const schema = resolve(doc, p.schema) ?? {};
      const types = typesOf(schema);
      if ((p.name === "page" || p.name === "page_size") && !types.includes("integer"))
        out.push(`typed-params: ${p.name} of ${op.key} is not an integer`);
      if (p.name === "sort" && !types.includes("array")) out.push(`typed-params: sort of ${op.key} is not an array`);
      if (BOOLEAN_PARAMS.test(p.name) && !types.includes("boolean"))
        out.push(`typed-params: ${p.name} of ${op.key} is not a boolean`);
    }
    if (op.method !== "get" && op.method !== "head" && !isPlayGateway(op)) {
      const client = op.operation.parameters?.find((p) => p.in === "header" && p.name.toLowerCase() === "x-client");
      if (client?.required !== true) out.push(`x-client: ${op.key} does not require the X-Client header`);
    }
    if (query.some((p) => p.name === "validate_only")) {
      if (!validateOnly.has(op.key))
        out.push(`validate-only: ${op.key} accepts validate_only but is not in ADR-0040 §5.1`);
      if (op.operation.responses?.["200"] === undefined)
        out.push(`validate-only: ${op.key} accepts validate_only without a 200 check result`);
    }
  }
}

function sortValues(fields: readonly string[]): string[] {
  return [...fields, ...fields.map((f) => `-${f}`)].sort();
}

function collectionRules(doc: OpenApiDocument, ops: readonly Op[], ctx: RuleContext, out: string[]): void {
  const singletons = new Set(ctx.inventory.singletons.map(normalise));
  const rows = new Map(ctx.inventory.rows.map((r) => [`${r.method} ${r.path}`, r]));
  for (const op of ops) {
    const row = rows.get(op.key);
    const sort = op.operation.parameters?.find((p) => p.in === "query" && p.name === "sort");
    if (sort !== undefined) {
      const items = resolve(doc, resolve(doc, sort.schema)?.items as Json | undefined);
      const values = Array.isArray(items?.enum) ? [...(items.enum as string[])].sort() : [];
      if (row === undefined || row.sortFields.length === 0)
        out.push(`sort: ${op.key} accepts sort, but ADR-0040 lists no "sort ∈" for it`);
      else if (JSON.stringify(values) !== JSON.stringify(sortValues(row.sortFields)))
        out.push(`sort: ${op.key} sort values ${values.join(",")} differ from ADR-0040 ${row.sortFields.join(",")}`);
    } else if (row !== undefined && row.sortFields.length > 0)
      out.push(`sort: ${op.key} lacks the sort ADR-0040 lists`);

    if (op.method !== "get" || isPlayGateway(op)) continue;
    const last = op.path.split("/").at(-1) as string;
    const collection = !last.startsWith("{") && !last.includes(":") && !singletons.has(normalise(op.path));
    if (!collection) continue;
    const params = new Set((op.operation.parameters ?? []).filter((p) => p.in === "query").map((p) => p.name));
    for (const name of ["page", "page_size"])
      if (!params.has(name)) out.push(`pagination: collection ${op.key} has no ${name} parameter`);
    const body = resolve(doc, op.operation.responses?.["200"]?.content?.["application/json"]?.schema);
    const required = new Set((body?.required as string[] | undefined) ?? []);
    for (const name of ["items", "total", "page", "page_size"])
      if (!required.has(name)) out.push(`pagination: collection ${op.key} response lacks ${name}`);
  }
}

function problemRules(doc: OpenApiDocument, ops: readonly Op[], ctx: RuleContext, out: string[]): void {
  for (const op of ops) {
    const errors = Object.entries(op.operation.responses ?? {}).filter(([status]) => /^[45]/.test(status));
    if (errors.length === 0) out.push(`problem: ${op.key} declares no problem+json error response`);
    for (const [status, response] of errors) {
      const types = Object.keys(response.content ?? {});
      const schema = response.content?.[PROBLEM_TYPE]?.schema;
      if (types.length !== 1 || schema?.$ref !== PROBLEM_REF)
        out.push(`problem: ${op.key} ${status} is not application/problem+json with the Problem schema`);
    }
  }
  const problem = doc.components?.schemas?.Problem;
  const allowed = new Set([...PROBLEM_BASE, ...ctx.problemExtensions]);
  for (const member of Object.keys((problem?.properties as Json | undefined) ?? {}))
    if (!allowed.has(member)) out.push(`problem: member "${member}" is not registered in ADR-0040 §1.5`);
}

function devRules(ops: readonly Op[], doc: OpenApiDocument, out: string[]): number {
  const dev = ops.filter(isDev);
  for (const op of dev) {
    const client = op.operation.parameters?.find((p) => p.in === "header" && p.name.toLowerCase() === "x-client");
    if (JSON.stringify(resolve(doc, client?.schema)?.enum) !== JSON.stringify(["CLI"]))
      out.push(`dev: ${op.key} must require X-Client: CLI`);
    const body = resolve(doc, op.operation.requestBody?.content?.["application/json"]?.schema);
    if (!((body?.required as string[] | undefined) ?? []).includes("confirm"))
      out.push(`dev: ${op.key} must require a confirm field in its body`);
  }
  return dev.length;
}

function extensionRules(value: unknown, out: string[], at = "#"): void {
  if (Array.isArray(value)) for (const [i, v] of value.entries()) extensionRules(v, out, `${at}/${i}`);
  else if (typeof value === "object" && value !== null)
    for (const [key, child] of Object.entries(value)) {
      if (key.startsWith("x-") && key !== "x-ref") out.push(`x-extension: "${key}" at ${at}`);
      extensionRules(child, out, `${at}/${key}`);
    }
}

function inventoryRules(ops: readonly Op[], ctx: RuleContext, out: string[]): void {
  const current = milestoneIndex(ctx.milestone);
  for (const row of ctx.inventory.rows) {
    if (row.capabilities.length === 0) out.push(`inventory: ${row.id} has no capability`);
    for (const capability of row.capabilities)
      if (!ctx.capabilities.has(capability))
        out.push(`inventory: ${row.id} capability ${capability} is not in requirements §3`);
    if (row.admission.length === 0) out.push(`inventory: ${row.id} has no admission code`);
    for (const code of row.admission)
      if (!(ADMISSION_CODES as readonly string[]).includes(code))
        out.push(`inventory: ${row.id} admission ${code} is unknown`);
    if (!(MILESTONES as readonly string[]).includes(row.milestone))
      out.push(`inventory: ${row.id} milestone ${row.milestone}`);
  }
  const rows = new Map(ctx.inventory.rows.map((r) => [`${r.method} ${r.path}`, r]));
  const present = new Set(ops.map((op) => op.key));
  for (const op of ops) {
    const row = rows.get(op.key);
    if (row === undefined) out.push(`inventory: ${op.key} is not in ADR-0040`);
    else if ((MILESTONES as readonly string[]).includes(row.milestone) && milestoneIndex(row.milestone) > current)
      out.push(`inventory: ${op.key} (${row.id}) belongs to ${row.milestone}, after ${ctx.milestone}`);
  }
  for (const row of ctx.inventory.rows) {
    const due = (MILESTONES as readonly string[]).includes(row.milestone) && milestoneIndex(row.milestone) <= current;
    // dev endpoints exist only with ERP4_DEV_ENDPOINTS=true, so the exported document never has them.
    if (due && row.section !== "2.11" && !present.has(`${row.method} ${row.path}`))
      out.push(`inventory: ${row.id} ${row.method} ${row.path} (${row.milestone}) is missing from the document`);
  }
}

function blacklistRules(doc: OpenApiDocument, ops: readonly Op[], out: string[]): void {
  const visitResponse = (schema: unknown, where: string, parent: string | undefined, seen: Set<string>): void => {
    if (typeof schema !== "object" || schema === null) return;
    const s = schema as Json;
    if (typeof s.$ref === "string") {
      const name = refName(s.$ref);
      if (seen.has(name) || BLACKLIST_EXEMPT_COMPONENTS.has(name)) return;
      visitResponse(doc.components?.schemas?.[name], where, parent, new Set([...seen, name]));
      return;
    }
    for (const [name, child] of Object.entries((s.properties as Json | undefined) ?? {})) {
      const banned = BLACKLIST.has(name) || BLACKLIST_PREFIXES.some((p) => name.startsWith(p));
      const appearance = parent === "appearance" && (name === "icon" || name === "color");
      if (banned && !appearance) out.push(`blacklist: response field "${name}" in ${where}`);
      visitResponse(child, where, name, seen);
    }
    for (const key of ["items", "additionalProperties"] as const) visitResponse(s[key], where, parent, seen);
    for (const key of ["anyOf", "oneOf", "allOf"] as const)
      for (const child of (s[key] as unknown[] | undefined) ?? []) visitResponse(child, where, parent, seen);
  };
  for (const op of ops)
    for (const [status, response] of Object.entries(op.operation.responses ?? {}))
      if (/^2/.test(status))
        for (const media of Object.values(response.content ?? {}))
          visitResponse(media.schema, `${op.key} ${status}`, undefined, new Set());
}

export interface RuleReport {
  readonly violations: readonly string[];
  /** Operations tagged `dev`, counted apart (ADR-0006 §3). */
  readonly devOperations: number;
}

export function checkOpenApi(doc: OpenApiDocument, ctx: RuleContext): RuleReport {
  const out: string[] = [];
  const ops = operations(doc);
  pathRules(doc, ctx, out);
  namingRules(doc, ops, out);
  parameterRules(doc, ops, ctx, out);
  collectionRules(doc, ops, ctx, out);
  problemRules(doc, ops, ctx, out);
  const devOperations = devRules(ops, doc, out);
  extensionRules(doc, out);
  inventoryRules(ops, ctx, out);
  blacklistRules(doc, ops, out);
  return { violations: out, devOperations };
}
