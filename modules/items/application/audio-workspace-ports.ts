import type { Holding, Tx } from "@erp4/platform";
import type { AudioWorkspaceState } from "../contract/audio-workspace.ts";

export interface AudioWorkspaceStore {
  read(tx: Tx, game: string, lock: boolean): Promise<{ workspace: AudioWorkspaceState; revision: number }>;
  save(tx: Tx, game: string, workspace: AudioWorkspaceState, revision: number, ids: readonly string[]): Promise<void>;
  holders(tx: Tx, ids: readonly string[]): Promise<readonly Holding[]>;
}
