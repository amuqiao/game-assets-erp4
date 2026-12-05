// ADR-0040 as data for the contract tests: the endpoint tables (method, path, sort fields and the capability /
// admission / milestone columns) and the whitelists of §5. The ADR stays the single place they are written.
import { readFileSync } from "node:fs";

// M6–M8 delivered no endpoints; M9 is the game tools (G10–G11, ADR-0027 §8).
export const MILESTONES = ["M1", "M2", "M3", "M4", "M5", "M9"] as const;
export type Milestone = (typeof MILESTONES)[number];

/** ADR-0041 §3 criteria codes, plus STATE for reading and writing the resource itself. */
export const ADMISSION_CODES = ["AGG", "SAME", "BYTES", "JUDGE", "SERVER", "STATE"] as const;

const GAME_PREFIX = "/api/games/{game_id}";

export interface InventoryRow {
  readonly id: string;
  readonly method: string;
  /** Full path as OpenAPI writes it (the game prefix added unless the ADR writes `/api/...`). */
  readonly path: string;
  /** Fields listed after `sort ∈` in the request column; empty when the collection is not sortable. */
  readonly sortFields: readonly string[];
  readonly capabilities: readonly string[];
  readonly admission: readonly string[];
  readonly milestone: string;
  /** The ADR section (`2.11` is the dev tag). */
  readonly section: string;
}

export interface Inventory {
  readonly rows: readonly InventoryRow[];
  /** §5.1 custom methods as written (`jobs/{id}:retry`, `items:search`, `:set-slots`). */
  readonly customMethods: readonly string[];
  /** §5.1 operations accepting `validate_only`, as `METHOD /full/path`. */
  readonly validateOnly: readonly string[];
  /** §5.5 paths without the game prefix (`/api/play/*` as written). */
  readonly noPrefix: readonly string[];
  /** §5.5 singleton paths, full. */
  readonly singletons: readonly string[];
}

const ROOT = new URL("../", import.meta.url);

export function fullPath(path: string): string {
  return path.startsWith("/api/") || path === "/api" ? path : `${GAME_PREFIX}${path}`;
}

const backticks = (text: string) => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1] as string);

/** Cells of a markdown table row; `\|` inside a cell is not a separator. */
function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) throw new Error(`ADR-0040 has no section "${heading}"`);
  const rest = text.slice(start + heading.length);
  const end = rest.search(/\n#{2,4} /);
  return end < 0 ? rest : rest.slice(0, end);
}

export function parseInventory(text: string): Inventory {
  const rows: InventoryRow[] = [];
  let current = "";
  for (const line of text.split("\n")) {
    const heading = /^#### (\d+\.\d+) /.exec(line);
    if (heading) current = heading[1] as string;
    if (!/^\| [A-Z]\d+ \| (GET|POST|PUT|PATCH|DELETE) \|/.test(line)) continue;
    const c = cells(line);
    if (c.length !== 11) throw new Error(`ADR-0040 endpoint row has ${c.length} columns, expected 11: ${line}`);
    const [id, method, pathCell, , request, , , , capability, admission, milestone] = c as [string, ...string[]];
    const path = backticks(pathCell as string)[0];
    if (path === undefined) throw new Error(`ADR-0040 row ${id} has no path`);
    const sortText = /sort ∈ (.*)$/.exec(request as string)?.[1] ?? "";
    rows.push({
      id,
      method: method as string,
      path: fullPath(path),
      sortFields: backticks(sortText),
      capabilities: (capability as string)
        .split("、")
        .map((s) => s.trim())
        .filter((s) => s !== ""),
      admission: (admission as string)
        .split("、")
        .map((s) => s.trim())
        .filter((s) => s !== ""),
      milestone: milestone as string,
      section: current,
    });
  }

  const custom = section(text, "#### 5.1 ");
  const [methodsPart, validatePart] = custom.split("接受 `validate_only` 查询参数的端点");
  const customMethods = backticks(methodsPart?.split("只读 POST")[0] ?? "").filter((t) => t.includes(":"));
  const validateOnly = backticks(validatePart ?? "").map((t) => {
    const [method, path] = t.split(" ");
    return `${method} ${fullPath(path as string)}`;
  });

  const singletonSection = section(text, "#### 5.5 ");
  const lineOf = (label: string) => {
    const line = singletonSection.split("\n").find((l) => l.startsWith(`- ${label}`));
    if (line === undefined) throw new Error(`ADR-0040 §5.5 has no "${label}" line`);
    return backticks(line);
  };
  return {
    rows,
    customMethods,
    validateOnly,
    noPrefix: lineOf("无游戏前缀"),
    singletons: lineOf("单例路径").map(fullPath),
  };
}

export function readInventory(): Inventory {
  return parseInventory(readFileSync(new URL("docs/adr/0040-api-inventory.md", ROOT), "utf8"));
}

/** Capability ids `C-<area>-<nn>` defined in the requirements baseline §3. */
export function readCapabilities(): ReadonlySet<string> {
  const text = readFileSync(new URL("docs/requirements.md", ROOT), "utf8");
  const start = text.indexOf("## 3. ");
  const end = text.indexOf("## 4. ");
  if (start < 0 || end < start) throw new Error("docs/requirements.md has no §3 capability list");
  return new Set([...text.slice(start, end).matchAll(/C-[a-z]+-\d{2}/g)].map((m) => m[0]));
}

export function milestoneIndex(milestone: string): number {
  const index = (MILESTONES as readonly string[]).indexOf(milestone);
  if (index < 0) throw new Error(`Unknown milestone ${milestone}`);
  return index;
}
