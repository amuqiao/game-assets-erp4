// The list's selection (ADR-0032 §2 `useSelection`): the chosen row keys, kept across pages and views, dropped when the
// list itself changes (`scope`, e.g. another product tab), so a batch never mixes lists. The rows the list has shown are
// remembered by key (the latest version seen wins), so a batch action reads the selected rows' `actions` even for rows
// chosen on another page (ADR-0034 §3).
import { useRef, useState } from "react";

export interface Selection<T> {
  readonly keys: readonly string[];
  /** The selected rows as last shown, in selection order. */
  readonly rows: readonly T[];
  readonly onChange: (keys: string[]) => void;
  readonly clear: () => void;
}

export function useSelection<T>(scope: string, shown: readonly T[], keyOf: (row: T) => string): Selection<T> {
  const [state, setState] = useState<{ readonly scope: string; readonly keys: readonly string[] }>({ scope, keys: [] });
  const seen = useRef(new Map<string, T>());
  // Idempotent, so safe where React renders twice.
  for (const row of shown) seen.current.set(keyOf(row), row);
  const keys = state.scope === scope ? state.keys : [];
  return {
    keys,
    rows: keys.flatMap((key) => {
      const row = seen.current.get(key);
      return row === undefined ? [] : [row];
    }),
    onChange: (next) => setState({ scope, keys: next }),
    clear: () => setState({ scope, keys: [] }),
  };
}
