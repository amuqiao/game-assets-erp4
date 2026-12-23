import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import type { AudioWorkspaceStore } from "../application/audio-workspace-ports.ts";
import { AudioWorkspace, emptyAudioWorkspace } from "../contract/audio-workspace.ts";

export function audioWorkspaceStore(): AudioWorkspaceStore {
  return {
    async read(tx: Tx, game, lock) {
      const client = connOf(tx).client;
      if (lock)
        await client.query(
          "INSERT INTO items.audio_workspaces(game_id,workspace,revision) VALUES ($1,$2::jsonb,0) ON CONFLICT DO NOTHING",
          [game, JSON.stringify(emptyAudioWorkspace())],
        );
      const { rows } = await client.query(
        `SELECT workspace,revision FROM items.audio_workspaces WHERE game_id=$1 ${lock ? "FOR UPDATE" : ""}`,
        [game],
      );
      return rows.length
        ? { workspace: AudioWorkspace.parse(rows[0].workspace), revision: Number(rows[0].revision) }
        : { workspace: emptyAudioWorkspace(), revision: 0 };
    },
    async save(tx, game, workspace, revision, ids) {
      const client = connOf(tx).client;
      await client.query("UPDATE items.audio_workspaces SET workspace=$2::jsonb,revision=$3 WHERE game_id=$1", [
        game,
        JSON.stringify(workspace),
        revision,
      ]);
      await client.query("DELETE FROM items.audio_workspace_items WHERE game_id=$1", [game]);
      if (ids.length)
        await client.query("INSERT INTO items.audio_workspace_items(game_id,item_id) SELECT $1,unnest($2::uuid[])", [
          game,
          ids,
        ]);
    },
    async holders(tx, ids) {
      if (!ids.length) return [];
      const { rows } = await connOf(tx).client.query(
        "SELECT game_id,item_id FROM items.audio_workspace_items WHERE item_id=ANY($1::uuid[]) ORDER BY game_id,item_id",
        [ids],
      );
      return rows.map((r) => ({
        id: r.item_id,
        holder: { kind: "PRESET" as const, id: `audio-workspace:${r.game_id}`, name: `${r.game_id} 音频工作台` },
      }));
    },
  };
}
