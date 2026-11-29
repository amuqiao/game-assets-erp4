// Inputs of a production (ADR-0025 §1, ADR-0024): each input role of the declaration is the top-level parameter of the
// same name — one item id for a single role, an ordered array for a many-role. The order of a many-role is the order
// in the parameters (positions are derived, never stored apart). Pure.

export interface RoleBinding {
  readonly role: string;
  readonly many: boolean;
  /** Ids in order; empty when an optional role is not bound. */
  readonly ids: readonly string[];
}

/** The bindings of the declared input roles in `params`. */
export function bindings(
  roles: readonly { readonly role: string; readonly many: boolean }[],
  params: Readonly<Record<string, unknown>>,
): RoleBinding[] {
  return roles.map(({ role, many }) => {
    const value = params[role];
    if (value === undefined || value === null) return { role, many, ids: [] };
    if (many) {
      if (!Array.isArray(value) || !value.every((v) => typeof v === "string"))
        throw new Error(`Input role ${role} is a many-role: its parameter must be an array of item ids`);
      return { role, many, ids: value as string[] };
    }
    if (typeof value !== "string") throw new Error(`Input role ${role} takes one item id`);
    return { role, many, ids: [value] };
  });
}

/** Item sources of a new item: a single role at position null, a many-role at its parameter order. */
export function sourcesOf(roles: readonly RoleBinding[]) {
  return roles.flatMap((binding) =>
    binding.ids.map((item_id, index) => ({ role: binding.role, position: binding.many ? index : null, item_id })),
  );
}

/**
 * The id bound at `role[index]`: undefined when an optional role is not bound or the index is past a many-role's end.
 * A single role takes no index (or 0); an undeclared role is a game bug.
 */
export function boundId(roles: readonly RoleBinding[], role: string, index: number | undefined): string | undefined {
  const binding = roles.find((b) => b.role === role);
  if (binding === undefined) throw new Error(`"${role}" is not an input role of this Job type`);
  if (!binding.many && index !== undefined && index !== 0)
    throw new Error(`Input role ${role} holds one item; it takes no index`);
  if (binding.many && index === undefined) throw new Error(`Input role ${role} holds several items; give an index`);
  return binding.ids[index ?? 0];
}
