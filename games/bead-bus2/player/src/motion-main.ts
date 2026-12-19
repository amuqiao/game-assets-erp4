import { createGateway, tokenFromHash } from "./gateway.ts";
import { createHost } from "./host.ts";
import { mountMotionPage } from "./motion-page.ts";
import { describeError, showError } from "./page.ts";
import "./motion.css";

const host = createHost(window.parent);
try {
  const root = document.getElementById("player");
  if (root === null) throw new Error("player: #player element missing");
  mountMotionPage(root, createGateway(location.href, tokenFromHash(location.hash)), host, window, document);
} catch (error) {
  host.fail(error);
  showError(describeError(error));
}
