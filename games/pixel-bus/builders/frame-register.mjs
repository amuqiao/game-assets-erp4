import { review } from "./frame.mjs";
import { registerImage } from "./register-image.mjs";

async function register(root, originalId) {
  const { theme, guide, receipt } = review(root);
  const { themes, ...geometry } = guide;
  const { name, pattern, skylineEnd } = themes[theme];
  const slot = "art.border",
    width = guide.width * guide.density;
  await registerImage(root, {
    product: "skin_image",
    slot,
    name,
    receipt,
    originalId,
    prefix: "frame",
    file: "border.png",
    operation: "BORDER",
    label: `${name}画框`,
    license: "Pixel Bus 项目原创，仅供项目使用。",
    attributes: {
      target_slot: slot,
      frames: 1,
      frame_width: width,
      usage: "画框",
      production_usage: "production",
      theme: name,
    },
    details: { theme, name, pattern, skylineEnd, geometry },
  });
}
const [root, flag, originalId, ...extra] = process.argv.slice(2);
if (!root || flag !== "--register" || extra.length)
  throw Error("Expected <reviewed-folder> --register [existing-image-id]");
await register(root, originalId);
