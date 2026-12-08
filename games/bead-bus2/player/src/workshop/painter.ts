// 拼豆工坊的画面（B2-0018 §4、§7、§8「二创」）：暖色木工作台上的拼豆板、推着托盘的珠子小人、工作台边缘的托盘位。
// 全部用 Phaser Graphics 程序绘制（道具见 props.ts，静态背景烤成纹理见 bake.ts），不用位图素材。
// 只画，不判规则、不走时钟：位置一律读快照（presenter 的 carPoint / beadPoint），装饰按槽的记录（`Fx`）画，
// 颜色与阈值读主题。坐标按参考舞台（参考像素）算，每层 Graphics 先 `scaleCanvas(k, k)`；文字按画布像素放。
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
  type StageLayout,
  type Theme,
} from "../../../src/shared/index.ts";
import { dashedRect, hexNumber, lerpColor, tickMark } from "../learn/draw-util.ts";
import { easeOf } from "../learn/ease.ts";
import type { Fx } from "../learn/fx.ts";
import { cancelBar, restartButton, toolButton } from "../learn/geometry.ts";
import { pairKey } from "../learn/slots.ts";
import type { ViewInfo } from "../learn/view-info.ts";
import { FEEDBACK_TICKS, Labels } from "../scene/draw.ts";
import { queueCars } from "../targets.ts";
import { feedbackText, TOOL_TITLES } from "../texts.ts";
import type { PaintState, ScenePainter } from "../view/cue-scene.ts";
import {
  bump,
  crackLevel,
  doorOpen,
  pairAmount,
  popScale,
  rejectTf,
  revealT,
  shake,
  type Tf,
} from "../view/fx-reads.ts";
import { TrailTracker } from "../view/trail.ts";
import { bakePlate, bakeRail, bakeTable } from "./bake.ts";
import { WORKSHOP_POPUPS } from "./popups.ts";
import {
  beadDisc,
  CREAM_CSS,
  clasp,
  curtain,
  figure,
  type G,
  hangingTag,
  INK,
  INK_CSS,
  iron,
  lamp,
  PAPER,
  type PersonPose,
  placed,
  SEAL,
  shade,
  swapIcon,
  TAG_CENTRE,
  type TrayStyle,
  tint,
  tweezers,
  WOOD_DARK,
  waxChips,
  waxSeal,
  woodFrame,
} from "./props.ts";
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
  WIN_AGAIN_LABEL,
  WON_TITLE,
  winStats,
} from "./texts.ts";

type Layer = "board" | "queue" | "ui" | "popup";
const LAYERS: Record<Layer, { depth: number; labels: number }> = {
  board: { depth: 0, labels: 32 },
  queue: { depth: 5, labels: 64 },
  ui: { depth: 10, labels: 24 },
  popup: { depth: 20, labels: 12 },
};
/** 画布深度：背景图在最底，其次拼豆板与珠子，再是车位与车；在途珠子在车位之上，压暗盖住它们但不盖队列。 */
const DEPTH = { table: -4, plate: -3, rail: -3, beads: -2, fly: 3, dim: 4 } as const;
/** 熨烫要扫过的横带数。 */
const IRON_BANDS = 3;
/** 木框的厚度（参考像素）。 */
const FRAME = 9;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
/** 稳定的伪随机（0..1），按整数种子。 */
const hash = (a: number, b: number): number => {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

export class WorkshopPainter implements ScenePainter {
  private readonly graphics: Record<Layer, G>;
  private readonly labels: Record<Layer, Labels>;
  private readonly fly: G;
  private readonly dim: G;
  private readonly beads: G;
  private readonly table: Phaser.GameObjects.Image;
  private readonly plateImg: Phaser.GameObjects.Image;
  private readonly railImg: Phaser.GameObjects.Image;
  private readonly k: number;
  private readonly palette: Map<string, number>;
  private readonly c: Record<keyof Theme["colors"], number>;
  private readonly theme: Theme;
  private readonly fx: Fx;
  private readonly layout: StageLayout;
  private readonly size: number;
  private readonly pic: Rect;
  private readonly plate: Rect;
  private readonly railTop: number;
  private readonly freezeTotal = new Map<string, number>();
  private readonly trail = new TrailTracker();
  private attempt = 0;
  private beadsSig = "";
  private shiftY = 0;

  constructor(scene: Phaser.Scene, level: Level, k: number, theme: Theme, fx: Fx, layout: StageLayout) {
    const make = (l: Layer) => ({
      g: scene.add.graphics().setDepth(LAYERS[l].depth),
      t: new Labels(scene, LAYERS[l].labels, LAYERS[l].depth + 1, "bold"),
    });
    const board = make("board");
    const queue = make("queue");
    const ui = make("ui");
    const popup = make("popup");
    this.graphics = { board: board.g, queue: queue.g, ui: ui.g, popup: popup.g };
    this.labels = { board: board.t, queue: queue.t, ui: ui.t, popup: popup.t };
    this.fly = scene.add.graphics().setDepth(DEPTH.fly);
    this.dim = scene.add.graphics().setDepth(DEPTH.dim);
    this.beads = scene.add.graphics().setDepth(DEPTH.beads);
    this.k = k;
    this.theme = theme;
    this.fx = fx;
    this.layout = layout;
    this.palette = new Map(Object.entries(level.artwork.palette).map(([key, hex]) => [key, hexNumber(hex)]));
    this.c = Object.fromEntries(Object.entries(theme.colors).map(([key, hex]) => [key, hexNumber(hex)])) as Record<
      keyof Theme["colors"],
      number
    >;
    const { width: W, height: H } = level.artwork;
    this.size = cellSize(layout, W, H);
    const art = layout.art;
    this.pic = {
      x: art.x + (art.w - this.size * W) / 2,
      y: art.y + (art.h - this.size * H) / 2,
      w: this.size * W,
      h: this.size * H,
    };
    const pad = 9;
    this.plate = { x: this.pic.x - pad, y: this.pic.y - pad, w: this.pic.w + 2 * pad, h: this.pic.h + 2 * pad };
    const dock0 = layout.docks[0] as Rect;
    this.railTop = dock0.y + dock0.h - 4;
    const lane = layout.lane;
    this.table = scene.add
      .image(0, 0, bakeTable(scene, k, this.c.background))
      .setOrigin(0, 0)
      .setDepth(DEPTH.table);
    this.plateImg = scene.add
      .image(0, 0, bakePlate(scene, k, this.plate, this.pic, this.size, this.c.panel))
      .setOrigin(0, 0)
      .setDepth(DEPTH.plate);
    this.railImg = scene.add
      .image(0, 0, bakeRail(scene, k, layout.docks, lane, this.railTop, lane.y + lane.h))
      .setOrigin(0, 0)
      .setDepth(DEPTH.rail);
  }

  draw(game: Game, view: ViewInfo, state: PaintState): void {
    if (view.attempt !== this.attempt) {
      this.attempt = view.attempt;
      this.freezeTotal.clear();
      this.trail.reset();
      this.beadsSig = "";
    }
    const k = this.k;
    const layers = [
      this.graphics.board,
      this.graphics.queue,
      this.graphics.ui,
      this.graphics.popup,
      this.fly,
      this.dim,
    ];
    for (const g of layers) {
      g.clear();
      g.save();
      g.scaleCanvas(k, k);
    }
    for (const layer of Object.keys(this.labels) as Layer[]) this.labels[layer].begin();
    const pickP = this.fx.pickProgress();
    const shiftY = game.layout.pickShift * pickP;
    this.shiftY = shiftY;
    for (const g of [this.graphics.board, this.graphics.queue, this.fly, this.beads]) g.setY(-shiftY * k);
    const winning = game.state === "won" && this.fx.t("level.win", "title") !== null;
    const boxes = new Map(queueCars(game).map((b) => [b.id, b]));
    this.backdrop(shiftY, winning);
    this.beadLayer(game);
    if (!winning) this.docks(game);
    this.trails(game);
    this.dockCars(game);
    this.beadsInFlight(game);
    this.winStage(game);
    this.dimming(game, pickP);
    this.queue(game, boxes, pickP);
    this.hud(game, view, pickP);
    this.toolbar(game, state, pickP);
    this.messages(game, view, pickP);
    this.popups(game, view);
    for (const g of layers) g.restore();
    for (const labels of Object.values(this.labels)) labels.end();
  }

  // ---- 基础 ----------------------------------------------------------------------------------------------------

  private color(key: string): number {
    const c = this.palette.get(key);
    if (c === undefined) throw new Error(`workshop: colour ${key} is not in the level's palette`);
    return c;
  }

  private text(layer: Layer, x: number, y: number, text: string, size: number, color = INK_CSS): void {
    const lift = layer === "ui" || layer === "popup" ? 0 : this.shiftY;
    this.labels[layer].put(x * this.k, (y - lift) * this.k, text, size * this.k, color);
  }

  private carBox(game: Game, at: { x: number; y: number }): Rect {
    const half = carHalf(game.layout);
    return { x: (at.x - half.w) / 10, y: (at.y - half.h) / 10, w: half.w / 5, h: half.h / 5 };
  }

  /** 开局入场的进度 0..1（拼豆板铺上、珠子落板）；没有记录当作已经播完。 */
  private entry(): number {
    return this.fx.t("level.transition", "stage") ?? 1;
  }

  // ---- 桌面与拼豆板 ----------------------------------------------------------------------------------------------

  /** 烤好的背景图的位置：随任选上移；开局时拼豆板从上方落到位；通关标题开始后收起工作台边缘。 */
  private backdrop(shiftY: number, winning: boolean): void {
    const k = this.k;
    const t = this.entry();
    const e = easeOf("ease-out", clamp01(t / 0.55));
    this.plateImg
      .setPosition((this.plate.x - 10) * k, (this.plate.y - 10 - (1 - e) * 36 - shiftY) * k)
      .setAlpha(clamp01(t * 4));
    this.railImg.setPosition(0, (this.railTop - shiftY) * k).setAlpha(winning ? 0 : 1);
  }

  /**
   * 通关演出里「熨烫」阶段的分段：前 30% 珠子归位（板上的珠子在游戏里都被车拉走了，这里按画作原样落回板上），
   * 之后熨斗扫过 3 条横带，扫到的珠子融合成平整的色块。`flash` 是 `level.win` 的第一段进度（null = 没通关）。
   */
  private ironing(): { reform: number | null; iron: number } {
    const flash = this.fx.t("level.win", "flash");
    if (flash === null) return { reform: null, iron: 0 };
    return { reform: clamp01(flash / 0.3), iron: clamp01((flash - 0.3) / 0.7) };
  }

  /** 板上的珠子：只在变化时重画（离格、入场、归位、熨烫）。 */
  private beadLayer(game: Game): void {
    const { width: W, height: H, rows } = game.level.artwork;
    const gone = new Set<number>();
    for (const lock of game.session.locks) if (game.presenter.beadLeftCell(lock.seq)) gone.add(lock.r * W + lock.c);
    const entry = this.entry();
    const { reform, iron: ironT } = this.ironing();
    const dropT = reform ?? clamp01((entry - 0.2) / 0.8);
    const sig = `${reform === null ? gone.size : -1}|${Math.round(dropT * 60)}|${Math.round(ironT * 90)}`;
    if (sig === this.beadsSig) return;
    this.beadsSig = sig;
    const g = this.beads;
    g.clear();
    g.save();
    g.scaleCanvas(this.k, this.k);
    const size = this.size;
    const detail = size >= 9;
    const radius = size * 0.45;
    const band = (r: number): number => Math.min(IRON_BANDS - 1, Math.floor((r * IRON_BANDS) / H));
    const nowBand = Math.min(IRON_BANDS - 1, Math.floor(ironT * IRON_BANDS));
    const local = ironT * IRON_BANDS - nowBand;
    rows.forEach((row, r) => {
      for (let c = 0; c < W; c++) {
        const key = row[c] as string;
        if (key === EMPTY_CELL || (reform === null && gone.has(r * W + c))) continue;
        const at = cellCentre(game.layout, r, c, W, H);
        const color = this.color(key);
        const fused =
          ironT >= 1 ||
          band(r) < nowBand ||
          (ironT > 0 &&
            band(r) === nowBand &&
            (nowBand % 2 === 0 ? (c + 0.5) / W <= local : (c + 0.5) / W >= 1 - local));
        if (fused) {
          g.fillStyle(color, 1).fillRect(at.x - size / 2 - 0.4, at.y - size / 2 - 0.4, size + 0.8, size + 0.8);
          if (detail)
            g.fillStyle(tint(color, 0.4), 0.55).fillRect(at.x - size / 2 + 1, at.y - size / 2 + 1, size - 2, 1.4);
          continue;
        }
        if (dropT < 1) {
          const own = clamp01((dropT * 1.4 - (r / H) * 0.6 - hash(r, c) * 0.1) / 0.4);
          if (own <= 0) continue;
          const e = easeOf("ease-out", own);
          beadDisc(g, at.x, at.y - (1 - e) * 22, radius, color, detail, e);
        } else beadDisc(g, at.x, at.y, radius, color, detail);
      }
    });
    g.restore();
  }

  // ---- 托盘位 ----------------------------------------------------------------------------------------------------

  private docks(game: Game): void {
    const s = game.session;
    const g = this.graphics.board;
    const now = this.fx.now;
    const warn = this.fx.get("dock.warn", "docks");
    const warnOn = warn?.state === "on";
    const warnE = this.fx.e("dock.warn", "docks");
    const groove = shade(this.c.background, 0.22);
    const railY = this.railTop + 11.5;
    if (warnOn && warnE !== null) {
      // 工作台边缘整条亮起暖红的灯带（车停进来也盖不住）。
      const alpha = 1 + (this.theme.warnSoftAlpha - 1) * warnE;
      g.fillStyle(this.c.warnBright, alpha * 0.4).fillRoundedRect(0, railY - 15, STAGE_SIZE.width, 30, 15);
      g.fillStyle(this.c.warnBright, alpha * 0.85).fillRoundedRect(8, railY - 4.5, STAGE_SIZE.width - 16, 9, 4.5);
    }
    game.layout.docks.forEach((r, d) => {
      const open = s.open[d] === true;
      const lampX = r.x + r.w / 2;
      if (!open) {
        // 第六车位：锁定时是暗淡的虚线槽 +「解锁」；点它 = 工具 sixth。增开演出里渐亮、凹槽浮现。
        const p = this.fx.e("sixth.open", "dock");
        const dx = shake(this.fx, "sixth");
        const box = { ...r, x: r.x + dx };
        const grow = p ?? 0;
        g.fillStyle(groove, 0.35 + 0.65 * grow).fillRoundedRect(box.x, box.y, box.w, box.h, 9);
        dashedRect(g, box, 1, this.c.dockDash, 0.35 + 0.65 * grow, 1.8);
        if (p === null || p < 0.5)
          this.text("board", box.x + box.w / 2, box.y + box.h / 2, UNLOCK_LABEL, 14, CREAM_CSS);
        g.fillStyle(0x6b6258, 1).fillCircle(lampX, railY, 3);
        return;
      }
      g.fillStyle(groove, 1).fillRoundedRect(r.x, r.y, r.w, r.h, 9);
      g.fillStyle(0x000000, 0.16).fillRoundedRect(r.x, r.y, r.w, 7, { tl: 9, tr: 9, bl: 0, br: 0 });
      const inner = { x: r.x + 3, y: r.y + 3, w: r.w - 6, h: r.h - 6 };
      if (warnOn && warnE !== null) {
        // 首帧亮红，ease-out 到柔红保持；恢复（off）当 tick 变白：红色虚线槽 + 工作台边缘的灯。
        const alpha = 1 + (this.theme.warnSoftAlpha - 1) * warnE;
        g.fillStyle(this.c.warnBright, alpha * 0.16).fillRoundedRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4, 10);
        dashedRect(g, inner, 1, this.c.warnBright, alpha, 2);
        g.fillStyle(this.c.warnBright, alpha * 0.3).fillCircle(lampX, railY, 10);
        g.fillStyle(this.c.warnBright, 1).fillCircle(lampX, railY, 4);
        g.fillStyle(0xffffff, 0.7 * alpha).fillCircle(lampX - 1.2, railY - 1.2, 1.4);
      } else {
        dashedRect(g, inner, 1, this.c.dockDash, 0.95);
        g.fillStyle(0xffe9b0, 0.9).fillCircle(lampX, railY, 3);
      }
      // 满载离场后车位上残留的一粒小珠印：90 tick，最后 20 tick 淡出。
      const linger = this.fx.get("dock.tick_linger", String(d));
      if (linger !== undefined && now >= linger.start && now - linger.start < linger.dur) {
        const fade = this.theme.slots["dock.tick_linger"].params.fadeTicks as number;
        const age = now - linger.start;
        const alpha = age < linger.dur - fade ? 1 : 1 - (age - (linger.dur - fade)) / fade;
        g.lineStyle(3.4, tint(this.c.tick, 0.2), alpha * 0.85).strokeCircle(r.x + r.w / 2, r.y + r.h / 2, 7.5);
        g.fillStyle(this.c.tick, alpha * 0.4).fillCircle(r.x + r.w / 2, r.y + r.h / 2, 3);
      }
    });
  }

  // ---- 车位上的车 ------------------------------------------------------------------------------------------------

  /** 小人的姿势：行走相位、拒绝时的摇摆（跟着车身横向抖动）。 */
  private pose(id: string, moving: boolean, ghost: number | null = null): PersonPose {
    const tf = rejectTf(this.fx, this.theme, id);
    return {
      rot: (tf.dx / 3.5) * 0.22,
      step: moving ? this.fx.now * 0.85 + hash(id.length, id.charCodeAt(0)) * 6 : null,
      ghost,
      handsUp: 0,
    };
  }

  /** 翻牌：返回 [牌面, 横向缩放]。没有揭晓演出时是正面、不缩放。 */
  private flip(id: string): { face: "front" | "back"; sx: number } {
    const t = revealT(this.fx, id);
    if (t === null || t >= 1) return { face: "front", sx: 1 };
    return { face: t < 0.5 ? "back" : "front", sx: Math.max(0.04, Math.abs(Math.cos(Math.PI * t))) };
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
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      const base = this.color(car.color);
      const full = this.fx.get("car.full", id);
      const fullT = this.fx.t("car.full", id);
      // 满载的暖光：托盘外一圈圈向外扩、淡出。
      if (full !== undefined && fullT !== null && fullT < 1) {
        const e = this.fx.e("car.full", id) as number;
        for (let j = 0; j < 3; j++) {
          const grow = 4 + e * 16 + j * 5;
          g.lineStyle(3.2 - j * 0.7, 0xffd27a, (1 - fullT * fullT) * (0.55 - 0.14 * j));
          g.strokeRoundedRect(cx - 24 - grow, cy - 31 - grow, 48 + 2 * grow, 37 + 2 * grow, 9 + grow);
        }
      }
      const lift = this.fx.t("car.lift", id);
      const hump = lift === null || lift >= 1 ? 0 : Math.sin(Math.PI * lift);
      const lean = Math.sign((this.layout.docks[car.dock as number] as Rect).x + 25 - cx);
      const { face, sx } = this.flip(id);
      const open = doorOpen(this.fx, id);
      const closing = this.fx.get("car.doors", id)?.state === "close";
      const left = car.seats - (p.boarded.get(id) ?? 0);
      const numberShown = full === undefined && left > 0;
      const style: TrayStyle = {
        face,
        color: face === "back" ? this.c.mysteryBody : base,
        tag: numberShown,
        dots: { seats: car.seats, boarded: p.boarded.get(id) ?? 0 },
        lid: closing ? 1 - open : 0,
        tab: open,
        wax: null,
      };
      const moving = car.phase !== "docked";
      const popT = full === undefined ? null : popScale(this.fx, this.theme, id);
      placed(g, cx, cy, { sx: 1 + 0.06 * hump, sy: 1 + 0.06 * hump, rot: lean * 0.1 * hump }, () => {
        figure(g, style, this.pose(id, moving), 6 * hump, sx);
        if (popT !== null) tickMark(g, TAG_CENTRE.x, TAG_CENTRE.y - 2, 38, 1, this.c.tick, 1, popT);
      });
      if (numberShown && face === "front" && sx > 0.45)
        this.text("board", cx, cy + (TAG_CENTRE.y - 6 * hump) * (1 + 0.06 * hump), String(left), 17 * sx);
      if (face === "back" && sx > 0.45) this.text("board", cx, cy - 12, "?", 22 * sx, CREAM_CSS);
    }
  }

  /** 行驶与离场的尾迹（`car.trail`）：珠屑——淡出的小珠子。 */
  private trails(game: Game): void {
    const now = this.fx.now;
    const slot = this.theme.slots["car.trail"];
    this.trail.update(game, this.fx, this.theme, (key) => this.color(key));
    const g = this.graphics.board;
    this.trail.dots.forEach((dot, i) => {
      const age = (now - dot.born) / slot.durTicks;
      const jitter = (hash(dot.born, i) - 0.5) * 10;
      beadDisc(g, dot.x + jitter, dot.y + 22 + age * 8, 3.6 * (1 - age * 0.4), dot.color, false, 0.8 * (1 - age));
    });
  }

  /** 在途的珠子：带孔的圆形拼豆；刚起身时放大一下，旁边有镊子夹起（`bead.pop`）。 */
  private beadsInFlight(game: Game): void {
    const radius = Math.min(this.size * 0.45, Math.max(10, this.size * 0.21)) * 1.05;
    for (const run of game.presenter.runs.values()) {
      if (run.done) continue;
      const at = game.presenter.beadPoint(run);
      const color = this.color(game.session.car(run.lock.carId).color);
      const e = this.fx.e("bead.pop", String(run.lock.seq));
      const r = radius * (e === null || e >= 1 ? 1 : 1 + 0.5 * (1 - e));
      const x = at.x / 10;
      const y = at.y / 10;
      beadDisc(this.fly, x, y, r, color, true);
      if (e !== null && e < 1) tweezers(this.fly, x, y - r - 9 - 6 * e, 20, 0xc8cdd3);
    }
  }

  // ---- 通关：熨烫 → 装框 -----------------------------------------------------------------------------------------

  /** 熨斗扫过拼豆板（珠子的融合在 `beadLayer`），蒸汽升起；之后木框落下。 */
  private winStage(game: Game): void {
    if (game.state !== "won") return;
    const g = this.fly;
    const { reform, iron: ironT } = this.ironing();
    if (reform === 1 && ironT < 1) {
      const bandsT = ironT * IRON_BANDS;
      const bandNow = Math.min(IRON_BANDS - 1, Math.floor(bandsT));
      const local = bandsT - bandNow;
      const dir = bandNow % 2 === 0 ? 1 : -1;
      const x = this.pic.x + (dir > 0 ? local : 1 - local) * this.pic.w;
      const y = this.pic.y + ((bandNow + 0.5) * this.pic.h) / IRON_BANDS;
      for (let i = 0; i < 6; i++) {
        const phase = (this.fx.now * 0.03 + i / 6) % 1;
        g.fillStyle(0xffffff, (1 - phase) * 0.5).fillCircle(
          x + Math.sin(i * 2.4) * 12,
          y - 18 - phase * 34,
          3 + phase * 7,
        );
      }
      placed(g, x, y, { sx: dir }, () => iron(g, 0, 0, 1.25));
    }
    const e = this.fx.e("level.win", "title");
    if (e !== null)
      placed(g, 0, -(1 - e) * (this.plate.y + this.plate.h + 40), {}, () => woodFrame(g, this.plate, FRAME));
  }

  // ---- 队列 ----------------------------------------------------------------------------------------------------

  private dimming(game: Game, pickP: number): void {
    if (pickP <= 0) return;
    const top = (game.layout.tools[0] as Rect).y;
    this.dim.fillStyle(0x2b1a0e, 0.64 * clamp01(pickP)).fillRect(0, 0, STAGE_SIZE.width, top);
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
          g.lineStyle(3, this.c.chainLit, 1).strokeRoundedRect(box.x - 1, box.y - 1, box.w + 2, box.h + 2, 9);
          // 镊子夹在托盘右上角（行距很紧，放在正上方会压到上一排的小人）。
          placed(g, box.x + box.w - 4, box.y + 2, { rot: 0.75 }, () => tweezers(g, 0, -8, 24, this.c.chainLit));
        } else if (view.kind !== "silhouette")
          g.fillStyle(0x2b1a0e, 0.45).fillRoundedRect(box.x, box.y, box.w, box.h, 8);
      }
    }
    this.clasps(game, boxes);
    this.curtainsOpening(game, boxes);
    this.chips(boxes);
  }

  private queueCar(game: Game, id: string, box: Rect, view: CarView): void {
    const g = this.graphics.queue;
    const tf: Tf = { ...rejectTf(this.fx, this.theme, id) };
    const front = this.fx.get("freeze.shatter", id);
    const shatterT = this.fx.t("freeze.shatter", id);
    if (front?.state === "front" && shatterT !== null && shatterT < 1) tf.s *= 1 + 0.12 * Math.sin(Math.PI * shatterT);
    const cx = box.x + box.w / 2 + tf.dx;
    const cy = box.y + box.h / 2 + tf.dy;
    const ghost = lerpColor(this.c.background, 0x000000, 0.17);
    const none: TrayStyle = { face: "ghost", color: ghost, tag: false, dots: null, lid: 0, tab: 0, wax: null };
    const at = (draw: () => void): void => placed(g, cx, cy, { sx: tf.s, sy: tf.s }, draw);
    switch (view.kind) {
      case "silhouette":
        at(() => figure(g, none, this.pose(id, false, ghost), 0));
        return;
      case "mystery":
        at(() => figure(g, { ...none, face: "back", color: this.c.mysteryBody }, this.pose(id, false), 0));
        this.text("queue", cx, cy + TAG_CENTRE.y * tf.s - 2, "?", 22 * tf.s, CREAM_CSS);
        return;
      case "tunnel": {
        const col = game.session.car(id).col;
        at(() => {
          figure(g, none, this.pose(id, false, ghost), 0);
          curtain(g, { x: -box.w / 2, y: -box.h / 2, w: box.w, h: box.h }, 0, this.c.mask);
          hangingTag(g, 0, 2);
        });
        this.text("queue", cx, cy + 2 * tf.s, String(view.number), 17 * bump(this.fx, `tunnel:${col}`) * tf.s);
        return;
      }
      case "car": {
        const base = this.color(view.color);
        const { face, sx } = this.flip(id);
        const total = Math.max(this.freezeTotal.get(id) ?? 0, view.freeze);
        this.freezeTotal.set(id, total);
        const left = this.fx.get("freeze.crack", id)?.n ?? view.freeze;
        const style: TrayStyle = {
          face,
          color: face === "back" ? this.c.mysteryBody : base,
          tag: true,
          dots: null,
          lid: 0,
          tab: 0,
          wax: view.freeze > 0 ? this.c.iceShell : null,
        };
        at(() => {
          figure(g, style, this.pose(id, false), 0, sx);
          if (view.freeze > 0) waxSeal(g, SEAL.x, SEAL.y, SEAL.r, this.c.iceShell, crackLevel(this.theme, total, left));
        });
        if (face === "front" && sx > 0.45)
          this.text("queue", cx, cy + TAG_CENTRE.y * tf.s, String(view.seats), 17 * sx * tf.s);
        if (face === "back" && sx > 0.45)
          this.text("queue", cx, cy + TAG_CENTRE.y * tf.s - 2, "?", 22 * sx * tf.s, CREAM_CSS);
        if (view.freeze > 0)
          this.text(
            "queue",
            cx + SEAL.x * tf.s,
            cy + SEAL.y * tf.s,
            String(view.freeze),
            12 * bump(this.fx, `freeze:${id}`),
            "#FFFFFF",
          );
      }
    }
  }

  /** 蜡印崩落（`freeze.shatter`）：碎块外飞、淡出。 */
  private chips(boxes: Map<string, Rect>): void {
    const g = this.graphics.queue;
    for (const [id, box] of boxes) {
      const t = this.fx.t("freeze.shatter", id);
      if (t === null || t >= 1) continue;
      waxChips(g, box.x + box.w / 2 + SEAL.x, box.y + box.h / 2 + SEAL.y, this.c.iceShell, t);
    }
  }

  /** 双车的连接扣：两辆都露出时连一条（两辆都在队首且停稳时亮扣）；同伴看不见时只露一小截伸向下方的扣绳。 */
  private clasps(game: Game, boxes: Map<string, Rect>): void {
    const g = this.graphics.queue;
    for (const [id, box] of boxes) {
      const view = game.session.display(id);
      if (view.kind !== "car" || view.pair === null) continue;
      const mate = view.pair.partner === null ? undefined : boxes.get(view.pair.partner);
      const key = pairKey(view.pair.partner === null ? [id] : [id, view.pair.partner]);
      const amount = pairAmount(this.fx, key);
      const cy = box.y + box.h / 2 - 9;
      if (mate !== undefined) {
        if (view.pair.side !== "right") continue;
        const dx = rejectTf(this.fx, this.theme, id).dx;
        const mdx = rejectTf(this.fx, this.theme, view.pair.partner as string).dx;
        clasp(
          g,
          box.x + box.w - 2 + dx,
          cy,
          mate.x + 2 + mdx,
          mate.y + mate.h / 2 - 9,
          amount,
          this.c.chain,
          this.c.chainLit,
        );
      } else {
        const x = box.x + box.w / 2;
        clasp(g, x, box.y + box.h - 2, x, box.y + box.h + 12, amount, this.c.chain, this.c.chainLit);
      }
    }
  }

  /** 隧道的布帘拉开（`tunnel.open`）：归零时帘子向两边收起，露出下面的车。 */
  private curtainsOpening(game: Game, boxes: Map<string, Rect>): void {
    const g = this.graphics.queue;
    game.session.columns.forEach((column, col) => {
      const e = this.fx.e("tunnel.open", String(col));
      const t = this.fx.t("tunnel.open", String(col));
      if (e === null || t === null || t >= 1) return;
      const first = column[0];
      const box = first === undefined ? undefined : boxes.get(first);
      if (box === undefined) return;
      placed(g, box.x + box.w / 2, box.y + box.h / 2, {}, () =>
        curtain(g, { x: -box.w / 2, y: -box.h / 2, w: box.w, h: box.h }, clamp01(e), this.c.mask),
      );
    });
  }

  // ---- 顶栏、道具栏与提示 ----------------------------------------------------------------------------------------

  private hud(game: Game, view: ViewInfo, pickP: number): void {
    const g = this.graphics.ui;
    const hud = game.layout.hud;
    const mid = hud.y + hud.h / 2;
    g.fillStyle(0x000000, 0.2).fillRoundedRect(hud.x, hud.y + 3, hud.w, hud.h, 10);
    g.fillStyle(WOOD_DARK, 1).fillRoundedRect(hud.x, hud.y, hud.w, hud.h, 10);
    g.fillStyle(0xffffff, 0.14).fillRoundedRect(hud.x + 3, hud.y + 2, hud.w - 6, 3, 1.5);
    lamp(g, hud.x + 14, mid - 3, 1 - clamp01(pickP * 1.6));
    this.text("ui", hud.x + 98, mid, attemptText(view.attempt), 12, CREAM_CSS);
    this.text("ui", hud.x + hud.w / 2 + 28, mid, dispatchedText(game.session.dispatched, game.cars), 13, "#FFE9B0");
    const r = restartButton(game.layout);
    g.fillStyle(PAPER, 1).fillRoundedRect(r.x, r.y, r.w, r.h, 8);
    g.lineStyle(1.6, INK, 0.8).strokeRoundedRect(r.x, r.y, r.w, r.h, 8);
    this.text("ui", r.x + r.w / 2, r.y + r.h / 2, RESTART_LABEL, 13, INK_CSS);
  }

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
        const dx = b.id === "fast" ? 0 : shake(this.fx, b.id);
        const r = toolButton(layout, i);
        const box = { ...r, x: r.x + dx };
        const usable = playable && b.enabled;
        const lit = b.id === "fast" && state.fast;
        g.fillStyle(0x000000, usable ? 0.22 : 0.1).fillRoundedRect(box.x, box.y + 3, box.w, box.h, 12);
        g.fillStyle(lit ? this.c.chainLit : PAPER, usable ? 1 : 0.6).fillRoundedRect(box.x, box.y, box.w, box.h, 12);
        g.lineStyle(2, INK, usable ? 0.8 : 0.35).strokeRoundedRect(box.x, box.y, box.w, box.h, 12);
        const ink = INK;
        const cssInk = usable ? INK_CSS : "#8A7A68";
        const iconX = box.x + 22;
        const iconY = box.y + box.h / 2;
        if (b.id === "pick") tweezers(g, iconX, iconY, 24, usable ? ink : 0xa89a88);
        else if (b.id === "shuffle") swapIcon(g, iconX, iconY, usable ? ink : 0xa89a88);
        const hasIcon = b.id !== "fast";
        this.text("ui", box.x + (hasIcon ? 72 : box.w / 2), box.y + box.h / 2 - 7, b.title, 15, cssInk);
        this.text("ui", box.x + (hasIcon ? 72 : box.w / 2), box.y + box.h / 2 + 10, b.sub, 11, cssInk);
      });
      return;
    }
    // 任选模式：取消条占据道具栏。
    g.fillStyle(0x000000, 0.25).fillRoundedRect(bar.x, bar.y + 3, bar.w, bar.h, 12);
    g.fillStyle(PAPER, 1).fillRoundedRect(bar.x, bar.y, bar.w, bar.h, 12);
    g.lineStyle(2.4, this.c.chainLit, 1).strokeRoundedRect(bar.x, bar.y, bar.w, bar.h, 12);
    tweezers(g, bar.x + 40, bar.y + bar.h / 2, 24, INK);
    this.text("ui", bar.x + bar.w / 2 + 14, bar.y + bar.h / 2, CANCEL_LABEL, 16, INK_CSS);
  }

  /** 底部一行提示：最近一次拒绝的原因（任选模式里放在横幅的位置，因为队列上移盖住了车道）。 */
  private messages(game: Game, view: ViewInfo, pickP: number): void {
    const g = this.graphics.ui;
    const lane = game.layout.lane;
    const refusal = view.refusal;
    const showing = refusal !== null && this.fx.now - refusal.at < FEEDBACK_TICKS;
    const x = STAGE_SIZE.width / 2;
    const pill = (y: number, text: string, color: string, w: number): void => {
      g.fillStyle(PAPER, 0.95).fillRoundedRect(x - w / 2, y - 13, w, 26, 13);
      g.lineStyle(1.5, INK, 0.5).strokeRoundedRect(x - w / 2, y - 13, w, 26, 13);
      this.text("ui", x, y, text, 14, color);
    };
    if (pickP > 0.5) {
      const y = game.layout.art.y + game.layout.art.h + 28 - this.shiftY;
      if (showing) pill(y, feedbackText(refusal.cue), "#B42318", 300);
      else this.text("ui", x, y, pickBanner(game.toolsLeft("pick")), 14, CREAM_CSS);
      return;
    }
    if (showing) pill(lane.y + lane.h / 2, feedbackText(refusal.cue), "#B42318", 300);
  }

  // ---- 弹窗：便签纸 + 通关的奖状 ---------------------------------------------------------------------------------

  private popups(game: Game, view: ViewInfo): void {
    const g = this.graphics.popup;
    const state = game.state;
    const s = game.session;
    const revive = this.fx.get("popup", "revive");
    if (view.revive !== null && revive !== undefined) {
      const e = this.fx.e("popup", "revive");
      if (state === "revive" && e !== null)
        this.note(
          e,
          [
            { text: REVIVE_TITLE, y: 54, size: 24, color: INK_CSS },
            { text: progressText(view.revive.progress), y: 96, size: 16, color: "#B4530A" },
            { text: causeText(view.revive.cause), y: 128, size: 14, color: INK_CSS },
          ],
          [
            [WORKSHOP_POPUPS.primary, reviveLabel(s.config.reviveLimit - s.revivesUsed), true],
            [WORKSHOP_POPUPS.secondary, GIVE_UP_LABEL, false],
          ],
        );
      else if (revive.state === "close" && this.fx.playing("popup", "revive")) {
        const closing = this.fx.e("popup", "revive") as number;
        g.fillStyle(0x2b1a0e, 0.55 * (1 - closing)).fillRect(0, 0, STAGE_SIZE.width, STAGE_SIZE.height);
      }
    }
    if (state === "failed" && view.failed !== null) {
      const e = this.fx.e("popup", "failed");
      const drop = this.fx.e("popup", "failTitle") ?? 0;
      if (e !== null)
        this.note(
          e,
          [
            { text: FAILED_TITLE, y: 58 - 40 * (1 - drop), size: 28, color: "#B42318" },
            { text: progressText(view.failed.progress), y: 112, size: 16, color: "#B4530A" },
          ],
          [[WORKSHOP_POPUPS.single, RESTART_LABEL, true]],
        );
    }
    if (state === "won" && view.won !== null) this.award(view.won);
  }

  /** 便签纸：黄色纸片 + 胶带 + 淡横线 + 折角。按 `e` 缩放（back-out 打开）；按钮不缩放（命中区固定）。 */
  private note(
    e: number,
    lines: readonly { text: string; y: number; size: number; color: string }[],
    buttons: readonly (readonly [Rect, string, boolean])[],
  ): void {
    const g = this.graphics.popup;
    const s = Math.max(0.001, e);
    const P = WORKSHOP_POPUPS.panel;
    const cx = P.x + P.w / 2;
    const cy = P.y + P.h / 2;
    g.fillStyle(0x2b1a0e, 0.55 * Math.min(1, s)).fillRect(0, 0, STAGE_SIZE.width, STAGE_SIZE.height);
    const r = { x: cx - (P.w / 2) * s, y: cy - (P.h / 2) * s, w: P.w * s, h: P.h * s };
    g.fillStyle(0x000000, 0.3).fillRoundedRect(r.x + 4, r.y + 7, r.w, r.h, 6);
    g.fillStyle(0xffe680, 1).fillRoundedRect(r.x, r.y, r.w, r.h, 6);
    g.fillStyle(0xf4cf4d, 1).fillRect(r.x, r.y, r.w, 8 * s);
    if (e >= 0.9) {
      g.lineStyle(1, 0x6fa8dc, 0.35);
      for (let y = P.y + 78; y < P.y + P.h - 54; y += 26) g.lineBetween(P.x + 16, y, P.x + P.w - 16, y);
      // 折角
      g.fillStyle(0xe6c24a, 1).fillTriangle(r.x + r.w, r.y + r.h - 26, r.x + r.w - 26, r.y + r.h, r.x + r.w, r.y + r.h);
      g.fillStyle(0xfff3b0, 1).fillTriangle(
        r.x + r.w - 26,
        r.y + r.h - 26,
        r.x + r.w - 26,
        r.y + r.h,
        r.x + r.w,
        r.y + r.h - 26,
      );
      // 胶带
      g.fillStyle(0xffffff, 0.55).fillRect(cx - 38, P.y - 10, 76, 22);
      g.lineStyle(1, INK, 0.25).strokeRect(cx - 38, P.y - 10, 76, 22);
    }
    if (e < 0.9) return;
    for (const line of lines) this.text("popup", cx, P.y + line.y, line.text, line.size, line.color);
    const g2 = this.graphics.popup;
    for (const [rect, label, primary] of buttons) {
      g2.fillStyle(0x000000, 0.2).fillRoundedRect(rect.x, rect.y + 3, rect.w, rect.h, 12);
      if (primary) g2.fillStyle(0xf4a93a, 1).fillRoundedRect(rect.x, rect.y, rect.w, rect.h, 12);
      else g2.fillStyle(PAPER, 1).fillRoundedRect(rect.x, rect.y, rect.w, rect.h, 12);
      g2.lineStyle(2, INK, 0.85).strokeRoundedRect(rect.x, rect.y, rect.w, rect.h, 12);
      this.text("popup", rect.x + rect.w / 2, rect.y + rect.h / 2, label, 15, INK_CSS);
    }
  }

  /** 通关的奖状（装框之后）：标题带、统计、「再做一幅」。木框落下过半才出标题，落定才出按钮（命中区同步）。 */
  private award(won: { readonly dispatched: number; readonly revives: number }): void {
    const t = this.fx.t("level.win", "title");
    if (t === null || t < 0.55) return;
    const g = this.graphics.popup;
    const a = clamp01((t - 0.55) / 0.3);
    const cx = STAGE_SIZE.width / 2;
    const y = this.plate.y + this.plate.h + FRAME + 38;
    g.fillStyle(0x000000, 0.22 * a).fillRoundedRect(cx - 118, y - 20 + 4, 236, 44, 10);
    g.fillStyle(PAPER, a).fillRoundedRect(cx - 118, y - 20, 236, 44, 10);
    g.lineStyle(2, INK, 0.8 * a).strokeRoundedRect(cx - 118, y - 20, 236, 44, 10);
    g.fillStyle(this.c.tick, a).fillTriangle(cx - 118, y - 4, cx - 134, y + 2, cx - 118, y + 8);
    g.fillStyle(this.c.tick, a).fillTriangle(cx + 118, y - 4, cx + 134, y + 2, cx + 118, y + 8);
    if (a < 1) return;
    this.text("popup", cx, y + 2, WON_TITLE, 26, INK_CSS);
    this.text("popup", cx, y + 44, winStats(won.dispatched, won.revives), 14, INK_CSS);
    if (t < 1) return;
    const r = WORKSHOP_POPUPS.win;
    g.fillStyle(0x000000, 0.22).fillRoundedRect(r.x, r.y + 3, r.w, r.h, 12);
    g.fillStyle(0xf4a93a, 1).fillRoundedRect(r.x, r.y, r.w, r.h, 12);
    g.lineStyle(2, INK, 0.85).strokeRoundedRect(r.x, r.y, r.w, r.h, 12);
    this.text("popup", r.x + r.w / 2, r.y + r.h / 2, WIN_AGAIN_LABEL, 16, INK_CSS);
  }
}
