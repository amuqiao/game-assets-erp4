// Plain URLs of byte endpoints, loaded through `<img>` / `<a>` without headers (ADR-0031 §3): building one is not a
// request, so pages and display components share them from here.

/** I6: an item's original (also its thumbnail, ADR-0024 §4). */
export const itemContentUrl = (gameId: string, itemId: string): string =>
  `/api/games/${encodeURIComponent(gameId)}/items/${encodeURIComponent(itemId)}/content`;

/**
 * J12: a Job's temporary file. A plain link, so the browser streams the download to disk (an export may be 512 MB);
 * whether it has expired is read from the shell's `expires_at` before offering the link, not from a 410 afterwards.
 */
export const jobFileUrl = (gameId: string, jobId: string, name: string): string =>
  `/api/games/${encodeURIComponent(gameId)}/jobs/${encodeURIComponent(jobId)}/files/${encodeURIComponent(name)}`;

/** Whether a Job file's `expires_at` has passed (the server deletes it after 24 hours, ADR-0018 §4). */
export const isFileExpired = (expiresAt: string, now: Date = new Date()): boolean =>
  new Date(expiresAt).getTime() <= now.getTime();

/** M2: a piece of evidence's image (a bought candidate, kept 7 days; 410 once it has expired). */
export const evidenceContentUrl = (gameId: string, evidenceId: string): string =>
  `/api/games/${encodeURIComponent(gameId)}/image-evidence/${encodeURIComponent(evidenceId)}/content`;

/** V2: a piece of audio evidence's bytes as the provider returned them (kept 7 days; 410 once it has expired). */
export const audioEvidenceContentUrl = (gameId: string, evidenceId: string): string =>
  `/api/games/${encodeURIComponent(gameId)}/audio-evidence/${encodeURIComponent(evidenceId)}/content`;

/** I13，模型拥有的渲染原图。 */
export const modelRenderUrl = (gameId: string, modelId: string, renderId: string) =>
  `/api/games/${encodeURIComponent(gameId)}/items/${encodeURIComponent(modelId)}/renders/${encodeURIComponent(renderId)}/content`;
