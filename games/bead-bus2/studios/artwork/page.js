const page = location.pathname.split("/").pop();
const slot = {
  "frames.html": "art.border",
  "titles.html": "home.title",
  "index.html": "home.title",
  "fleet.html": "fleet",
  "passengers.html": "passengers",
}[page];
if (!slot) throw Error("Unknown album page");
const frame = slot === "art.border";
const grid = document.querySelector("#grid");
document.querySelector("#base").onchange = (event) => {
  document.body.dataset.base = event.target.value;
};
document
  .querySelector(`nav a[href="./${page === "index.html" ? "titles.html" : page}"]`)
  .setAttribute("aria-current", "page");
async function load() {
  const response = await fetch("./records.json");
  if (!response.ok) throw Error("无法读取校样记录");
  const records = await response.json();
  for (const r of records.filter((r) => r.slot === slot)) {
    if (r.pictures) {
      const block = document.createElement("article");
      block.className = "album";
      const h = document.createElement("h2");
      h.textContent = r.title + " · 修订 " + r.revision;
      const link = document.createElement("a");
      link.href = "/games/bead-bus2/albums/" + encodeURIComponent(r.id);
      link.textContent = "前往已发布册导出 · " + r.pictures.length + " 张";
      const top = document.createElement("section");
      top.append(h, link);
      const list = document.createElement("div");
      for (const picture of r.pictures) {
        const a = document.createElement("a");
        a.href = "/api/games/bead-bus2/items/" + encodeURIComponent(picture.item) + "/content";
        a.target = "_blank";
        a.rel = "noopener";
        const preview = document.createElement("span");
        preview.className = "art";
        const image = document.createElement("img");
        image.src = a.href;
        image.alt = picture.title;
        preview.append(image);
        const code = document.createElement("p");
        code.textContent = picture.name;
        a.append(preview, picture.title, code);
        list.append(a);
      }
      block.append(top, list);
      grid.append(block);
      continue;
    }
    const card = document.querySelector("template").content.cloneNode(true);
    const img = card.querySelector("img");
    img.alt = r.title;
    img.onerror = () => {
      img.alt = "原图读取失败，请核对素材册";
    };
    img.src = `/api/games/bead-bus2/items/${encodeURIComponent(r.item)}/content`;
    card.querySelector(".art").href = img.src;
    card.querySelector("h2").textContent = r.title;
    const [size, info] = card.querySelectorAll("p");
    size.textContent = `${r.width} × ${r.height} px · 修订 ${r.revision} · ${r.sha256.slice(0, 10)}`;
    if (frame) {
      const g = r.details.geometry;
      info.textContent = `设计宽 ${g.width} · 开口上沿 ${g.opening} · 转弯起点 ${g.turn}`;
    } else {
      const [l, t, x, y] = r.details.bounds;
      info.textContent = `可见范围 ${x - l} × ${y - t} px · ${r.details.style}`;
    }
    const [album, model] = card.querySelectorAll("footer a");
    album.href = "/games/bead-bus2/albums/" + encodeURIComponent(r.id);
    model.href = "/games/bead-bus2/items/" + encodeURIComponent(r.model);
    grid.append(card);
  }
  if (!grid.childElementCount) grid.textContent = "当前没有对应的已发布册。";
}
load().catch((error) => {
  grid.textContent = error.message;
});
