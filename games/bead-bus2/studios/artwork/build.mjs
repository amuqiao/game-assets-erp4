// 仅展示已发布册。预览读原图，交付跳转册编辑器。
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { api } from "../../builders/release-image.mjs";
import studio from "./studio.json" with { type: "json" };

const dir = resolve(import.meta.dirname, "../../../../apps/web/studios/bead-bus2/artwork");
const records = [];
for (let page = 1; ; page++) {
  const data = await (await api(`/albums?page=${page}&page_size=100`)).json();
  for (const entry of data.items) {
    if (entry.state !== "PUBLISHED") continue;
    const album = await (await api("/albums/" + entry.id)).json();
    if (album.state !== "PUBLISHED" || album.exporter !== "asset-pack") continue;
    const pack = album.manifest?.pack;
    const family = pack?.split(".")[0];
    if (family === "fleet" || family === "passengers") {
      const { cells } = await (await api("/albums/" + entry.id + "/cells")).json();
      const pictures = album.slots.map((slot) => {
        const matches = cells.filter((c) => c.slot_id === slot.id);
        if (matches.length !== 1 || !matches[0].item || !slot.name.startsWith(family + "."))
          throw Error("Invalid look album: " + entry.id);
        return { item: matches[0].item.id, name: slot.name, title: slot.title ?? slot.name };
      });
      records.push({ id: entry.id, revision: album.revision, title: album.name, slot: family, pictures });
      continue;
    }
    const slot = album.slots[0];
    const origin = slot?.spec?.model_image;
    if (!origin || album.slots.length !== 1) continue;
    const { cells } = await (await api("/albums/" + entry.id + "/cells")).json();
    if (cells.length !== 1 || cells[0].item?.id !== origin.item || origin.slot !== slot.target)
      throw Error("Mismatched model image: " + entry.id);
    records.push({
      id: entry.id,
      revision: album.revision,
      title: slot.title,
      width: slot.spec.frame_width,
      height: slot.spec.frame_height,
      ...origin,
    });
  }
  if (page * 100 >= data.total) break;
}
mkdirSync(dir, { recursive: true });
for (const name of ["page.js", "style.css", "index.html"])
  copyFileSync(join(import.meta.dirname, name), join(dir, name));
for (const page of studio.pages) copyFileSync(join(import.meta.dirname, "index.html"), join(dir, page.id + ".html"));
writeFileSync(join(dir, "records.json"), JSON.stringify(records));
copyFileSync(join(import.meta.dirname, "studio.json"), join(dir, "studio.json"));
console.log("Artwork studio", records.length, dir);
