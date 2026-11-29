// P3 (ADR-0040 §2.7): revokes an active share; a revoked or expired one refuses with the same rule `actions.revoke`
// reads (409 PLAY_SHARE_ALREADY_REVOKED / PLAY_SHARE_EXPIRED).
import { AppError, type Tx } from "@erp4/platform";
import type { z } from "zod";
import type { PlayShare } from "../../contract/schemas.ts";
import { revokeRefusal } from "../../domain/share.ts";
import { auditFields, type PlayDeps, requireGame, shareRef } from "../deps.ts";
import { shareView } from "../views.ts";

export async function revokeShare(
  tx: Tx,
  deps: PlayDeps,
  gameId: string,
  shareId: string,
): Promise<z.output<typeof PlayShare>> {
  requireGame(deps, gameId);
  const share = await deps.store.lock(tx, gameId, shareId);
  if (share === undefined) throw new AppError("NOT_FOUND", { detail: `分享 ${shareId}` });
  const now = deps.now();
  const refusal = revokeRefusal(share, now);
  if (refusal !== null) throw new AppError(refusal.code);
  const revoked = await deps.store.revoke(tx, share.id, now);
  const [summary] = await deps.items.summaries(tx, gameId, [share.item_id]);
  if (summary === undefined) throw new Error(`Item ${share.item_id} has no summary`);
  await deps.audit.record(tx, {
    object: shareRef(share, summary.purged ? share.item_id : summary.title),
    action: "PLAY_SHARE_REVOKE",
    before: auditFields(share),
    after: auditFields(revoked),
  });
  return shareView(deps.registry.errors, revoked, summary, now);
}
