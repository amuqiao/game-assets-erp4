import { createGateway, tokenFromHash } from "./gateway.ts";
import { createHost } from "./host.ts";
import { mountMotionPage } from "./motion-page.ts";
import { describeError, showError } from "./page.ts";
import "./motion.css";

const host = createHost(window.parent);
try {
  const root = document.getElementById("player");
  if (root === null) throw new Error("player: #player element missing");
  const source = new URLSearchParams(location.hash.slice(1)).has("draft")
    ? { draft: location.hash }
    : createGateway(location.href, tokenFromHash(location.hash));
  mountMotionPage(root, source, host, window, document);
} catch (error) {
  host.fail(error);
  showError(describeError(error));
}
