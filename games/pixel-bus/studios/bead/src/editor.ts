import { PALETTE, paletteColor } from "../../../src/shared/core/palette.ts";
import { el, input } from "./library.ts";

export type Cell = { x: number; y: number };
type Region = { from: Cell; to: Cell };
const shortcuts: Record<string, string> = {
  v: "frame",
  m: "pan",
  b: "brush",
  g: "fill",
  i: "pick",
  e: "eraser",
  r: "select",
  t: "replace",
};

// 每一笔只记一份快照。提交时仅保留相对取景结果有变化的格子。
export function editor(render: () => void, refresh: () => void) {
  let base = "",
    cells: string[] = [],
    w = 0,
    mode = "frame",
    ink = "a",
    selection: Region | undefined;
  let stroke: { before: string; last: Cell } | undefined;
  const undo: string[] = [],
    redo: string[] = [];
  const dirty = () => cells.join("") !== base;
  const edits = () =>
    cells.flatMap((color, i) => (color === base[i] ? [] : [{ x: i % w, y: Math.floor(i / w), color }]));
  const index = ({ x, y }: Cell) => y * w + x;
  const buttons = el("tools").querySelectorAll("button");
  function sync() {
    const locked = dirty();
    for (const b of buttons) {
      b.setAttribute("aria-pressed", String(b.dataset.tool === mode));
      b.disabled = b.dataset.tool === "frame" ? locked : b.dataset.tool !== "pan" && !base;
    }
    for (const id of ["x", "y", "center", "merge", "composition", "suggest"])
      input(id).disabled = locked || (!base && id === "suggest");
    for (const b of document.querySelectorAll<HTMLButtonElement>("#sizes button, #map, #scale, #limit")) {
      if (locked && !b.disabled) {
        b.disabled = true;
        b.dataset.locked = "true";
      }
      if (!locked && b.dataset.locked) {
        b.disabled = false;
        delete b.dataset.locked;
      }
    }
    input("undo").disabled = !undo.length;
    input("redo").disabled = !redo.length;
    el("deselect").hidden = !selection;
    el("discard").textContent = locked ? "放弃修改" : "返回取景";
    el("dirty").textContent = locked ? `修改 ${edits().length} 格 · 取景已锁定` : selection ? "仅编辑选区" : "";
    el("paintbar").hidden = mode === "frame" || (!locked && mode === "pan");
    el("suggestions").hidden = !el("paintbar").hidden;
    el("stage").dataset.tool = mode;
    el("ink").textContent = ink + " · " + paletteColor(ink).title;
    for (const b of el("palette").querySelectorAll("button"))
      b.setAttribute("aria-pressed", String(b.dataset.key === ink));
    render();
  }
  function use(name: string) {
    if ([...buttons].some((b) => b.dataset.tool === name && !b.disabled)) {
      mode = name;
      if (mode === "frame") selection = undefined;
      sync();
    }
  }
  function choose(key: string) {
    ink = key;
    if (!["fill", "replace", "brush"].includes(mode)) use("brush");
    else sync();
  }
  for (const c of PALETTE) {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.key = c.key;
    b.style.backgroundColor = c.hex;
    b.title = c.key + " · " + c.title + " " + c.hex;
    b.onclick = () => choose(c.key);
    el("palette").append(b);
  }
  function inside(i: number) {
    if (!selection) return true;
    const { from: a, to: b } = selection,
      x = i % w,
      y = Math.floor(i / w);
    return x >= Math.min(a.x, b.x) && x <= Math.max(a.x, b.x) && y >= Math.min(a.y, b.y) && y <= Math.max(a.y, b.y);
  }
  function down(p: Cell) {
    const at = index(p),
      old = cells[at];
    if (!old) return;
    if (mode === "pick") {
      if (old !== ".") choose(old);
      return;
    }
    if (mode === "select") {
      selection = { from: p, to: p };
      sync();
      return;
    }
    if (!inside(at)) return;
    stroke = { before: cells.join(""), last: p };
    if (mode === "replace") cells = cells.map((k, i) => (k === old && inside(i) ? ink : k));
    else if (mode === "fill" && old !== ink) {
      const todo = [at];
      while (todo.length) {
        const i = todo.pop();
        if (i === undefined || cells[i] !== old || !inside(i)) continue;
        cells[i] = ink;
        todo.push(i - w, i + w);
        if (i % w) todo.push(i - 1);
        if (i % w < w - 1) todo.push(i + 1);
      }
    } else move(p);
    render();
  }
  function move(p: Cell) {
    if (mode === "select" && selection) {
      selection.to = p;
      render();
      return;
    }
    if (!stroke || !["brush", "eraser"].includes(mode)) return;
    const a = stroke.last,
      dx = p.x - a.x,
      dy = p.y - a.y,
      n = Math.max(1, Math.abs(dx), Math.abs(dy));
    for (let k = 0; k <= n; k++) {
      const i = index({ x: a.x + Math.round((dx * k) / n), y: a.y + Math.round((dy * k) / n) });
      if (inside(i)) cells[i] = mode === "brush" ? ink : ".";
    }
    stroke.last = p;
    render();
  }
  function end() {
    const before = stroke?.before;
    stroke = undefined;
    if (!before || before === cells.join("")) return;
    undo.push(before);
    redo.length = 0;
    sync();
    refresh();
  }
  function travel(from: string[], to: string[]) {
    const state = from.pop();
    if (!state) return;
    to.push(cells.join(""));
    cells = [...state];
    sync();
    refresh();
  }
  function reset(rows: string[]) {
    base = rows.join("");
    cells = [...base];
    w = rows[0]?.length ?? 0;
    undo.length = redo.length = 0;
    selection = stroke = undefined;
    if (!base || mode !== "pan") mode = "frame";
    sync();
  }
  const leave = () => !dirty() || window.confirm("放弃当前逐格修改，返回原始取景？");
  for (const b of buttons) b.onclick = () => use(String(b.dataset.tool));
  el("undo").onclick = () => travel(undo, redo);
  el("redo").onclick = () => travel(redo, undo);
  el("deselect").onclick = () => {
    selection = undefined;
    sync();
  };
  el("discard").onclick = () => {
    if (!leave()) return;
    const changed = dirty();
    cells = [...base];
    undo.length = redo.length = 0;
    mode = "frame";
    selection = undefined;
    sync();
    if (changed) refresh();
  };
  window.addEventListener("keydown", (e) => {
    if (document.querySelector("dialog[open]") || (e.target as HTMLElement).closest("input,select,textarea") || stroke)
      return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k === "z") {
        e.preventDefault();
        el(e.shiftKey ? "redo" : "undo").click();
      }
      return;
    }
    if (k === "escape") el("deselect").click();
    const tool = shortcuts[k];
    if (tool && !e.altKey) use(tool);
  });
  function restore(patches: (Cell & { color: string })[]) {
    if (!patches.length) return;
    undo.push(base);
    for (const p of patches) cells[index(p)] = p.color;
    mode = "brush";
    sync();
    refresh();
  }
  return {
    down,
    move,
    end,
    reset,
    leave,
    choose,
    edits,
    dirty,
    restore,
    base: () => base,
    mode: () => mode,
    selection: () => selection,
    cells: () => cells,
  };
}
