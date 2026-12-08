// 按一局游戏的此刻画整个画面：顶栏、画作与豆子、车位（含锁定）、车道、各列车队、在途豆子、道具栏、反馈与浮窗。
// 只画，不判规则、不走时钟：场景每帧调用。坐标先按参考舞台（参考像素）算，再乘渲染倍数 `k`。
import type Phaser from "phaser";
import {
  type CarView,
  type Cue,
  carHalf,
  cellCentre,
  cellSize,
  EMPTY_CELL,
  type Game,
  type Level,
  type Rect,
  STAGE_SIZE,
} from "../../../src/shared/index.ts";
import { POPUP, POPUP_PRIMARY, POPUP_SECONDARY, POPUP_SINGLE, RESTART_BUTTON } from "../layout.ts";
import { queueCars } from "../targets.ts";
import { feedbackText, TOOL_TITLES, usableDocksText } from "../texts.ts";

const INK = 0x1f2937;
const FAINT = 0xe5e7eb;
const SLOT = 0x9ca3af;
const SILHOUETTE = 0xcbd5e1;
// 机制的占位图形（Q12-2，美术定稿另议）：浅蓝冰壳、粗链、灰色神秘车、深色拱形遮罩。
const ICE = 0xbfdbfe;
const ICE_EDGE = 0x60a5fa;
const CHAIN = 0x4b5563;
const MYSTERY = 0x6b7280;
const MASK = 0x374151;
const PRIMARY = 0x1677ff;
const DANGER = "#cf1322";

/** 反馈显示多久（tick）。 */
export const FEEDBACK_TICKS = 90;

const hexNumber = (hex: string): number => Number.parseInt(hex.slice(1), 16);

/** 一组复用的 Text 对象（每帧新建文字会反复创建画布）。 */
export class Labels {
  private readonly texts: Phaser.GameObjects.Text[];
  private used = 0;

  constructor(scene: Phaser.Scene, capacity: number, depth: number, fontStyle?: string) {
    this.texts = Array.from({ length: capacity }, () =>
      scene.add
        .text(0, 0, "", {
          fontFamily: "-apple-system,'PingFang SC',sans-serif",
          color: "#ffffff",
          align: "center",
          ...(fontStyle === undefined ? {} : { fontStyle }),
        })
        .setOrigin(0.5)
        .setDepth(depth)
        .setVisible(false),
    );
  }

  begin(): void {
    this.used = 0;
  }

  put(x: number, y: number, text: string, size: number, color: string): void {
    const label = this.texts[this.used];
    if (label === undefined) throw new Error("draw: more labels than the pool holds");
    this.used += 1;
    label.setPosition(x, y).setText(text).setColor(color).setFontSize(size).setVisible(true);
  }

  end(): void {
    for (let i = this.used; i < this.texts.length; i++) (this.texts[i] as Phaser.GameObjects.Text).setVisible(false);
  }
}

/**
 * 三层，从下到上：棋盘（顶栏、画作、车位、车）与它的文字；界面（在途豆子、道具栏、任选描边）与它的文字；浮窗与它的
 * 文字。一帧最多用到的文字：棋盘层顶栏 3、车位 5、车 ≤ 6 列 × 4 排 × 2（座位或问号，加冰冻数字）+ 停靠与驶入 12
 * （每车至多 2 行）；界面层道具 6、反馈 1；浮窗 4。
 */
const LAYERS = { board: { depth: 0, labels: 80 }, ui: { depth: 10, labels: 8 }, popup: { depth: 20, labels: 6 } };
type Layer = keyof typeof LAYERS;

/** 最近一次「不行」的反馈：拒绝点车或道具用不了；下次受理（或重新开始）时清除。 */
export type Refusal = Cue<"tap.rejected"> | Cue<"tool.refused">;

export class Painter {
  /** 最近一次拒绝（B2-0018 §1 约定 9：提示读 cue，不读 `Game` 上的字段）。 */
  refusal: Refusal | null = null;
  private readonly graphics: Record<Layer, Phaser.GameObjects.Graphics>;
  private readonly labels: Record<Layer, Labels>;
  private readonly k: number;
  private readonly colors: Map<string, number>;

  constructor(scene: Phaser.Scene, level: Level, k: number) {
    const layer = (l: Layer) => ({
      g: scene.add.graphics().setDepth(LAYERS[l].depth),
      t: new Labels(scene, LAYERS[l].labels, LAYERS[l].depth + 1),
    });
    const board = layer("board");
    const ui = layer("ui");
    const popup = layer("popup");
    this.graphics = { board: board.g, ui: ui.g, popup: popup.g };
    this.labels = { board: board.t, ui: ui.t, popup: popup.t };
    this.k = k;
    this.colors = new Map(Object.entries(level.artwork.palette).map(([key, hex]) => [key, hexNumber(hex)]));
  }

  /** 消费本步的 cue：记下最近一次拒绝，受理或重新开始时清除。 */
  observe(cues: readonly Cue[]): void {
    for (const cue of cues) {
      if (cue.kind === "tap.rejected" || cue.kind === "tool.refused") this.refusal = cue;
      else if (
        cue.kind === "tap.accepted" ||
        cue.kind === "sixth.claimed" ||
        cue.kind === "shuffle.done" ||
        cue.kind === "pick.entered" ||
        cue.kind === "level.started"
      )
        this.refusal = null;
    }
  }

  private color(key: string): number {
    const c = this.colors.get(key);
    if (c === undefined) throw new Error(`draw: colour ${key} is not in the level's palette`);
    return c;
  }

  private rect(g: Phaser.GameObjects.Graphics, r: Rect, fill: number, alpha = 1, radius = 6): void {
    const k = this.k;
    g.fillStyle(fill, alpha).fillRoundedRect(r.x * k, r.y * k, r.w * k, r.h * k, radius * k);
  }

  private outline(g: Phaser.GameObjects.Graphics, r: Rect, color: number, width = 1.5, radius = 6): void {
    const k = this.k;
    g.lineStyle(width * k, color, 1).strokeRoundedRect(r.x * k, r.y * k, r.w * k, r.h * k, radius * k);
  }

  private text(x: number, y: number, text: string, size: number, color = "#ffffff", layer: Layer = "board"): void {
    this.labels[layer].put(x * this.k, y * this.k, text, size * this.k, color);
  }

  private get g(): Phaser.GameObjects.Graphics {
    return this.graphics.board;
  }

  private get overlay(): Phaser.GameObjects.Graphics {
    return this.graphics.ui;
  }

  draw(game: Game): void {
    for (const layer of Object.keys(LAYERS) as Layer[]) {
      this.graphics[layer].clear();
      this.labels[layer].begin();
    }
    this.hud(game);
    this.artwork(game);
    this.docks(game);
    this.cars(game);
    this.beadsInFlight(game);
    this.tools(game);
    this.feedback(game);
    this.popup(game);
    for (const labels of Object.values(this.labels)) labels.end();
  }

  private hud(game: Game): void {
    const s = game.session;
    const HUD = game.layout.hud;
    this.text(HUD.x + 62, HUD.y + HUD.h / 2, usableDocksText(game.usableDocks()), 14, "#1f2937");
    this.text(HUD.x + HUD.w / 2 + 20, HUD.y + HUD.h / 2, `已发 ${s.dispatched} / ${game.cars}`, 14, "#6b7280");
    this.outline(this.g, RESTART_BUTTON, SLOT, 1.5, 8);
    this.text(RESTART_BUTTON.x + RESTART_BUTTON.w / 2, RESTART_BUTTON.y + RESTART_BUTTON.h / 2, "重来", 14, "#1f2937");
  }

  private artwork(game: Game): void {
    const { width: W, height: H, rows } = game.level.artwork;
    const layout = game.layout;
    const ART = layout.art;
    const size = cellSize(layout, W, H);
    const k = this.k;
    const left = ART.x + (ART.w - size * W) / 2;
    const top = ART.y + (ART.h - size * H) / 2;
    this.rect(this.g, { x: left - 6, y: top - 6, w: size * W + 12, h: size * H + 6 }, 0xf3f4f6, 1, 8);
    // 豆子起身后原格画成空（D2「结算与呈现」：格子只在锁定时变空，画面上离开不触发结算）。
    const gone = new Set<number>();
    for (const lock of game.session.locks) if (game.presenter.beadLeftCell(lock.seq)) gone.add(lock.r * W + lock.c);
    // Beads fill their whole cell: round beads on the light frame left ~45% of the picture showing the frame colour,
    // which washed the true palette colours out on large grids.
    rows.forEach((row, r) => {
      for (let c = 0; c < W; c++) {
        const key = row[c] as string;
        if (key === EMPTY_CELL || gone.has(r * W + c)) continue;
        const at = cellCentre(layout, r, c, W, H);
        this.g.fillStyle(this.color(key), 1).fillRect((at.x - size / 2) * k, (at.y - size / 2) * k, size * k, size * k);
      }
    });
    // 唯一开放的底边。
    this.g
      .lineStyle(2 * k, SLOT, 1)
      .lineBetween(left * k, (top + size * H) * k, (left + size * W) * k, (top + size * H) * k);
  }

  private docks(game: Game): void {
    const s = game.session;
    const { docks, lane: LANE } = game.layout;
    docks.forEach((r, d) => {
      if (s.open[d] === true) this.outline(this.g, r, SLOT, 1.5, 8);
      else {
        const k = this.k;
        this.g.lineStyle(1 * k, FAINT, 1).strokeRoundedRect(r.x * k, r.y * k, r.w * k, r.h * k, 8 * k);
      }
    });
    const k = this.k;
    this.g.lineStyle(1 * k, FAINT, 1).lineBetween(0, (LANE.y + LANE.h / 2) * k, LANE.w * k, (LANE.y + LANE.h / 2) * k);
  }

  private carBox(game: Game, at: { x: number; y: number }): Rect {
    const half = carHalf(game.layout);
    return { x: (at.x - half.w) / 10, y: (at.y - half.h) / 10, w: half.w / 5, h: half.h / 5 };
  }

  private cars(game: Game): void {
    const s = game.session;
    const p = game.presenter;
    // 车位上的、驶入中的与驶离中的车。
    for (const id of s.carIds()) {
      const c = s.car(id);
      if (c.phase !== "driving" && c.phase !== "docked" && c.phase !== "departed") continue;
      const at = p.carPoint(id);
      if (at === null) continue;
      const box = this.carBox(game, at);
      this.rect(this.g, box, this.color(c.color), 1, 8);
      const left = c.seats - (p.boarded.get(id) ?? 0);
      if (left > 0) this.text(box.x + box.w / 2, box.y + box.h / 2, String(left), 18);
    }
    // 列中的车：按呈现（剪影、问号、遮罩、冰冻、双车）画；任选模式里可选的后排车描蓝边。
    const boxes = queueCars(game);
    for (const box of boxes) {
      const view = s.display(box.id);
      this.queueCar(box, view);
      if (game.state === "pick" && s.isSelectableBack(box.id) && game.tapRefusal(box.id) === null)
        this.outline(this.overlay, box, PRIMARY, 3, 8);
    }
    // 双车的链子画在两辆车之上：两辆都露出时由左边那辆画一条连到另一辆；另一辆看不见时只朝它的一侧露一小截。
    const k = this.k;
    for (const box of boxes) {
      const view = s.display(box.id);
      if (view.kind !== "car" || view.pair === null) continue;
      const mate = boxes.find((other) => other.id === view.pair?.partner);
      const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
      this.g.lineStyle(6 * k, CHAIN, 1);
      if (mate !== undefined) {
        if (view.pair.side === "right")
          this.g.lineBetween((box.x + box.w) * k, centre.y * k, mate.x * k, (mate.y + mate.h / 2) * k);
      } else {
        const edge = centre.x + (view.pair.side === "left" ? -1 : 1) * (box.w / 2);
        this.g.lineBetween(edge * k, centre.y * k, (edge + (view.pair.side === "left" ? -10 : 10)) * k, centre.y * k);
      }
    }
  }

  /** 列中一辆车：剪影；灰车 +「?」；拱形遮罩 + 本列数字；冰壳 + 剩余数；普通车。 */
  private queueCar(box: Rect, view: CarView): void {
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const k = this.k;
    switch (view.kind) {
      case "silhouette":
        this.rect(this.g, box, SILHOUETTE, 1, 8);
        return;
      case "mystery":
        this.rect(this.g, box, MYSTERY, 1, 8);
        this.text(cx, cy, "?", 22);
        return;
      case "tunnel":
        this.g.fillStyle(MASK, 1).fillRoundedRect(box.x * k, box.y * k, box.w * k, box.h * k, {
          tl: (box.w / 2) * k,
          tr: (box.w / 2) * k,
          bl: 4 * k,
          br: 4 * k,
        });
        this.text(cx, cy + 6, String(view.number), 18);
        return;
      case "car":
        this.rect(this.g, box, this.color(view.color), 1, 8);
        this.text(cx, cy, String(view.seats), 18);
        if (view.freeze > 0) {
          this.rect(this.g, box, ICE, 0.6, 8);
          this.outline(this.g, box, ICE_EDGE, 2.5, 8);
          this.text(box.x + 10, box.y + 9, String(view.freeze), 13, "#1e3a8a");
        }
    }
  }

  private beadsInFlight(game: Game): void {
    const { width: W, height: H } = game.level.artwork;
    const k = this.k;
    // 在途豆子比格里的豆子小一些（大画作的格子很大，跑起来会挡住车位），但不小于格里豆子的一半。
    const size = cellSize(game.layout, W, H);
    const radius = Math.min(size * 0.42, Math.max(10, size * 0.21));
    const corner = radius * 0.4;
    for (const run of game.presenter.runs.values()) {
      if (run.done) continue;
      const at = game.presenter.beadPoint(run);
      const color = this.color(game.session.car(run.lock.carId).color);
      // 与格里的豆子同形状（方块），只缩小；圆角让小方块在飞行中不显得扎眼。
      const x = (at.x / 10 - radius) * k;
      const y = (at.y / 10 - radius) * k;
      this.overlay.fillStyle(color, 1).fillRoundedRect(x, y, radius * 2 * k, radius * 2 * k, corner * k);
      this.overlay.lineStyle(1 * k, INK, 0.25).strokeRoundedRect(x, y, radius * 2 * k, radius * 2 * k, corner * k);
    }
  }

  private tools(game: Game): void {
    const k = this.k;
    const { tools, lane: LANE } = game.layout;
    const top = (tools[0] as Rect).y - 8;
    // 道具栏盖住从屏幕下方前移上来的车。
    this.overlay.fillStyle(0xffffff, 1).fillRect(0, top * k, LANE.w * k, (STAGE_SIZE.height - top) * k);
    const active = game.state === "playing" || game.state === "reaction" || game.state === "pick";
    (["pick", "shuffle", "sixth"] as const).forEach((tool, i) => {
      const r = tools[i] as Rect;
      const left = game.toolsLeft(tool);
      const usable = active && left > 0;
      this.rect(this.overlay, r, usable ? PRIMARY : FAINT, 1, 12);
      const color = usable ? "#ffffff" : "#9ca3af";
      this.text(r.x + r.w / 2, r.y + r.h / 2 - 8, TOOL_TITLES[tool], 15, color, "ui");
      this.text(r.x + r.w / 2, r.y + r.h / 2 + 12, `剩 ${left} 次`, 11, color, "ui");
    });
  }

  private feedback(game: Game): void {
    const f = this.refusal;
    if (f === null || game.tick - f.tick >= FEEDBACK_TICKS) return;
    const LANE = game.layout.lane;
    this.text(195, LANE.y + LANE.h / 2, feedbackText(f), 14, DANGER, "ui");
  }

  private popup(game: Game): void {
    const state = game.state;
    if (state !== "revive" && state !== "won" && state !== "failed") return;
    const k = this.k;
    const g = this.graphics.popup;
    g.fillStyle(0xffffff, 0.6).fillRect(0, 0, STAGE_SIZE.width * k, STAGE_SIZE.height * k);
    this.rect(g, POPUP, 0xffffff, 1, 16);
    this.outline(g, POPUP, FAINT, 1.5, 16);
    const cx = POPUP.x + POPUP.w / 2;
    const s = game.session;
    const button = (r: Rect, label: string, primary: boolean): void => {
      if (primary) this.rect(g, r, PRIMARY, 1, 10);
      else this.outline(g, r, SLOT, 1.5, 10);
      this.text(r.x + r.w / 2, r.y + r.h / 2, label, 15, primary ? "#ffffff" : "#1f2937", "popup");
    };
    if (state === "revive") {
      this.text(cx, POPUP.y + 50, "卡住了", 22, "#1f2937", "popup");
      this.text(cx, POPUP.y + 88, "复活：让最先发出的几辆车直接坐满", 13, "#6b7280", "popup");
      button(POPUP_PRIMARY, `复活（剩 ${s.config.reviveLimit - s.revivesUsed} 次）`, true);
      button(POPUP_SECONDARY, "放弃", false);
      return;
    }
    const won = state === "won";
    this.text(cx, POPUP.y + 50, won ? "通关！" : "没有出路了", 22, won ? "#1f2937" : DANGER, "popup");
    this.text(cx, POPUP.y + 88, `发车 ${s.dispatched} 辆 · 复活 ${s.revivesUsed} 次`, 13, "#6b7280", "popup");
    button(POPUP_SINGLE, won ? "再玩一次" : "重来", true);
  }
}
