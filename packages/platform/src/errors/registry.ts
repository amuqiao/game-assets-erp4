import type { ErrorDefinition } from "./definition.ts";

/** Every error code of the process, frozen after assembly. */
export interface ErrorRegistry {
  get(code: string): ErrorDefinition | undefined;
  list(): readonly ErrorDefinition[];
}

/**
 * Builds the registry from already validated definitions (the host's assembly validation reports duplicates with
 * their owners first); a duplicate here is a wiring bug and throws.
 */
export function createErrorRegistry(definitions: readonly ErrorDefinition[]): ErrorRegistry {
  const byCode = new Map<string, ErrorDefinition>();
  for (const definition of definitions) {
    if (byCode.has(definition.code)) throw new Error(`Error code ${definition.code} is registered twice`);
    byCode.set(definition.code, Object.freeze({ ...definition }));
  }
  const all = Object.freeze([...byCode.values()]);
  return {
    get: (code) => byCode.get(code),
    list: () => all,
  };
}
