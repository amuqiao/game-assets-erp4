// The product sync as a pure plan (ADR-0023 §2): compare the products declared in code with the registrations.

export interface Registration {
  readonly game_id: string;
  readonly product_id: string;
  readonly deactivated: boolean;
}

export interface DeclaredProduct<D> {
  readonly game_id: string;
  readonly product_id: string;
  readonly position: number;
  readonly declaration: D;
}

export interface SyncPlan<D> {
  /** Not registered yet. */
  readonly register: readonly DeclaredProduct<D>[];
  /** Registered and declared: declaration and position refreshed; `reactivate` when it had been deactivated. */
  readonly refresh: readonly (DeclaredProduct<D> & { readonly reactivate: boolean })[];
  /** Registered, active, and no longer declared. */
  readonly deactivate: readonly Pick<Registration, "game_id" | "product_id">[];
}

const keyOf = (r: { game_id: string; product_id: string }) => `${r.game_id}/${r.product_id}`;

export function syncPlan<D>(declared: readonly DeclaredProduct<D>[], registered: readonly Registration[]): SyncPlan<D> {
  const byKey = new Map(registered.map((r) => [keyOf(r), r]));
  const declaredKeys = new Set(declared.map(keyOf));
  const register: DeclaredProduct<D>[] = [];
  const refresh: (DeclaredProduct<D> & { reactivate: boolean })[] = [];
  for (const product of declared) {
    const existing = byKey.get(keyOf(product));
    if (existing === undefined) register.push(product);
    else refresh.push({ ...product, reactivate: existing.deactivated });
  }
  const deactivate = registered
    .filter((r) => !r.deactivated && !declaredKeys.has(keyOf(r)))
    .map(({ game_id, product_id }) => ({ game_id, product_id }));
  return { register, refresh, deactivate };
}

export { keyOf as registrationKey };
