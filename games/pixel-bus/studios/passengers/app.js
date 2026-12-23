import { image } from "./atlas.js";
import { mount as bodies } from "./bodies.js";
import { mount as compare } from "./compare.js";
import { mount as level } from "./level.js";
import { viewer } from "./viewer.js";

// 页面清单（id、标题）来自游戏声明，由 build.mjs 在构建时注入；页内大标题只属于本工作台。
const headings = {
  model: "白模造型",
  motion: "动作拆解",
  camera: "站立取景",
  material: "材质试光",
  level: "关卡模拟",
  delivery: "交付验收",
  compare: "白模比例对照",
  bodies: "ABC 白模造型对照",
};
const pages = Object.fromEntries(
  STUDIO_PAGES.map(({ id, title }) => {
    if (headings[id] === undefined) throw Error("Missing heading for page " + id);
    return [id, [title, headings[id]]];
  }),
);
const file = location.pathname.split("/").pop().replace(".html", "");
const page = !file || file === "index" ? "model" : file;
const params = new URLSearchParams(location.search);
const $ = (selector) => document.querySelector(selector);
const main = $("main");

// 连续拖动可能触发 WebKit 的 History API 频率限制。复制和切款始终读实时参数。
const orbitPages = ["model", "motion", "material"];
const linkedViews = [];
function syncView() {
  for (const a of linkedViews) {
    const target = new URL(a.href);
    for (const key of ["head", "yaw", "zoom"]) if (params.has(key)) target.searchParams.set(key, params.get(key));
    if (params.get("pose") === "sprint") target.searchParams.set("pose", "sprint");
    else target.searchParams.delete("pose");
    a.href = target.href;
  }
}
let pendingUrl;
function set(values) {
  for (const [key, value] of Object.entries(values)) params.set(key, String(value));
  clearTimeout(pendingUrl);
  pendingUrl = setTimeout(() => history.replaceState(null, "", "?" + params), 180);
  $("#manual").hidden = true;
  syncView();
  // 切换款式或版本时也保留刚刚调过的镜头。
  for (const a of document.querySelectorAll("#skins a,#versions a")) {
    const target = new URL(a.href);
    for (const [k, v] of params) if (k !== "version" && k !== "skin") target.searchParams.set(k, v);
    a.href = target.href;
  }
}
function link(parent, title, href, active) {
  const a = document.createElement("a");
  a.textContent = title;
  a.href = href;
  if (active) a.setAttribute("aria-current", "page");
  $(parent).append(a);
  return a;
}
async function delivery({ assets, captures }) {
  const pictures = {
    portrait: "商店成图",
    drive: "关卡图集 · 站立 + 八步",
    shine: "高光遮罩",
    run: "跑姿审图 · 八步",
  };
  const labels = { shop: "商店", dense: "密集站立", running: "跑动", boost: "限时加速" };
  const add = async (root, url, title) => {
    const img = await image(url);
    const a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = title + "　" + img.width + " × " + img.height;
    img.alt = title;
    a.prepend(img);
    root.append(a);
  };
  main.innerHTML = '<div class="columns"></div>';
  for (const asset of assets) {
    const card = document.createElement("section");
    card.className = "panel gallery";
    $(".columns").append(card);
    const h = document.createElement("h2");
    h.textContent = asset.label + " · " + (asset.album || "本地试验");
    const meta = document.createElement("p");
    meta.className = "muted";
    meta.textContent = asset.builder + " · GLB " + asset.hash.slice(0, 12);
    card.append(h, meta);
    if (asset.source) {
      const download = document.createElement("a");
      download.href = asset.source;
      download.download = asset.label + ".blend";
      download.textContent = "下载可编辑的 Blender 副本 ↓";
      card.append(download);
    }
    for (const [key, title] of Object.entries(pictures)) if (asset[key]) await add(card, asset[key], title);
  }
  if (assets.some((a) => a.album)) {
    main.insertAdjacentHTML(
      "beforeend",
      '<section class="panel gallery"><h2>正式版 · Cocos 浏览器截图</h2><p class="muted"></p><div class="captures"></div></section>',
    );
    $("main > .gallery p").textContent = Object.keys(captures).length
      ? "历史审阅记录，点击查看原图。"
      : "尚未采集截图。";
    for (const [key, title] of Object.entries(labels))
      if (captures[key]) await add($(".captures"), captures[key], title);
  }
}
async function start() {
  const res = await fetch("./assets.json", { cache: "no-store" });
  if (!res.ok) throw Error("Cannot load assets.json · " + res.status);
  const manifest = await res.json();
  if (!Object.hasOwn(pages, page)) throw Error("当前审阅页面不可用");
  const finish = page === "level" && params.get("finish") === "1";
  const dedicated = page === "compare" || page === "bodies";
  const skin = dedicated ? "default" : params.get("skin") || "default";
  if (!Object.hasOwn(manifest, skin)) throw Error("未知乘客款式");
  const { candidate, variant, captures } = manifest[skin];
  const baseline = page === "compare" ? manifest.default.study : manifest[skin].baseline;
  const version = dedicated || finish ? "baseline" : params.get("version") || (variant ? "candidate" : "baseline");
  const versions = { baseline: baseline.label };
  if (candidate) Object.assign(versions, { candidate: candidate.label, both: "正式与候选" });
  if (variant) Object.assign(versions, { variant: variant.label, pair: "两款对照" });
  if (!Object.hasOwn(versions, version)) throw Error("当前版本不可用。请重新生成候选素材，或点左上角返回造型页。");
  const assets =
    page === "bodies"
      ? (manifest.default.bodies ?? [])
      : page === "compare"
        ? (manifest.default.proportions ?? [baseline])
        : version === "both"
          ? [baseline, candidate]
          : version === "pair"
            ? [candidate, variant]
            : [manifest[skin][version]];
  const search = new URLSearchParams({ skin, version });
  for (const [id, [title]] of Object.entries(pages)) {
    const next = dedicated || id === "compare" || id === "bodies" ? new URLSearchParams({ skin: "default" }) : search;
    const a = link("nav", title, id + ".html?" + next, page === id);
    if (orbitPages.includes(page) && orbitPages.includes(id)) linkedViews.push(a);
  }
  syncView();
  function option(row, title, targetSkin, targetVersion) {
    const next = new URLSearchParams(params);
    next.set("skin", targetSkin);
    next.set("version", targetVersion);
    link(row, title, "?" + next, targetSkin === skin && (targetVersion === version || (row === "#skins" && !clay)));
  }
  const clay = manifest.default.variant;
  if (finish) {
    option("#skins", "默认款", "default", "baseline");
    option("#skins", "圆耳小猫", "kitten", "baseline");
    link("#versions", "返回步态模拟", "?" + search, false);
    search.set("finish", "1");
  } else if (dedicated) {
    if (clay && page === "compare")
      link("#versions", "查看新默认款", "model.html?version=candidate&head=0&yaw=0", false);
  } else if (clay) {
    option("#skins", "默认款", "default", "candidate");
    option("#skins", clay.label, "default", "variant");
    option("#skins", "两款对照", "default", "pair");
    option("#versions", "正式与候选", "default", "both");
    option("#versions", manifest.default.baseline.label, "default", "baseline");
    option("#versions", manifest.kitten.baseline.label, "kitten", "baseline");
    if (manifest.kitten.candidate) {
      option("#versions", "圆耳候选", "kitten", "candidate");
      option("#versions", "圆耳对照", "kitten", "both");
    }
  } else {
    for (const [id, title] of Object.entries({ default: "默认款", kitten: "圆耳小猫" }))
      option("#skins", title, id, manifest[id].candidate ? version : "baseline");
    if (candidate) for (const [id, title] of Object.entries(versions)) option("#versions", title, skin, id);
  }
  $("h1").textContent = page === "compare" ? "历史默认款比例试算" : pages[page][1];
  document.title = pages[page][1] + " · 乘客工作台";
  $("#origin").textContent = assets.length
    ? assets.map((a) => [a.album || "本地候选", a.hash.slice(0, 10)].join(" · ")).join("　/　")
    : "尚未生成 ABC 白模对照";
  $("#reset").onclick = () => (location.search = search.toString());
  $("#copy").onclick = async () => {
    const url = new URL(location.href);
    url.search = params;
    try {
      await navigator.clipboard.writeText(url.href);
      $("#copy").textContent = "已复制";
      setTimeout(() => ($("#copy").textContent = "复制链接"), 1500);
    } catch {
      $("#manual").hidden = false;
      $("#manual input").value = url.href;
      $("#manual input").select();
    }
  };
  const ctx = { page, params, set, assets, captures, baseline };
  if (page === "bodies") await bodies(main, ctx);
  else if (page === "compare") await compare(main, ctx);
  else if (page === "delivery") await delivery(ctx);
  else if (page === "level") await level(main, ctx);
  else await viewer(main, ctx);
  document.body.dataset.loaded = "true";
}
start().catch((error) => {
  console.error(error);
  main.setAttribute("role", "alert");
  main.textContent = "审阅页加载失败 · " + error.message;
});
