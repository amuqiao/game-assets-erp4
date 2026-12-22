import { review } from "./frame.mjs";
import { releaseImage } from "./release-image.mjs";

async function release(root, originalId) {
  const { theme, guide, receipt } = review(root);
  const { themes, ...geometry } = guide;
  const { name, pattern, skylineEnd } = themes[theme];
  const pack = `frame.${theme}.${receipt.files["border.png"].slice(0, 12)}`;
  const slot = "art.border",
    width = guide.width * guide.density,
    height = guide.height * guide.density;
  await releaseImage(root, {
    product: "skin_image",
    slot,
    name,
    pack,
    receipt,
    originalId,
    prefix: "frame",
    file: "border.png",
    operation: "BORDER",
    label: `${name}画框`,
    license: "Pixel Bus 项目原创，仅供项目使用。",
    spec: { frame_width: width, frame_height: height, frames: 1, alpha: true },
    attributes: { target_slot: slot, frames: 1, frame_width: width, usage: "画框", theme: name },
    details: { theme, name, pattern, skylineEnd, geometry },
  });
}
const [root, flag, originalId, ...extra] = process.argv.slice(2);
if (!root || flag !== "--publish" || extra.length)
  throw Error("Expected <reviewed-folder> --publish [existing-image-id]");
await release(root, originalId);
