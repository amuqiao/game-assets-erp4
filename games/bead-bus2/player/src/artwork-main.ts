// 画作查看入口（`artwork_view`，B2-0009 §1）：PNG 一像素一颗珠子，按最近邻放大、边缘清晰。只显示一张图，不加载
// Phaser，入口很小。

import { loadArtwork } from "./artwork-load.ts";
import { createGateway, tokenFromHash } from "./gateway.ts";
import { createHost } from "./host.ts";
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
  // 手机扫码打开时屏幕可能比 SIDE 窄：按屏宽收小，不出横向滚动。
  image.style.cssText = `display:block;width:min(${SIDE}px,100vw);height:min(${SIDE}px,100vw);object-fit:contain;image-rendering:pixelated;`;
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
