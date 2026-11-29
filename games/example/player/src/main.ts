// Note player entry (ADR-0029): DOM wiring only. The run itself is `runSession`; failures are reported to the host and
// shown in the page.
import { RENDER_SCALE } from "./draw.ts";
import { createHost } from "./host.ts";
import { runSession } from "./session.ts";

const root = document.getElementById("player");
if (root === null) throw new Error("player: #player element missing");

runSession({
  pageUrl: window.location.href,
  host: createHost(window.parent),
  canvas: ({ width, height }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width * RENDER_SCALE;
    canvas.height = height * RENDER_SCALE;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.style.display = "block";
    root.replaceChildren(canvas);
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("player: no 2d canvas context");
    return context;
  },
}).catch((error: unknown) => {
  root.textContent = error instanceof Error ? error.message : String(error);
});
