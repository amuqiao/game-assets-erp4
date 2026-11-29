// One run of the note player: read the share through the gateway, draw the note, then tell the host its size, that it
// is ready and, for a preview, that the picture is done (ADR-0029 §2, §5). Any failure goes to the host as `ERROR`.
import { drawNote, type NoteCanvas, noteSize } from "./draw.ts";
import { createGateway, type Fetch, noteShare, tokenFromHash } from "./gateway.ts";
import type { Host } from "./host.ts";

export interface SessionDeps {
  /** The page's address, token in the fragment. */
  readonly pageUrl: string;
  readonly host: Host;
  /** A context of a canvas of the given CSS size (drawn at `RENDER_SCALE`). */
  readonly canvas: (size: { width: number; height: number }) => NoteCanvas;
  readonly fetch?: Fetch;
}

export async function runSession(deps: SessionDeps): Promise<void> {
  try {
    const url = new URL(deps.pageUrl);
    const gateway = createGateway(deps.pageUrl, tokenFromHash(url.hash), deps.fetch);
    const share = noteShare(await gateway.share());
    const size = noteSize(share.lines);
    drawNote(deps.canvas(size), share);
    deps.host.send({ type: "SIZE", ...size });
    deps.host.send({ type: "READY" });
    if (share.purpose === "PREVIEW") deps.host.send({ type: "PREVIEW_DONE" });
  } catch (error) {
    deps.host.fail(error);
    throw error;
  }
}
