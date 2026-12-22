const frame = location.pathname.endsWith("/frames.html");
const slot = frame ? "art.border" : "home.title";
const grid = document.querySelector("#grid");
document.querySelector("#base").onchange = (event) => {
  document.body.dataset.base = event.target.value;
};
document.querySelector(frame ? "nav a:last-child" : "nav a:first-child").setAttribute("aria-current", "page");
async function load() {
  const response = await fetch("./records.json");
  if (!response.ok) throw Error("无法读取校样记录");
  const records = await response.json();
  for (const r of records.filter((r) => r.slot === slot)) {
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
  if (!grid.childElementCount) grid.textContent = "当前没有带制作参数的已发布单图册。";
}
load().catch((error) => {
  grid.textContent = error.message;
});
