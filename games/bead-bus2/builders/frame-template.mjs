import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import frameGuide from "./frame-v2/frame.json" with { type: "json" };

// 让切线成为不同图层的边界，不在出图中留下辅助线。
const width = frameGuide.width * frameGuide.density,
  height = frameGuide.height * frameGuide.density,
  crown = frameGuide.crown * frameGuide.density;
const { density, turn, railInk, footStart } = frameGuide;
const w = width / density,
  h = height / density,
  top = crown / density;
const rail = railInk / density,
  r = rail / 2;
const file = resolve("var/frames/template.svg");
mkdirSync(resolve("var/frames"), { recursive: true });
writeFileSync(
  file,
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${w} ${h}">
  <title>开口画框制作模板</title>
  <path id="sky" fill="#93dcf3" d="M0 0H${w}V${frameGuide.opening + 1}H0Z"/>
  ${[0, w - rail]
    .map(
      (x, i) => `<g id="${i ? "right" : "left"}" transform="translate(${x})">
    <rect id="top-${i}" y="0" width="${rail}" height="${top}" fill="#7199c7"/>
    <rect id="stretch-${i}" y="${top}" width="${rail}" height="${footStart - top}" fill="#b4d3ef"/>
    <rect id="foot-${i}" y="${footStart}" width="${rail}" height="${turn - footStart}" fill="#7199c7"/>
    <path id="cap-${i}" fill="#46618c" d="M0 ${turn}h${rail}a${r} ${r} 0 0 1 -${rail} 0Z"/>
  </g>`,
    )
    .join("\n  ")}
</svg>\n`,
);
console.info("FRAME TEMPLATE", file);
