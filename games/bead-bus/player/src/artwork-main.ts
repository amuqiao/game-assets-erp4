// Entry of the artwork viewer (`artwork_view`): the PNG as the player sees its beads, one pixel per bead, sharp edges.
// A plain <img> on a blob URL: no game engine is needed to show one picture, which keeps this entry tiny.
import { createGateway, tokenFromHash } from "./gateway.ts";
import { createHost } from "./host.ts";
import { loadArtwork } from "./load.ts";
import { describeError, showError } from "./page.ts";
import { reportFailures } from "./report.ts";

const SIDE = 480;

const host = createHost(window.parent);
reportFailures(host, window);
try {
  const root = document.getElementById("player");
  if (root === null) throw new Error("player: #player element missing");
  const artwork = await loadArtwork(createGateway(location.href, tokenFromHash(location.hash)));
  const image = new Image();
  image.alt = artwork.title;
  image.style.cssText = `display:block;width:${SIDE}px;height:${SIDE}px;object-fit:contain;image-rendering:pixelated;`;
  const loaded = new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("画作不是可显示的图片"));
  });
  image.src = URL.createObjectURL(artwork.blob);
  await loaded;
  root.replaceChildren(image);
  host.send({ type: "SIZE", width: SIDE, height: SIDE });
  host.send({ type: "READY" });
  host.send({ type: "PREVIEW_DONE" });
} catch (error) {
  host.fail(error);
  showError(describeError(error));
}
