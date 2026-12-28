import { preview as computePreview, sample } from "../../../src/shared/artwork/crop.ts";
import { INLINE_BYTES } from "../../../src/shared/artwork/limits.ts";
import type { Pixels } from "../../../src/shared/artwork/pixels.ts";
import type { ImportComposition } from "../../../src/shared/artwork/sizes.ts";
import { paletteColor } from "../../../src/shared/core/palette.ts";
import { JOB_NAMESPACE } from "../../../src/shared/game.ts";
import { DEFAULT_SIZE, SIZE_PRESETS, sizePreset } from "../../../src/shared/sizes.ts";
import { produce, register, type Submission } from "./api.ts";
import { type Draft, drafts, removeDraft, saveDraft } from "./drafts.ts";
import { type Asset, el, input, inspect, library, showError, thumbnail, url } from "./library.ts";
import { framePlans } from "./plans.ts";
import { type Analysis, showReadings } from "./readings.ts";
import { viewport } from "./viewport.ts";

type Preview = ReturnType<typeof computePreview>;
let pixels: Pixels | undefined;
let expectedRows: string[] = [];
declare const USAGES: Record<string, string>;
for (const [key, title] of Object.entries(USAGES)) {
  el("usage").append(new Option(title, key));
  el("originalUsage").append(new Option(title, key));
}
let asset: Asset | undefined,
  size = sizePreset(DEFAULT_SIZE),
  valid = false,
  revision = 0,
  timer = 0,
  busy = false;
let key = crypto.randomUUID(),
  submitted = false;
let pending: Draft | undefined,
  draftId: string = crypto.randomUUID(),
  initializing = false;
let storedEdit: Draft | undefined;
function canReframe() {
  if (!view.edit.dirty() || submitted || storedEdit?.id === draftId) return true;
  showError("当前修整尚未保存，请在本机草稿保存成功后换框。也可撤销或主动放弃修改。");
  return false;
}
const view = viewport(
  (editing) => schedule(false, editing),
  canReframe,
  () => {
    // 一切修改都已在落笔时按旧坐标写进旧稿。改变取景从这里分出新稿。
    draftId = crypto.randomUUID();
    el("saved").textContent = "原稿保留在本机草稿";
  },
);
const result = el("result") as HTMLCanvasElement;
const approx = () => input("map").checked;
const scale = () => (approx() ? Number(input("scale").value) : 1);
const isParent = () => asset?.item?.product_id === "artwork";
function settings() {
  return {
    ...view.coords(),
    size: size.key,
    composition: input("composition").value as ImportComposition,
    map: approx(),
    scale: scale(),
    merge: input("merge").checked,
    ...(input("merge").checked ? { limit: Number(input("limit").value) } : {}),
  };
}
function patch() {
  const edits = view.edit.edits();
  return edits.length ? { edits } : {};
}
function controls() {
  const previewOnly = asset?.item && asset.item.review?.status !== "APPROVED";
  const ready =
    !previewOnly &&
    !!asset &&
    valid &&
    !busy &&
    !!input("title").value.trim() &&
    (!!asset.item || !!input("source").value.trim());
  input("copy").disabled = !ready;
  el("submit").textContent = previewOnly
    ? "审核采用后可生成"
    : submitted
      ? "已提交"
      : !asset?.item && asset && valid && !input("source").value.trim()
        ? "请先填写授权"
        : "生成待审核件";
  input("submit").disabled = !ready || submitted;
  input("register").disabled = busy || !asset || !!asset.item || !input("originalUsage").value;
}
function changed() {
  key = crypto.randomUUID();
  submitted = false;
  el("message").textContent = "";
  controls();
}
function body(): Submission {
  if (!asset || !pixels || !valid) throw Error("请等待成图通过准入");
  const { image, area } = asset;
  const bytes = asset.work?.size;
  let origin: Submission["params"];
  if (asset.item) origin = { [isParent() ? "parent" : "painting"]: asset.item.id };
  else {
    const source = input("source").value.trim();
    if (bytes !== undefined && bytes <= INLINE_BYTES) origin = { source, image };
    else {
      const raw = sample(pixels, settings());
      if (typeof raw === "string") throw Error(raw);
      origin = {
        source,
        samples: { width: pixels.width, height: pixels.height, rgba: btoa(String.fromCharCode(...raw)) },
      };
    }
  }
  return {
    type: `${JOB_NAMESPACE}.art_process`,
    params: {
      ...origin,
      ...(area ? { area: { x: area.x, y: area.y, width: area.w, height: area.h } } : {}),
      expected_rows: expectedRows,
      ...settings(),
      ...patch(),
      title: input("title").value.trim(),
      ...(!isParent() ? { usage: input("usage").value } : {}),
    },
  };
}
function draw(canvas: HTMLCanvasElement, rows: string[]) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("无法初始化预览画布");
  canvas.width = size.width;
  canvas.height = size.height;
  rows.forEach((row, y) => {
    [...row].forEach((k, x) => {
      if (k === ".") return;
      ctx.fillStyle = paletteColor(k).hex;
      ctx.fillRect(x, y, 1, 1);
    });
  });
}
function candidates(list: Preview["candidates"]) {
  const choices = el("choices");
  choices.replaceChildren();
  for (const entry of list) {
    const button = document.createElement("button");
    const canvas = document.createElement("canvas");
    draw(canvas, entry.rows);
    button.append(canvas);
    const label = document.createElement("span");
    label.append(
      `X ${entry.x} · Y ${entry.y}`,
      document.createElement("br"),
      `${entry.colors} 色 · ${entry.admitted ? "可用" : "未通过"}`,
    );
    button.append(label);
    button.title = `四边颜色跳变 ${entry.cuts} 次`;
    button.onclick = () => {
      choices.replaceChildren();
      el("suggest").textContent = "候选取景";
      view.place(entry.x, entry.y);
    };
    choices.append(button);
  }
  el("suggest").textContent = "返回色板";
  if (!list.length) choices.textContent = "没有可预览的候选，请检查画幅和色卡。";
}
let shown: Analysis | null = null;
function display(preview: Preview) {
  expectedRows = preview.rows;
  valid = preview.problems.length === 0 && !!preview.rows.length;
  el("issues").textContent = preview.problems.join(" · ");
  el("status").textContent = valid ? "通过准入" : "未通过";
  el("status").classList.toggle("ok", valid);
  if (preview.rows.length) {
    result.hidden = false;
    input("pinFrame").disabled = input("compare").disabled = false;
    el("counts").hidden = false;
    el("usageList").replaceChildren();
    el("placeholder").hidden = true;
    draw(result, preview.rows);
    el("report").hidden = false;
    el("summary").textContent =
      `${preview.colors} 色 / ${size.colors.min}–${size.colors.max} 色 · 空格 ${preview.empty} · 合色 ${preview.merges.length} 次`;
    el("checks").replaceChildren();
    for (const c of preview.checks) {
      const line = document.createElement("div");
      line.textContent = `${(c.ok ? "✓ " : "× ") + c.title}　${c.actual}（${c.expected}）`;
      el("checks").append(line);
    }
    el("checks").append(preview.merges.join("，"));
    const analysis = preview.analysis;
    if (!analysis) throw Error("成图缺少用色分析");
    el("structure").hidden = el("lines").hidden = false;
    shown = analysis;
    view.markSingles(analysis.single_cells);
    showReadings(preview.rows, analysis, view.edit.choose, view.focus, view.edit.replaceColor);
    if (analysis.pairs.some((p) => p.delta_e < analysis.threshold)) (el("report") as HTMLDetailsElement).open = true;
  }
  controls();
}
const memo = new Map<string, Preview>();
function schedule(suggest: boolean, editing = false) {
  const token = ++revision;
  clearTimeout(timer);
  if (!suggest) {
    valid = false;
    changed();
    if (editing) cache();
    el("issues").textContent = "";
    result.hidden = true;
    input("pinFrame").disabled = input("compare").disabled = true;
    shown = null;
    view.markSingles([]);
    el("structure").hidden = el("lines").hidden = el("counts").hidden = true;
    view.focus();
    el("placeholder").hidden = false;
    el("report").hidden = true;
    el("swatches").replaceChildren();
    el("status").classList.remove("ok");
    if (!asset) return;
    el("status").textContent = "检查中…";
    if (asset.width < size.width || asset.height < size.height) {
      input("suggest").disabled = true;
      el("status").textContent = "原图太小";
      el("issues").textContent = "原图无法容纳最小画幅，请换用更大的母版。";
      return;
    }
  }
  if (!asset) return;
  input("suggest").disabled = true;
  const options = { ...settings(), ...(suggest ? {} : patch()), suggest };
  const source = pixels;
  if (!source) return;
  const memoKey = JSON.stringify(options);
  const cachePosition = !initializing && !editing && !suggest;
  const restoring = pending;
  pending = undefined;
  timer = window.setTimeout(() => {
    try {
      if (cachePosition) cache();
      const preview = memo.get(memoKey) ?? computePreview(source, options, suggest);
      if (token !== revision) return;
      const oldest = memo.keys().next();
      if (memo.size >= 24 && !oldest.done) memo.delete(oldest.value);
      memo.set(memoKey, preview);
      if (!editing && !suggest) view.edit.reset(preview.rows);
      if (!suggest) display(preview);
      if (restoring) {
        const d = restoring;
        if (d.base && view.edit.base() !== d.base) throw Error("重新取景结果与草稿不同，未应用修改");
        view.edit.restore(d.edits);
      }
      if (suggest) candidates(preview.candidates);
    } catch (e) {
      if (token === revision && suggest) {
        showError(e);
        return;
      }
      if (token === revision) {
        valid = false;
        controls();
        showError(e);
        el("status").textContent = "检查失败";
      }
    } finally {
      if (token === revision) input("suggest").disabled = !view.edit.base();
    }
  }, 35);
}
function reset(newImage = false) {
  const range = input("limit");
  if (newImage || range.max !== String(size.colors.max)) {
    range.min = String(size.colors.min);
    range.max = String(size.colors.max);
    range.value = range.max;
  }
  el("limitRow").hidden = !input("merge").checked;
  el("limitValue").textContent = range.value + " 色";
  const max = asset ? Math.floor(Math.min(asset.width / size.width, asset.height / size.height)) : 1;
  input("scale").max = String(Math.max(1, max));
  input("scale").title = `可用范围 1–${Math.max(1, max)}`;
  input("scale").disabled = max <= 1;
  if (newImage || !approx()) input("scale").value = newImage && approx() ? String(Math.max(1, max)) : "1";
  else input("scale").value = String(Math.max(1, Math.min(max, Math.round(scale()))));
  const slider = input("spanScale");
  slider.max = input("scale").max;
  slider.value = input("scale").value;
  slider.disabled = max <= 1;
  slider.hidden = !approx();
  el("scaleRow").hidden = el("mapping").hidden = !approx();
  for (const b of el("sizes").querySelectorAll("button"))
    b.setAttribute("aria-pressed", String(b.dataset.key === size.key));
  el("choices").textContent = "";
  el("suggest").textContent = "候选取景";
  view.setFrame(size.width, size.height, scale(), newImage);
}
for (const s of SIZE_PRESETS) {
  el("filterSize").append(new Option(s.width + "×" + s.height, s.key));
  const b = document.createElement("button");
  b.textContent = `${s.width}×${s.height}`;
  b.dataset.key = s.key;
  b.title = `${s.colors.min}–${s.colors.max} 色 · ${s.fill === "sparse" ? "可留空" : "默认铺满"}`;
  b.onclick = () => {
    if (size === s || !canReframe()) return;
    size = s;
    reset();
  };
  el("sizes").append(b);
}
input("composition").onchange = () => {
  // 主体与场景只影响准入，保留同一框内的修整和撤销记录。
  el("choices").replaceChildren();
  el("suggest").textContent = "候选取景";
  schedule(false, !!view.edit.base());
};
for (const id of ["map", "scale", "merge", "limit"] as const)
  input(id).onchange = () => {
    if (!canReframe()) {
      if (lastEdit) {
        if (id === "map" || id === "merge") input(id).checked = lastEdit.params[id];
        else input(id).value = String(lastEdit.params[id] ?? size.colors.max);
        el("limitValue").textContent = input("limit").value + " 色";
      }
      return;
    }
    reset();
  };
input("spanScale").oninput = () => {
  if (!canReframe()) {
    input("spanScale").value = input("scale").value;
    return;
  }
  input("scale").value = input("spanScale").value;
  reset();
};
input("limit").oninput = () => {
  el("limitValue").textContent = input("limit").value + " 色";
};
for (const id of ["title", "source", "usage", "originalUsage"])
  input(id).oninput = () => {
    changed();
    cache();
  };
el("suggest").onclick = () => {
  if (el("choices").hasChildNodes()) {
    el("choices").replaceChildren();
    el("suggest").textContent = "候选取景";
  } else schedule(true);
};
function link(path: string, text: string) {
  const a = document.createElement("a");
  a.target = "_blank";
  a.rel = "noopener";
  a.href = `/games/pixel-bus/${path}`;
  a.textContent = `${text} ↗`;
  return a;
}
for (const [key, title] of Object.entries(USAGES)) el("filterUsage").append(new Option(title, key));
const restore = library<Draft>((next, raster, draft) => {
  if (!canReframe()) return false;
  memo.clear();
  draftId = draft?.id ?? crypto.randomUUID();
  initializing = true;
  el("saved").textContent = "";
  view.edit.reset([]);
  const sameFile = !draft && asset?.file && next.file === asset.file;
  pixels = raster;
  asset = next;
  const parent = next.item?.product_id === "artwork" ? next.item : undefined;
  el("name").textContent = asset.title;
  if (!sameFile) input("title").value = asset.title.slice(0, 20);
  input("map").disabled = isParent();
  input("map").checked = !!next.photo;
  input("merge").checked = !!next.photo;
  input("composition").value = parent ? (parent.attributes.transparent ? "SUBJECT" : "SCENE") : "PRESET";
  const originalUsage = String(next.item?.attributes.usage ?? "experiment");
  const limited = !!parent || originalUsage !== "production";
  input("usage").disabled = limited;
  for (const option of (el("usage") as HTMLSelectElement).options)
    option.disabled = limited ? option.value !== originalUsage : option.value === "benchmark";
  if (!sameFile || limited) input("usage").value = originalUsage;
  if (!sameFile) input("originalUsage").value = draft?.originalUsage ?? "";
  el("local").hidden = !!asset.item;
  if (!sameFile) input("source").value = "";
  el("origin").replaceChildren(
    asset.item
      ? link(`items/${asset.item.id}`, isParent() ? "继承原件用途 · 查看原件" : "查看来源画作")
      : next.work && next.work.size > INLINE_BYTES
        ? "本地试验仅提交框内采样。正式取景请先登记母版并审核。"
        : "本地试验提交工作 PNG。正式取景请先登记母版并审核。",
  );
  const available = SIZE_PRESETS.filter((s) => s.width <= next.width && s.height <= next.height);
  size = available.at(-1) ?? sizePreset(DEFAULT_SIZE);
  for (const b of el("sizes").querySelectorAll("button")) b.disabled = !available.some((s) => s.key === b.dataset.key);
  view.source(url(asset.image), asset.width, asset.height);
  if (draft) {
    const d = draft.params;
    const preset = available.find((s) => s.key === d.size);
    if (!preset) throw Error("草稿画幅不可用");
    size = preset;
    for (const id of ["source", "title"] as const) input(id).value = draft[id];
    if (!limited && draft.usage === "experiment") input("usage").value = draft.usage;
    input("map").checked = d.map;
    input("merge").checked = d.merge;
    input("scale").value = String(d.scale);
    input("composition").value = d.composition;
    reset();
    input("limit").value = String(d.limit ?? size.colors.max);
    el("limitValue").textContent = input("limit").value + " 色";
    pending = draft;
    view.place(d.x, d.y, true);
  } else reset(true);
  initializing = false;
  el("saved").textContent = draft ? "已打开草稿" : "";
  if (!draft && next.area) cache();
  return true;
});
el("compare").onclick = () => {
  if (asset && !result.hidden) {
    const { x, y } = view.coords(),
      s = scale();
    inspect(asset.title, url(asset.image), result.toDataURL(), undefined, {
      x,
      y,
      w: size.width * s,
      h: size.height * s,
    });
  }
};
let saving = 0;
let lastEdit: Draft | undefined;
function currentDraft(): Draft {
  if (!asset) throw Error("请选择原图");
  return {
    id: draftId,
    asset,
    time: Date.now(),
    title: input("title").value,
    source: input("source").value,
    usage: input("usage").value,
    originalUsage: input("originalUsage").value,
    params: settings(),
    base: view.edit.base(),
    edits: view.edit.edits(),
  };
}
framePlans(
  currentDraft,
  () => {
    if (!shown) throw Error("请等待成图检查完成");
    return {
      image: result.toDataURL(),
      admitted: valid,
      colors: new Set(view.edit.cells().filter((c) => c !== ".")).size,
      beads: shown.beads,
    };
  },
  restore,
);
function cache() {
  if (!asset || initializing || pending) return;
  const data = currentDraft();
  const id = data.id,
    stamp = ++saving;
  lastEdit = data;
  storedEdit = undefined;
  el("saved").textContent = "保存中…";
  void saveDraft(data)
    .then(() => {
      if (id === draftId && stamp === saving) {
        storedEdit = data;
        el("saved").textContent = "已存本机";
      }
    })
    .catch((e) => {
      el("saved").textContent = "缓存失败，请勿关闭页面";
      showError(e);
    });
}
el("drafts").onclick = async () => {
  try {
    const dialog = el("history") as HTMLDialogElement,
      records = el("records");
    records.replaceChildren();
    for (const d of await drafts()) {
      if (d.snapshot) continue;
      const row = document.createElement("div"),
        pic = new Image(),
        open = document.createElement("button"),
        del = document.createElement("button");
      thumbnail(pic, d.asset);
      open.textContent =
        d.title +
        " · " +
        d.params.size.slice(1) +
        " · (" +
        d.params.x +
        "," +
        d.params.y +
        ")" +
        " · " +
        d.edits.length +
        " 格修改 · " +
        new Date(d.time).toLocaleString();
      open.onclick = () => {
        dialog.close();
        restore(d);
      };
      del.textContent = "删除";
      del.onclick = async () => {
        if (!window.confirm("删除这一份本机草稿？")) return;
        try {
          await removeDraft(d.id);
          row.remove();
          if (d.id === draftId) {
            storedEdit = undefined;
            el("saved").textContent = "草稿已删除";
          }
        } catch (e) {
          dialog.close();
          showError(e);
        }
      };
      row.append(pic, open, del);
      records.append(row);
    }
    if (!records.children.length) records.textContent = "暂无草稿。调整取景或编辑时自动保存。";
    dialog.showModal();
  } catch (e) {
    showError(e);
  }
};
el("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(JSON.stringify(body(), null, 2));
    el("message").textContent = "已复制 submitJob 请求体";
  } catch (e) {
    showError(e);
  }
};
async function save(raw: boolean) {
  if (!asset || busy) return;
  const current = key;
  busy = true;
  controls();
  try {
    const answer = raw
      ? await register(asset, asset.key, input("originalUsage").value)
      : await produce(body(), current);
    if (!raw && key === current) submitted = true;
    el("message").replaceChildren(
      link((raw ? "items/" : "jobs/") + answer.id, raw ? "原图已登记，前往审核" : "已提交，查看生产记录"),
    );
  } catch (e) {
    showError(e);
  } finally {
    busy = false;
    controls();
  }
}
el("submit").onclick = () => save(false);
el("register").onclick = () => save(true);
reset();
