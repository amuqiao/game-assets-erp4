// 学习版的灰盒画面（B2-0018 §6–§8）：圆角矩形车 + 数字、方块珠子、虚线车位。只画，不判规则、不走时钟。
// 位置一律读快照（presenter 的 carPoint / beadPoint）；装饰（抬起、尾迹、弹跳、闪光、碎壳……）按槽的记录（`Fx`）画，
// 记录来自 cue → 槽表（slots.ts）。颜色与阈值读主题。坐标先按参考舞台（参考像素）算，再乘渲染倍数 `k`。
import type Phaser from "phaser";
import {
  type CarView,
  carHalf,
  cellCentre,
  cellSize,
  EMPTY_CELL,
  type Game,
  type Level,
  type Rect,
  STAGE_SIZE,
  type Theme,
} from "../../../src/shared/index.ts";
import { FEEDBACK_TICKS, Labels } from "../scene/draw.ts";
import { queueCars } from "../targets.ts";
import { feedbackText, TOOL_TITLES } from "../texts.ts";
import { dashedRect, hexNumber, inkOn, lerpColor, tickMark } from "./draw-util.ts";
import type { Fx } from "./fx.ts";
import {
  cancelBar,
  POPUP,
  POPUP_PRIMARY,
  POPUP_SECONDARY,
  POPUP_SINGLE,
  restartButton,
  toolButton,
} from "./geometry.ts";
import { pairKey } from "./slots.ts";
import {
  attemptText,
  CANCEL_LABEL,
  causeText,
  dispatchedText,
  FAILED_TITLE,
  FAST_LABEL,
  GIVE_UP_LABEL,
  pickBanner,
  progressText,
  RESTART_LABEL,
  REVIVE_TITLE,
  reviveLabel,
  UNLOCK_LABEL,
  WON_TITLE,
  winStats,
} from "./texts.ts";
import type { ViewInfo } from "./view-info.ts";

type Layer = "board" | "queue" | "ui" | "popup";
const LAYERS: Record<Layer, { depth: number; labels: number }> = {
  board: { depth: 0, labels: 32 },
  queue: { depth: 5, labels: 64 },
  ui: { depth: 10, labels: 20 },
  popup: { depth: 20, labels: 10 },
};
/** 在途珠子与压暗层各自的画布深度：珠子在车位之上，压暗盖住它们但不盖队列。 */
const FLY_DEPTH = 3;
const DIM_DEPTH = 4;

/** 车身的变换：缩放、旋转、位移（参考像素）。 */
interface Tf {
  s: number;
  rot: number;
  dx: number;
  dy: number;
}
const IDENTITY: Tf = { s: 1, rot: 0, dx: 0, dy: 0 };

/** 画面状态：×2 是否开着。 */
export interface PaintState {
  readonly fast: boolean;
}

export class LearnPainter {
  private readonly graphics: Record<Layer, Phaser.GameObjects.Graphics>;
  private readonly labels: Record<Layer, Labels>;
  private readonly fly: Phaser.GameObjects.Graphics;
  private readonly dim: Phaser.GameObjects.Graphics;
  private readonly k: number;
  private readonly palette: Map<string, number>;
  private readonly c: Record<keyof Theme["colors"], number>;
  private readonly theme: Theme;
  private readonly fx: Fx;
  private readonly freezeTotal = new Map<string, number>();
  private trail: { x: number; y: number; born: number; color: number }[] = [];
  private readonly sampled = new Map<string, number>();
  private attempt = 0;
  /** 任选模式的整体上移量（参考像素）：画作、车位、车队一起上移；顶栏、道具栏、横幅、弹窗不动。 */
  private shiftY = 0;

  constructor(scene: Phaser.Scene, level: Level, k: number, theme: Theme, fx: Fx) {
    const make = (l: Layer) => ({
      g: scene.add.graphics().setDepth(LAYERS[l].depth),
      t: new Labels(scene, LAYERS[l].labels, LAYERS[l].depth + 1),
    });
    const board = make("board");
    const queue = make("queue");
    const ui = make("ui");
    const popup = make("popup");
    this.graphics = { board: board.g, queue: queue.g, ui: ui.g, popup: popup.g };
    this.labels = { board: board.t, queue: queue.t, ui: ui.t, popup: popup.t };
    this.fly = scene.add.graphics().setDepth(FLY_DEPTH);
    this.dim = scene.add.graphics().setDepth(DIM_DEPTH);
    this.k = k;
    this.theme = theme;
    this.fx = fx;
    this.palette = new Map(Object.entries(level.artwork.palette).map(([key, hex]) => [key, hexNumber(hex)]));
    this.c = Object.fromEntries(Object.entries(theme.colors).map(([key, hex]) => [key, hexNumber(hex)])) as Record<
      keyof Theme["colors"],
      number
    >;
  }

  draw(game: Game, view: ViewInfo, state: PaintState): void {
    if (view.attempt !== this.attempt) {
      this.attempt = view.attempt;
      this.freezeTotal.clear();
      this.trail = [];
      this.sampled.clear();
    }
    for (const layer of Object.keys(this.graphics) as Layer[]) {
      this.graphics[layer].clear();
      this.labels[layer].begin();
    }
    this.fly.clear();
    this.dim.clear();
    const pickP = this.fx.pickProgress();
    const shiftY = game.layout.pickShift * pickP;
    this.shiftY = shiftY;
    for (const g of [this.graphics.board, this.graphics.queue, this.fly]) g.setY(-shiftY * this.k);
    const boxes = new Map(queueCars(game).map((b) => [b.id, b]));
    this.artwork(game);
    this.docks(game);
    this.trails(game);
    this.dockCars(game);
    this.beadsInFlight(game);
    this.dimming(game, pickP);
    this.queue(game, boxes, pickP);
    this.hud(game, view);
    this.toolbar(game, state, pickP);
    this.messages(game, view, pickP);
    this.popups(game, view);
    for (const labels of Object.values(this.labels)) labels.end();
  }

  // ---- 基础 ----------------------------------------------------------------------------------------------------

  private color(key: string): number {
    const c = this.palette.get(key);
    if (c === undefined) throw new Error(`learn: colour ${key} is not in the level's palette`);
    return c;
  }

  private rect(g: Phaser.GameObjects.Graphics, r: Rect, fill: number, alpha = 1, radius = 8): void {
    const k = this.k;
    g.fillStyle(fill, alpha).fillRoundedRect(r.x * k, r.y * k, r.w * k, r.h * k, radius * k);
  }

  private outline(g: Phaser.GameObjects.Graphics, r: Rect, color: number, width = 2, radius = 8, alpha = 1): void {
    const k = this.k;
    g.lineStyle(width * k, color, alpha).strokeRoundedRect(r.x * k, r.y * k, r.w * k, r.h * k, radius * k);
  }

  private text(layer: Layer, x: number, y: number, text: string, size: number, color = "#ffffff"): void {
    const lift = layer === "ui" || layer === "popup" ? 0 : this.shiftY;
    this.labels[layer].put(x * this.k, (y - lift) * this.k, text, size * this.k, color);
  }

  /** 在 `box` 的中心画一个带缩放 / 旋转 / 位移的局部坐标系，`draw` 收到以原点为中心的局部矩形。 */
  private withTf(g: Phaser.GameObjects.Graphics, box: Rect, tf: Tf, draw: (local: Rect) => void): void {
    const k = this.k;
    g.save();
    g.translateCanvas((box.x + box.w / 2 + tf.dx) * k, (box.y + box.h / 2 + tf.dy) * k);
    if (tf.rot !== 0) g.rotateCanvas(tf.rot);
    if (tf.s !== 1) g.scaleCanvas(tf.s, tf.s);
    draw({ x: -box.w / 2, y: -box.h / 2, w: box.w, h: box.h });
    g.restore();
  }

  private carBox(game: Game, at: { x: number; y: number }): Rect {
    const half = carHalf(game.layout);
    return { x: (at.x - half.w) / 10, y: (at.y - half.h) / 10, w: half.w / 5, h: half.h / 5 };
  }

  // ---- 顶栏、画作、车位 ----------------------------------------------------------------------------------------

  private hud(game: Game, view: ViewInfo): void {
    const hud = game.layout.hud;
    const mid = hud.y + hud.h / 2;
    this.text("ui", hud.x + 56, mid, attemptText(view.attempt), 14, "#C9CED8");
    this.text("ui", hud.x + hud.w / 2 + 20, mid, dispatchedText(game.session.dispatched, game.cars), 14, "#FFFFFF");
    const r = restartButton(game.layout);
    this.outline(this.graphics.ui, r, this.c.dockDash, 1.5, 8);
    this.text("ui", r.x + r.w / 2, r.y + r.h / 2, RESTART_LABEL, 13, "#FFFFFF");
  }

  private artwork(game: Game): void {
    const { width: W, height: H, rows } = game.level.artwork;
    const layout = game.layout;
    const art = layout.art;
    const size = cellSize(layout, W, H);
    const k = this.k;
    const g = this.graphics.board;
    this.rect(g, art, this.c.panel, 1, 10);
    const gone = new Set<number>();
    for (const lock of game.session.locks) if (game.presenter.beadLeftCell(lock.seq)) gone.add(lock.r * W + lock.c);
    rows.forEach((row, r) => {
      for (let c = 0; c < W; c++) {
        const key = row[c] as string;
        if (key === EMPTY_CELL || gone.has(r * W + c)) continue;
        const at = cellCentre(layout, r, c, W, H);
        g.fillStyle(this.color(key), 1).fillRect((at.x - size / 2) * k, (at.y - size / 2) * k, size * k, size * k);
      }
    });
  }

  private docks(game: Game): void {
    const s = game.session;
    const g = this.graphics.board;
    const k = this.k;
    const now = this.fx.now;
    const warn = this.fx.get("dock.warn", "docks");
    const warnOn = warn?.state === "on";
    const warnE = this.fx.e("dock.warn", "docks");
    game.layout.docks.forEach((r, d) => {
      const open = s.open[d] === true;
      if (!open) {
        // 第六车位：锁定时灰虚线 +「解锁」；点它 = 工具 sixth。开放演出里虚线渐亮。
        const p = this.fx.e("sixth.open", "dock");
        const shake = this.shake("tool.deny", "sixth");
        const box = { ...r, x: r.x + shake };
        dashedRect(g, box, k, this.c.dockDash, 0.3 + 0.7 * (p ?? 0));
        if (p === null || p < 0.5)
          this.text("board", box.x + box.w / 2, box.y + box.h / 2, UNLOCK_LABEL, 14, "#8A8F9C");
        return;
      }
      if (warnOn && warnE !== null) {
        // 首帧亮红，ease-out 到柔红保持；恢复（off）当 tick 变白。
        const alpha = 1 + (this.theme.warnSoftAlpha - 1) * warnE;
        // 红框比车位略大一圈：车停进来以后还能看到它。
        const ring = { x: r.x - 3, y: r.y - 3, w: r.w + 6, h: r.h + 6 };
        this.rect(g, ring, this.c.warnBright, alpha * 0.14, 8);
        dashedRect(g, ring, k, this.c.warnBright, alpha, 2);
      } else dashedRect(g, r, k, this.c.dockDash, 1);
      // 满载后车位上残留的对勾：90 tick，最后 20 tick 淡出。
      const linger = this.fx.get("dock.tick_linger", String(d));
      if (linger !== undefined && now >= linger.start && now - linger.start < linger.dur) {
        const fade = this.theme.slots["dock.tick_linger"].params.fadeTicks as number;
        const age = now - linger.start;
        const alpha = age < linger.dur - fade ? 1 : 1 - (age - (linger.dur - fade)) / fade;
        tickMark(g, r.x + r.w / 2, r.y + r.h / 2, 30, k, this.c.tick, alpha * 0.9);
      }
      // 通关演出：全部车位的对勾依次闪一轮。
      const flash = this.fx.t("level.win", "flash");
      if (flash !== null && flash < 1) {
        const local = (flash - (d / 6) * 0.6) / 0.4;
        if (local > 0 && local < 1)
          tickMark(g, r.x + r.w / 2, r.y + r.h / 2, 30, k, this.c.tick, Math.sin(Math.PI * local));
      }
    });
  }

  /** 横向抖动量（参考像素）：用于道具按钮 / 第六车位的 `tool.deny`。 */
  private shake(slot: "tool.deny", target: string): number {
    const t = this.fx.t(slot, target);
    return t === null || t >= 1 ? 0 : Math.sin(4 * Math.PI * t) * 4 * (1 - t);
  }

  // ---- 车 ------------------------------------------------------------------------------------------------------

  /** 车身的拒绝抖动（`car.reject`）：放大缩小两次 + 横向抖。 */
  private rejectTf(id: string): Tf {
    const t = this.fx.t("car.reject", id);
    if (t === null || t >= 1) return IDENTITY;
    const pulses = this.theme.slots["car.reject"].params.pulses as number;
    const osc = Math.sin(2 * Math.PI * pulses * t);
    return { s: 1 + 0.07 * Math.abs(osc) * (1 - t), rot: 0, dx: osc * 3.5 * (1 - t), dy: 0 };
  }

  /** 数字牌弹一下的缩放（`badge.bump`）。 */
  private bump(target: string): number {
    const e = this.fx.e("badge.bump", target);
    return e === null || e >= 1 ? 1 : 1.5 - 0.5 * e;
  }

  /** 揭晓的进度（`reveal`）：null 是没有揭晓演出。 */
  private revealT(id: string): number | null {
    const e = this.fx.e("reveal", id);
    return e === null ? null : Math.min(1, e);
  }

  /** 车位上的、驶入中的与驶离中的车。 */
  private dockCars(game: Game): void {
    const s = game.session;
    const p = game.presenter;
    const g = this.graphics.board;
    for (const id of s.carIds()) {
      const car = s.car(id);
      if (car.phase !== "driving" && car.phase !== "docked" && car.phase !== "departed") continue;
      const at = p.carPoint(id);
      if (at === null) continue;
      const box = this.carBox(game, at);
      const dock = game.layout.docks[car.dock as number] as Rect;
      const base = this.color(car.color);
      // 满载的光柱（`car.full`）：从车位向上扩展并淡出。
      const full = this.fx.get("car.full", id);
      const fullT = this.fx.t("car.full", id);
      if (full !== undefined && fullT !== null && fullT < 1) {
        const e = this.fx.e("car.full", id) as number;
        const h = 150 * e;
        this.rect(g, { x: dock.x + 6, y: dock.y - h, w: dock.w - 12, h }, this.c.tick, 0.5 * (1 - fullT * fullT), 6);
      }
      // 车身：抬起并朝目标偏转（`car.lift`）。
      const lift = this.fx.t("car.lift", id);
      const hump = lift === null || lift >= 1 ? 0 : Math.sin(Math.PI * lift);
      const lean = Math.sign(dock.x + dock.w / 2 - (box.x + box.w / 2));
      const tf: Tf = { s: 1 + 0.12 * hump, rot: lean * 0.16 * hump, dx: 0, dy: -3 * hump };
      const reveal = this.revealT(id);
      const fill = reveal === null ? base : lerpColor(this.c.mysteryBody, base, reveal);
      const open = this.doorOpen(id);
      const left = car.seats - (p.boarded.get(id) ?? 0);
      const popT = full === undefined ? null : this.popScale(id);
      this.withTf(g, box, tf, (local) => {
        this.rect(g, local, fill, 1, 8);
        if (open > 0) {
          // 门开：两侧各亮出一条（门缝），随开度变宽。
          const bar = { w: 6 * open, h: local.h * 0.56 };
          this.rect(g, { x: local.x, y: -bar.h / 2, ...bar }, 0xffffff, 0.4, 2);
          this.rect(g, { x: local.x + local.w - bar.w, y: -bar.h / 2, ...bar }, 0xffffff, 0.4, 2);
        }
        if (popT !== null) tickMark(g, 0, 0, 36, this.k, 0xffffff, 1, popT);
      });
      const cx = box.x + box.w / 2 + tf.dx;
      const cy = box.y + box.h / 2 + tf.dy;
      const ink = inkOn(fill);
      if (reveal !== null && reveal < 1) {
        if (1 - reveal > 0.2) this.text("board", cx, cy, "?", 22 * (1 - reveal), "#FFFFFF");
        if (left > 0 && reveal > 0.2) this.text("board", cx, cy, String(left), 18 * reveal, ink);
      } else if (full === undefined || fullT === null) {
        // 满载的对勾弹出之前（延迟期间）数字已经归零，不画。
        if (left > 0) this.text("board", cx, cy, String(left), 18 * tf.s, ink);
      }
    }
  }

  /** 门开的程度 0..1：到站开门，满载前 `leadTicks` 起关门（`car.doors`）。 */
  private doorOpen(id: string): number {
    const rec = this.fx.get("car.doors", id);
    const e = this.fx.e("car.doors", id);
    if (rec === undefined) return 0;
    if (e === null) return rec.state === "close" ? 1 : 0;
    return rec.state === "open" ? e : 1 - e;
  }

  /** 满载对勾的弹出缩放（back-out）；没到弹出时刻为 null。 */
  private popScale(id: string): number | null {
    const rec = this.fx.get("car.full", id);
    if (rec === undefined || this.fx.now < rec.start) return null;
    const pop = this.theme.slots["car.full"].params.popTicks as number;
    const t = Math.min(1, (this.fx.now - rec.start) / pop);
    return 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2;
  }

  /** 行驶与离场的尾迹（`car.trail`）：每隔几个 tick 在车的当前位置留一个点，之后淡出。 */
  private trails(game: Game): void {
    const now = this.fx.now;
    const slot = this.theme.slots["car.trail"];
    const interval = slot.params.intervalTicks as number;
    for (const id of game.session.carIds()) {
      const rec = this.fx.get("car.trail", id);
      if (rec === undefined || (rec.state !== "drive" && rec.state !== "depart")) continue;
      const at = game.presenter.carPoint(id);
      if (at === null || (now - rec.start) % interval !== 0 || this.sampled.get(id) === now) continue;
      this.sampled.set(id, now);
      this.trail.push({ x: at.x / 10, y: at.y / 10, born: now, color: this.color(game.session.car(id).color) });
    }
    this.trail = this.trail.filter((dot) => now - dot.born < slot.durTicks);
    const g = this.graphics.board;
    for (const dot of this.trail) {
      const age = (now - dot.born) / slot.durTicks;
      g.fillStyle(dot.color, 0.55 * (1 - age)).fillCircle(dot.x * this.k, dot.y * this.k, 5 * (1 - age * 0.5) * this.k);
    }
  }

  private beadsInFlight(game: Game): void {
    const { width: W, height: H } = game.level.artwork;
    const k = this.k;
    const size = cellSize(game.layout, W, H);
    const radius = Math.min(size * 0.42, Math.max(10, size * 0.21));
    for (const run of game.presenter.runs.values()) {
      if (run.done) continue;
      const at = game.presenter.beadPoint(run);
      const color = this.color(game.session.car(run.lock.carId).color);
      // 弹起离格（`bead.pop`）：刚起身时放大一下。
      const e = this.fx.e("bead.pop", String(run.lock.seq));
      const r = radius * (e === null || e >= 1 ? 1 : 1 + 0.5 * (1 - e));
      const x = (at.x / 10 - r) * k;
      const y = (at.y / 10 - r) * k;
      this.fly.fillStyle(color, 1).fillRoundedRect(x, y, r * 2 * k, r * 2 * k, r * 0.4 * k);
      this.fly.lineStyle(1 * k, 0x000000, 0.35).strokeRoundedRect(x, y, r * 2 * k, r * 2 * k, r * 0.4 * k);
    }
  }

  // ---- 队列 ----------------------------------------------------------------------------------------------------

  private dimming(game: Game, pickP: number): void {
    if (pickP <= 0) return;
    const top = (game.layout.tools[0] as Rect).y;
    this.dim.fillStyle(0x000000, 0.6 * Math.min(1, pickP)).fillRect(0, 0, STAGE_SIZE.width * this.k, top * this.k);
  }

  private queue(game: Game, boxes: Map<string, Rect>, pickP: number): void {
    const s = game.session;
    const g = this.graphics.queue;
    const picking = game.state === "pick";
    for (const [id, box] of boxes) {
      const view = s.display(id);
      this.queueCar(game, id, box, view);
      if (picking && pickP > 0.5) {
        if (game.tapRefusal(id) === null) {
          this.outline(g, box, this.c.chainLit, 3, 8);
          const cx = box.x + box.w / 2;
          const k = this.k;
          g.fillStyle(this.c.chainLit, 1).fillTriangle(
            (cx - 6) * k,
            (box.y - 9) * k,
            (cx + 6) * k,
            (box.y - 9) * k,
            cx * k,
            (box.y - 2) * k,
          );
        } else if (view.kind !== "silhouette") this.rect(g, box, 0x000000, 0.4, 8);
      }
    }
    this.chains(game, boxes);
    this.tunnelRoll(game, boxes);
    this.shards(boxes);
  }

  /** 列中一辆车：剪影；灰车 +「?」；拱形遮罩 + 数字；冰壳 + 角标 + 裂纹；普通车。 */
  private queueCar(game: Game, id: string, box: Rect, view: CarView): void {
    const g = this.graphics.queue;
    const tf = this.rejectTf(id);
    const front = this.fx.get("freeze.shatter", id);
    const shatterT = this.fx.t("freeze.shatter", id);
    if (front?.state === "front" && shatterT !== null && shatterT < 1) tf.s *= 1 + 0.12 * Math.sin(Math.PI * shatterT);
    const cx = box.x + box.w / 2 + tf.dx;
    const cy = box.y + box.h / 2 + tf.dy;
    switch (view.kind) {
      case "silhouette":
        this.withTf(g, box, tf, (l) => this.rect(g, l, lerpColor(this.c.panel, this.c.dockDash, 0.22), 1, 8));
        return;
      case "mystery":
        this.withTf(g, box, tf, (l) => this.rect(g, l, this.c.mysteryBody, 1, 8));
        this.text("queue", cx, cy, "?", 24 * tf.s);
        return;
      case "tunnel": {
        const col = game.session.car(id).col;
        this.withTf(g, box, tf, (l) => this.arch(g, l, 1));
        this.text("queue", cx, cy + 6, String(view.number), 18 * this.bump(`tunnel:${col}`) * tf.s);
        return;
      }
      case "car": {
        const base = this.color(view.color);
        const reveal = this.revealT(id);
        const fill = reveal === null ? base : lerpColor(this.c.mask, base, reveal);
        const total = Math.max(this.freezeTotal.get(id) ?? 0, view.freeze);
        this.freezeTotal.set(id, total);
        const left = this.fx.get("freeze.crack", id)?.n ?? view.freeze;
        this.withTf(g, box, tf, (l) => {
          this.rect(g, l, fill, 1, 8);
          if (view.freeze > 0) this.shell(g, l, total, left);
        });
        const numberScale = reveal === null ? 1 : reveal;
        // 冰壳盖在车上：数字用深色，才读得出。
        const ink = view.freeze > 0 ? "#10304A" : inkOn(fill);
        if (numberScale > 0.2) this.text("queue", cx, cy, String(view.seats), 18 * numberScale * tf.s, ink);
        if (view.freeze > 0)
          this.text(
            "queue",
            box.x + 10 + tf.dx,
            box.y + 10 + tf.dy,
            String(view.freeze),
            12 * this.bump(`freeze:${id}`),
            "#10304A",
          );
      }
    }
  }

  /** 拱形遮罩（隧道）。`grow` 是显示的高度比例（卷起时 < 1，从下往上收）。 */
  private arch(g: Phaser.GameObjects.Graphics, l: Rect, grow: number): void {
    const k = this.k;
    const h = l.h * grow;
    g.fillStyle(this.c.mask, 1).fillRoundedRect(l.x * k, l.y * k, l.w * k, h * k, {
      tl: (l.w / 2) * k,
      tr: (l.w / 2) * k,
      bl: 4 * k,
      br: 4 * k,
    });
    g.lineStyle(2 * k, this.c.dockDash, 0.5).strokeRoundedRect(l.x * k, l.y * k, l.w * k, h * k, {
      tl: (l.w / 2) * k,
      tr: (l.w / 2) * k,
      bl: 4 * k,
      br: 4 * k,
    });
  }

  /** 冰壳 + 3 档裂纹（`freeze.crack`，按剩余比例分档）。 */
  private shell(g: Phaser.GameObjects.Graphics, l: Rect, total: number, left: number): void {
    const k = this.k;
    this.rect(g, l, this.c.iceShell, 0.55, 8);
    this.outline(g, l, this.c.iceShell, 2.5, 8);
    g.fillStyle(this.c.iceShell, 1).fillCircle((l.x + 10) * k, (l.y + 10) * k, 11 * k);
    const levels = this.theme.slots["freeze.crack"].params.levels as number;
    const n = total === 0 ? 0 : Math.min(levels, Math.ceil((levels * (total - left)) / total));
    const cracks: [number, number][][] = [
      [
        [-0.1, -0.5],
        [0.06, -0.12],
        [-0.06, 0.1],
      ],
      [
        [0.3, -0.5],
        [0.12, -0.05],
        [0.28, 0.18],
      ],
      [
        [-0.4, 0.5],
        [-0.12, 0.2],
        [0.2, 0.32],
      ],
    ];
    g.lineStyle(1.6 * k, 0xffffff, 0.9);
    for (const path of cracks.slice(0, n))
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1] as [number, number];
        const b = path[i] as [number, number];
        g.lineBetween(a[0] * l.w * k, a[1] * l.h * k, b[0] * l.w * k, b[1] * l.h * k);
      }
  }

  /** 碎壳（`freeze.shatter`）：碎片外扩、线性淡出。 */
  private shards(boxes: Map<string, Rect>): void {
    const g = this.graphics.queue;
    const k = this.k;
    for (const [id, box] of boxes) {
      const t = this.fx.t("freeze.shatter", id);
      if (t === null || t >= 1) continue;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * 2 * Math.PI;
        const d = 8 + t * 30;
        const x = box.x + box.w / 2 + Math.cos(a) * (box.w / 2 + d * 0.6);
        const y = box.y + box.h / 2 + Math.sin(a) * (box.h / 2 + d * 0.6);
        g.fillStyle(this.c.iceShell, 1 - t).fillRect((x - 3) * k, (y - 3) * k, 6 * k, 6 * k);
      }
    }
  }

  /** 双车的链子：两辆都露出时连一条（两辆都在队首且停稳时亮起）；同伴看不见时只露一小截伸向下方的连接。 */
  private chains(game: Game, boxes: Map<string, Rect>): void {
    const g = this.graphics.queue;
    const k = this.k;
    for (const [id, box] of boxes) {
      const view = game.session.display(id);
      if (view.kind !== "car" || view.pair === null) continue;
      const mate = view.pair.partner === null ? undefined : boxes.get(view.pair.partner);
      const key = pairKey(view.pair.partner === null ? [id] : [id, view.pair.partner]);
      const rec = this.fx.get("pair.link", key);
      const e = this.fx.e("pair.link", key);
      const amount =
        rec === undefined ? 0 : e === null ? (rec.state === "lit" ? 0 : 1) : rec.state === "lit" ? e : 1 - e;
      const color = lerpColor(this.c.chain, this.c.chainLit, Math.min(1, Math.max(0, amount)));
      const cy = box.y + box.h / 2;
      g.lineStyle(7 * k, color, 1);
      if (mate !== undefined) {
        if (view.pair.side !== "right") continue;
        const dx = this.rejectTf(id).dx;
        g.lineBetween(
          (box.x + box.w + dx) * k,
          cy * k,
          (mate.x + this.rejectTf(view.pair.partner as string).dx) * k,
          (mate.y + mate.h / 2) * k,
        );
      } else {
        const x = box.x + box.w / 2;
        g.lineBetween(x * k, (box.y + box.h) * k, x * k, (box.y + box.h + 12) * k);
      }
    }
  }

  /** 隧道遮罩卷起（`tunnel.open`）：归零时遮罩从下往上收起。 */
  private tunnelRoll(game: Game, boxes: Map<string, Rect>): void {
    const g = this.graphics.queue;
    game.session.columns.forEach((column, col) => {
      const e = this.fx.e("tunnel.open", String(col));
      const t = this.fx.t("tunnel.open", String(col));
      if (e === null || t === null || t >= 1) return;
      const first = column[0];
      const box = first === undefined ? undefined : boxes.get(first);
      if (box === undefined) return;
      this.withTf(g, box, IDENTITY, (l) => this.arch(g, l, 1 - Math.min(1, e)));
    });
  }

  // ---- 道具栏与提示 --------------------------------------------------------------------------------------------

  private toolbar(game: Game, state: PaintState, pickP: number): void {
    const g = this.graphics.ui;
    const layout = game.layout;
    const bar = cancelBar(layout);
    const playable = game.state === "playing" || game.state === "reaction";
    if (pickP < 0.5) {
      const slots = [
        {
          id: "pick",
          title: TOOL_TITLES.pick,
          sub: `剩 ${game.toolsLeft("pick")} 次`,
          enabled: game.toolsLeft("pick") > 0,
        },
        {
          id: "shuffle",
          title: TOOL_TITLES.shuffle,
          sub: `剩 ${game.toolsLeft("shuffle")} 次`,
          enabled: game.toolsLeft("shuffle") > 0,
        },
        { id: "fast", title: FAST_LABEL, sub: state.fast ? "已加速" : "加速", enabled: true },
      ];
      slots.forEach((b, i) => {
        const shake = b.id === "fast" ? 0 : this.shake("tool.deny", b.id);
        const r = toolButton(layout, i);
        const box = { ...r, x: r.x + shake };
        const usable = playable && b.enabled;
        const lit = b.id === "fast" && state.fast;
        this.rect(g, box, lit ? this.c.chainLit : this.c.panel, usable ? 1 : 0.5, 12);
        this.outline(g, box, this.c.dockDash, 1.5, 12, usable ? 0.9 : 0.3);
        const ink = lit ? "#1b1f27" : usable ? "#FFFFFF" : "#6B7280";
        this.text("ui", box.x + box.w / 2, box.y + box.h / 2 - 7, b.title, 15, ink);
        this.text("ui", box.x + box.w / 2, box.y + box.h / 2 + 10, b.sub, 11, ink);
      });
      return;
    }
    // 任选模式：取消条占据道具栏。
    this.rect(g, bar, this.c.panel, 1, 12);
    this.outline(g, bar, this.c.chainLit, 2, 12);
    this.text("ui", bar.x + bar.w / 2, bar.y + bar.h / 2, CANCEL_LABEL, 16, "#FFFFFF");
  }

  /** 底部一行提示：最近一次拒绝的原因（任选模式里放在横幅的位置，因为队列上移盖住了车道）。 */
  private messages(game: Game, view: ViewInfo, pickP: number): void {
    const lane = game.layout.lane;
    const refusal = view.refusal;
    const showing = refusal !== null && this.fx.now - refusal.at < FEEDBACK_TICKS;
    const x = STAGE_SIZE.width / 2;
    if (pickP > 0.5) {
      const y = game.layout.art.y + game.layout.art.h + 28 - this.shiftY;
      if (showing) this.text("ui", x, y, feedbackText(refusal.cue), 14, this.theme.colors.warnBright);
      else this.text("ui", x, y, pickBanner(game.toolsLeft("pick")), 14, "#FFFFFF");
      return;
    }
    if (showing) this.text("ui", x, lane.y + lane.h / 2, feedbackText(refusal.cue), 14, this.theme.colors.warnBright);
  }

  // ---- 弹窗 ----------------------------------------------------------------------------------------------------

  private popups(game: Game, view: ViewInfo): void {
    const g = this.graphics.popup;
    const k = this.k;
    const state = game.state;
    const s = game.session;
    // 复活：打开时读 `revive.offered` 的百分比与原因；关闭演出（6 tick）里压暗层淡出。
    const revive = this.fx.get("popup", "revive");
    if (view.revive !== null && revive !== undefined) {
      const e = this.fx.e("popup", "revive");
      if (state === "revive" && e !== null)
        this.panel(
          e,
          true,
          [
            { text: REVIVE_TITLE, y: 52, size: 24, color: "#FFFFFF" },
            { text: progressText(view.revive.progress), y: 94, size: 16, color: "#FFD166" },
            { text: causeText(view.revive.cause), y: 126, size: 14, color: "#C9CED8" },
          ],
          [
            [POPUP_PRIMARY, reviveLabel(s.config.reviveLimit - s.revivesUsed), true],
            [POPUP_SECONDARY, GIVE_UP_LABEL, false],
          ],
        );
      else if (revive.state === "close" && this.fx.playing("popup", "revive")) {
        const closing = this.fx.e("popup", "revive") as number;
        g.fillStyle(0x000000, 0.6 * (1 - closing)).fillRect(0, 0, STAGE_SIZE.width * k, STAGE_SIZE.height * k);
      }
    }
    if (state === "failed" && view.failed !== null) {
      const e = this.fx.e("popup", "failed");
      const drop = this.fx.e("popup", "failTitle") ?? 0;
      if (e !== null)
        this.panel(
          e,
          true,
          [
            { text: FAILED_TITLE, y: 56 - 40 * (1 - drop), size: 28, color: this.theme.colors.warnBright },
            { text: progressText(view.failed.progress), y: 110, size: 16, color: "#FFD166" },
          ],
          [[POPUP_SINGLE, RESTART_LABEL, true]],
        );
    }
    if (state === "won" && view.won !== null) {
      const e = this.fx.e("level.win", "title");
      const t = this.fx.t("level.win", "title");
      if (e !== null && t !== null)
        this.panel(
          e,
          false,
          [
            { text: WON_TITLE, y: 56, size: 30, color: this.theme.colors.tick },
            { text: winStats(view.won.dispatched, view.won.revives), y: 104, size: 14, color: "#C9CED8" },
          ],
          // 标题弹完才出现「重新开始」（命中区同步，见 `LearnScene.winReady`）。
          t >= 1 ? [[POPUP_SINGLE, RESTART_LABEL, true]] : [],
        );
    }
  }

  /** 一块弹窗：按 `e` 缩放（back-out 打开）；`dim` 是否压暗背景；按钮不缩放（命中区固定）。 */
  private panel(
    e: number,
    dim: boolean,
    lines: readonly { text: string; y: number; size: number; color: string }[],
    buttons: readonly (readonly [Rect, string, boolean])[],
  ): void {
    const g = this.graphics.popup;
    const k = this.k;
    const s = Math.max(0.001, e);
    const cx = POPUP.x + POPUP.w / 2;
    const cy = POPUP.y + POPUP.h / 2;
    if (dim) g.fillStyle(0x000000, 0.6 * Math.min(1, s)).fillRect(0, 0, STAGE_SIZE.width * k, STAGE_SIZE.height * k);
    const r = { x: cx - (POPUP.w / 2) * s, y: cy - (POPUP.h / 2) * s, w: POPUP.w * s, h: POPUP.h * s };
    this.rect(g, r, this.c.panel, 1, 16);
    this.outline(g, r, this.c.dockDash, 1.5, 16);
    if (e < 0.9) return;
    for (const line of lines) this.text("popup", cx, POPUP.y + line.y, line.text, line.size, line.color);
    for (const [rect, label, primary] of buttons) {
      if (primary) this.rect(g, rect, this.c.tick, 1, 10);
      else this.outline(g, rect, this.c.dockDash, 1.5, 10);
      this.text("popup", rect.x + rect.w / 2, rect.y + rect.h / 2, label, 15, primary ? "#10261C" : "#FFFFFF");
    }
  }
}
