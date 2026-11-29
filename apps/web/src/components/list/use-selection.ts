// The list's selection (ADR-0032 §2 `useSelection`): the chosen row keys, kept across pages and views, dropped when the
// list itself changes (`scope`, e.g. another product tab), so a batch never mixes lists.
import { useState } from "react";

export interface Selection {
  readonly keys: readonly string[];
  readonly onChange: (keys: string[]) => void;
  readonly clear: () => void;
}

export function useSelection(scope: string): Selection {
  const [state, setState] = useState<{ readonly scope: string; readonly keys: readonly string[] }>({ scope, keys: [] });
  const keys = state.scope === scope ? state.keys : [];
  return {
    keys,
    onChange: (next) => setState({ scope, keys: next }),
    clear: () => setState({ scope, keys: [] }),
  };
}
