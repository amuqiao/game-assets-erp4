// Assembly problems are collected, never thrown one by one: start-up fails once, listing every problem (ADR-0013 §4).

export class AssemblyError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`Assembly failed with ${problems.length} problem(s):\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "AssemblyError";
    this.problems = problems;
  }
}

export class Problems {
  readonly #list: string[] = [];

  add(where: string, message: string): void {
    this.#list.push(`${where}: ${message}`);
  }

  /** Records every value that appears more than once in `values` (by `key`). */
  duplicates<T>(where: string, what: string, values: readonly T[], key: (value: T) => string): void {
    const seen = new Set<string>();
    const reported = new Set<string>();
    for (const value of values) {
      const k = key(value);
      if (seen.has(k) && !reported.has(k)) {
        this.add(where, `duplicate ${what} "${k}"`);
        reported.add(k);
      }
      seen.add(k);
    }
  }

  get list(): readonly string[] {
    return this.#list;
  }

  /** Throws `AssemblyError` when any problem was recorded. */
  throwIfAny(): void {
    if (this.#list.length > 0) throw new AssemblyError([...this.#list]);
  }
}

export const SNAKE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
export const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
/** `<namespace>.<name>`: the module name for module types, a game-chosen namespace for game types. */
export const JOB_TYPE = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
export const CRON_5_FIELDS = /^\S+( \S+){4}$/;

export function isNonEmptyText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

export function isPositiveInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}
