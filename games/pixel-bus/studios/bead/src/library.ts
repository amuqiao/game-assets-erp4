import { ARCHIVE_BYTES } from "../../../src/shared/artwork/limits.ts";
import type { Pixels } from "../../../src/shared/artwork/pixels.ts";
import { encoded, type Item, type Local, original, search, tool } from "./api.ts";
import { picture } from "./import.ts";
import { trim } from "./trim.ts";
import { MAX_SIDE, type Rect } from "./work-image.ts";
export function el(id: string) {
  const node = document.getElementById(id);
  if (!node) throw Error(`缺少工作台元素 #${id}`);
  return node;
}
export const input = (id: string) => el(id) as HTMLInputElement;
export function showError(error: unknown) {
  el("message").textContent = error instanceof Error ? error.message : String(error);
}
export type Asset = {
  title: string;
  name: string;
  image: string;
  item?: Item;
  photo?: boolean;
  file?: File;
  work?: Blob;
  area?: Rect;
  key: string;
  width: number;
  height: number;
};
export const url = (image: string) => `data:image/png;base64,${image}`;
export function thumbnail(img: HTMLImageElement, entry: Asset) {
  if (!entry.work) {
    img.src = url(entry.image);
    return;
  }
  const src = URL.createObjectURL(entry.work);
  const release = () => URL.revokeObjectURL(src);
  img.addEventListener("load", release, { once: true });
  img.addEventListener("error", release, { once: true });
  img.src = src;
}
export function library<Draft extends { asset: Asset }>(
  select: (asset: Asset, pixels: Pixels, draft?: Draft) => boolean,
) {
  let kind = "artwork",
    page = 1,
    selected = "",
    listing = 0,
    opening = 0;
  const local: Asset[] = [];
  let active: Asset | undefined;
  const list = el("list");
  function mark() {
    for (const b of list.querySelectorAll<HTMLButtonElement>(".tile"))
      b.setAttribute("aria-pressed", String(b.dataset.key === selected));
  }
  async function open(entry: Asset, draft?: Draft) {
    const token = ++opening;
    try {
      let image = entry.work ? await encoded(entry.work) : entry.image;
      let file = entry.file;
      if (entry.item && (!entry.area || draft)) {
        const response = await fetch(original(entry.item.id));
        if (!response.ok) throw Error(`读取原件失败 ${response.status}`);
        const blob = await response.blob();
        const originalImage = await encoded(blob);
        if (draft && originalImage !== (file ? await encoded(file) : image)) throw Error("原件已变，无法恢复草稿");
        file = new File([blob], entry.title + ".png", { type: "image/png" });
        if (!entry.area) image = originalImage;
      }
      if (!file)
        file = new File([Uint8Array.from(atob(image), (c) => c.charCodeAt(0))], entry.title + ".png", {
          type: "image/png",
        });
      const img = new Image();
      img.src = url(image);
      await img.decode();
      if (token !== opening) return;
      if (img.naturalWidth > MAX_SIDE || img.naturalHeight > MAX_SIDE) throw Error(`原图边长不能超过 ${MAX_SIDE} 像素`);
      const canvas = document.createElement("canvas");
      const { naturalWidth: width, naturalHeight: height } = img;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw Error("无法读取工作图像素");
      ctx.drawImage(img, 0, 0);
      const pixels = { width, height, data: new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer) };
      canvas.width = canvas.height = 0;
      const next = { ...entry, image, file, width, height, work: entry.work ?? file };
      if (!select(next, pixels, draft)) return;
      active = next;
      input("recrop").disabled = false;
      selected = entry.key;
      mark();
    } catch (error) {
      if (token === opening) showError(error);
    }
  }
  function tile(entry: Asset) {
    const b = document.createElement("button");
    b.className = "tile";
    b.dataset.key = entry.key;
    const img = new Image();
    img.loading = "lazy";
    if (entry.item) img.src = original(entry.item.id);
    else thumbnail(img, entry);
    const label = document.createElement("span");
    label.textContent = entry.title;
    b.title = entry.name;
    const meta = document.createElement("small");
    img.onload = () => {
      meta.textContent = `${img.naturalWidth} × ${img.naturalHeight}`;
    };
    img.onerror = () => {
      meta.textContent = "图像不可读";
    };
    b.append(img, label, meta);
    b.onclick = () => open(entry);
    const card = document.createElement("div"),
      preview = document.createElement("button");
    card.className = "asset";
    preview.className = "peek";
    preview.textContent = "预览";
    preview.onclick = () => {
      const src = entry.work ? URL.createObjectURL(entry.work) : img.src;
      if (entry.work) el("inspect").addEventListener("close", () => URL.revokeObjectURL(src), { once: true });
      inspect(entry.title, src, undefined, () => void open(entry));
    };
    card.append(b, preview);
    list.append(card);
  }
  async function refresh() {
    const token = ++listing;
    const q = input("query").value.trim();
    list.replaceChildren();
    el("info").textContent = "读取中…";
    el("pages").hidden = true;
    for (const b of el("tabs").querySelectorAll("button"))
      b.setAttribute("aria-pressed", String(b.dataset.kind === kind));
    el("filters").hidden = kind === "local";
    el("filterSize").hidden = kind !== "artwork";
    el("localFilter").hidden = kind !== "local";
    if (kind === "local") {
      const type = input("localFilter").value;
      const found = local.filter((e) => e.title.includes(q) && (!type || type === (e.photo ? "photo" : "pixel")));
      el("info").textContent = found.length ? `当前页面 · ${found.length} 张` : "没有匹配的本地图片";
      found.forEach(tile);
    } else {
      try {
        const pending = input("filterReview").value === "PENDING";
        const data = await search(
          kind,
          q,
          page,
          input("filterSize").value,
          input("filterUsage").value,
          pending ? "PENDING" : "APPROVED",
        );
        if (token !== listing) return;
        el("info").textContent = `${pending ? "待审核 · 仅预览" : "已采用"} · ${data.total} 张`;
        for (const item of data.items)
          tile({
            title: item.title,
            key: item.id,
            name: `${item.title} · ${item.id}`,
            image: "",
            width: 0,
            height: 0,
            item,
          });
        const pages = Math.ceil(data.total / data.page_size);
        el("pages").hidden = pages < 2;
        input("next").disabled = page >= pages;
        input("prev").disabled = page === 1;
        el("page").textContent = `${page} / ${pages}`;
      } catch (error) {
        if (token === listing) el("info").textContent = String(error);
      }
    }
    mark();
  }
  function change(next: string) {
    opening++;
    kind = next;
    page = 1;
    input("query").value = "";
    input("localFilter").value = "";
    void refresh();
  }
  for (const b of el("tabs").querySelectorAll("button")) {
    const kind = b.dataset.kind;
    if (!kind) throw Error("未声明原料类型");
    b.onclick = () => change(kind);
  }
  el("prev").onclick = () => {
    page--;
    void refresh();
  };
  el("next").onclick = () => {
    page++;
    void refresh();
  };
  el("search").onsubmit = (e) => {
    e.preventDefault();
    page = 1;
    void refresh();
  };
  input("localFilter").onchange =
    input("filterSize").onchange =
    input("filterReview").onchange =
    input("filterUsage").onchange =
      () => {
        page = 1;
        void refresh();
      };
  let importing = false;
  async function ingest(files: File[], type = "auto") {
    if (!files.length) return;
    if (importing || document.querySelector("dialog[open]")) {
      showError("请先完成当前操作再导入");
      return;
    }
    importing = true;
    try {
      const entries: (Local & Pick<Asset, "photo" | "file" | "area" | "work">)[] = [];
      for (const file of files) {
        if (/\.zip$/i.test(file.name) && type !== "photo") {
          if (file.size > ARCHIVE_BYTES) throw Error("ZIP 超过 512 KiB");
          const zip = await tool<{ entries: Local[] }>("art_unpack", { archive: await encoded(file) });
          entries.push(...zip.entries);
        } else {
          const asPhoto = type === "photo" || (type === "auto" && /\.(jpe?g|webp)$/i.test(file.name));
          const prepared = await picture(file, asPhoto, files.length === 1);
          if (!prepared) return;
          const { photo } = prepared;
          entries.push({
            ...prepared,
            name: photo ? file.name.replace(/\.\w+$/, ".png") : file.name,
            title: file.name
              .replace(/\.\w+$/i, "")
              .replace(/--[a-z][a-z0-9_-]*$/, "")
              .slice(0, 20),
          });
        }
      }
      const batch = entries.map((e) => ({ ...e, width: 0, height: 0, key: crypto.randomUUID() }));
      local.unshift(...batch);
      change("local");
      if (batch[0]) await open(batch[0]);
    } catch (error) {
      showError(error);
    } finally {
      importing = false;
    }
  }
  el("recrop").onclick = async () => {
    if (importing || !active?.file) return;
    importing = true;
    const entry = active,
      file = active.file;
    try {
      const bitmap = await createImageBitmap(file);
      try {
        const longest = Math.max(entry.width, entry.height);
        const previousLimit = entry.area && longest < Math.max(entry.area.w, entry.area.h) ? longest : undefined;
        const chosen = await trim(bitmap, file, !!entry.photo, entry.area, !!entry.item, previousLimit);
        if (!chosen || active !== entry) return;
        const next = {
          ...entry,
          area: chosen.area,
          image: "",
          work: chosen.blob,
          photo: chosen.photo,
          key: crypto.randomUUID(),
        };
        if (!entry.item) {
          local.unshift(next);
          change("local");
        }
        await open(next);
      } finally {
        bitmap.close();
      }
    } catch (error) {
      showError(error);
    } finally {
      importing = false;
    }
  };
  input("files").onchange = (e) => {
    const field = e.target as HTMLInputElement;
    if (field.files) void ingest(Array.from(field.files), field.dataset.input);
    field.value = "";
  };
  const dialog = el("importDialog") as HTMLDialogElement;
  el("open").onclick = el("browse").onclick = () => dialog.showModal();
  for (const b of dialog.querySelectorAll<HTMLButtonElement>("button[data-input]"))
    b.onclick = () => {
      dialog.close();
      input("files").accept = b.dataset.input === "photo" ? ".png,.jpg,.jpeg,.webp" : ".png,.zip";
      input("files").dataset.input = b.dataset.input;
      el("files").click();
    };
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-close]"))
    b.onclick = () => b.closest("dialog")?.close();
  document.ondragover = (e) => e.preventDefault();
  document.ondrop = (e) => {
    e.preventDefault();
    if (e.dataTransfer) void ingest([...e.dataTransfer.files]);
  };
  void refresh();
  return (draft: Draft) => {
    const entry = draft.asset;
    if (!entry.item && !local.some((a) => a.key === entry.key)) local.unshift(entry);
    change(entry.item?.product_id ?? "local");
    void open(entry, draft);
  };
}

export function inspect(
  title: string,
  src: string,
  output?: string,
  apply?: () => void,
  frame?: { x: number; y: number; w: number; h: number },
) {
  const dialog = el("inspect") as HTMLDialogElement;
  el("inspectTitle").textContent = title;
  el("pair").replaceChildren();
  function add(data: string, label: string) {
    const fig = document.createElement("figure"),
      img = new Image(),
      caption = document.createElement("figcaption");
    img.src = data;
    img.alt = label;
    img.onload = () => {
      caption.textContent = label + " · " + img.naturalWidth + " × " + img.naturalHeight;
    };
    fig.append(img, caption);
    el("pair").append(fig);
  }
  add(src, "原料");
  if (output) add(output, "关卡画作");
  const wipe = el("wipe"),
    pair = el("pair");
  wipe.hidden = !frame;
  pair.hidden = !!frame;
  if (frame && output) {
    const { x, y, w, h } = frame;
    const before = el("before") as HTMLCanvasElement,
      after = el("after") as HTMLImageElement;
    before.width = w;
    before.height = h;
    const ctx = before.getContext("2d");
    if (!ctx) throw Error("无法预览取景");
    ctx.drawImage(el("photo") as HTMLImageElement, x, y, w, h, 0, 0, w, h);
    after.src = output;
    const split = el("split"),
      divider = input("divider");
    split.style.aspectRatio = w + "/" + h;
    split.style.width = `min(72vw, ${(62 * w) / h}vh)`;
    const adjust = () => split.style.setProperty("--cut", divider.value + "%");
    divider.value = "50";
    divider.oninput = adjust;
    adjust();
    const slide = (e: PointerEvent) => {
      const rect = split.getBoundingClientRect();
      divider.value = String(Math.round(((e.clientX - rect.left) * 100) / rect.width));
      adjust();
    };
    divider.onpointerdown = (e) => {
      e.preventDefault();
      divider.focus();
      divider.setPointerCapture(e.pointerId);
      slide(e);
    };
    divider.onpointermove = (e) => {
      if (divider.hasPointerCapture(e.pointerId)) slide(e);
    };
    const swap = el("parallel");
    swap.textContent = "并排查看完整原图";
    split.hidden = false;
    el("compareLabels").hidden = false;
    swap.onclick = () => {
      pair.hidden = !pair.hidden;
      split.hidden = el("compareLabels").hidden = !pair.hidden;
      swap.textContent = pair.hidden ? "并排查看完整原图" : "返回滑动对照";
    };
  }
  el("apply").hidden = !apply;
  el("apply").onclick = () => {
    dialog.close();
    apply?.();
  };
  dialog.showModal();
}
