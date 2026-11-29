// 按一局游戏的此刻画整个画面：顶栏、画作与豆子、车位（含锁定）、车道、各列车队、在途豆子、道具栏、反馈与浮窗。
// 只画，不判规则、不走时钟：场景每帧调用。坐标先按参考舞台（参考像素）算，再乘渲染倍数 `k`。
import type Phaser from "phaser";
import {
  ART,
  CAR_HALF,
  cellCentre,
  cellSize,
  DOCK_RECTS,
  EMPTY_CELL,
  type Game,
  HUD,
  LANE,
  type Level,
  type Rect,
  TOOL_RECTS,
} from "../../../src/shared/index.ts";
import { POPUP, POPUP_PRIMARY, POPUP_SECONDARY, POPUP_SINGLE, RESTART_BUTTON } from "../layout.ts";
import { queueCars } from "../targets.ts";
import { feedbackText, TOOL_TITLES, usableDocksText } from "../texts.ts";

const INK = 0x1f2937;
const FAINT = 0xe5e7eb;
const SLOT = 0x9ca3af;
const LOCKED = 0xd1d5db;
const SILHOUETTE = 0xcbd5e1;
const PRIMARY = 0x1677ff;
const DANGER = "#cf1322";

/** 反馈显示多久（tick）。 */
export const FEEDBACK_TICKS = 90;

const hexNumber = (hex: string): number => Number.parseInt(hex.slice(1), 16);

/** 一组复用的 Text 对象（每帧新建文字会反复创建画布）。 */
export class Labels {
  private readonly texts: Phaser.GameObjects.Text[];
  private used = 0;

  constructor(scene: Phaser.Scene, capacity: number, depth: number) {
    this.texts = Array.from({ length: capacity }, () =>
      scene.add
        .text(0, 0, "", { fontFamily: "-apple-system,'PingFang SC',sans-serif", color: "#ffffff", align: "center" })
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
 * 文字。一帧最多用到的文字：棋盘层顶栏 3、车位 5、车 ≤ 6 列 × 4 排 + 停靠与驶入 12（每车至多 2 行）；界面层道具 6、
 * 反馈 1；浮窗 4。
 */
const LAYERS = { board: { depth: 0, labels: 80 }, ui: { depth: 10, labels: 8 }, popup: { depth: 20, labels: 6 } };
type Layer = keyof typeof LAYERS;

export class Painter {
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
    this.text(HUD.x + 62, HUD.y + HUD.h / 2, usableDocksText(game.usableDocks()), 14, "#1f2937");
    this.text(HUD.x + HUD.w / 2 + 20, HUD.y + HUD.h / 2, `已发 ${s.dispatched} / ${game.cars}`, 14, "#6b7280");
    this.outline(this.g, RESTART_BUTTON, SLOT, 1.5, 8);
    this.text(RESTART_BUTTON.x + RESTART_BUTTON.w / 2, RESTART_BUTTON.y + RESTART_BUTTON.h / 2, "重来", 14, "#1f2937");
  }

  private artwork(game: Game): void {
    const { width: W, height: H, rows } = game.level.artwork;
    const size = cellSize(W, H);
    const k = this.k;
    const left = ART.x + (ART.w - size * W) / 2;
    const top = ART.y + (ART.h - size * H) / 2;
    this.rect(this.g, { x: left - 6, y: top - 6, w: size * W + 12, h: size * H + 6 }, 0xf3f4f6, 1, 8);
    // 豆子起身后原格画成空（D2「结算与呈现」：格子只在锁定时变空，画面上离开不触发结算）。
    const gone = new Set<number>();
    for (const lock of game.session.locks) if (game.presenter.beadLeftCell(lock.seq)) gone.add(lock.r * W + lock.c);
    const radius = size * 0.42;
    rows.forEach((row, r) => {
      for (let c = 0; c < W; c++) {
        const key = row[c] as string;
        if (key === EMPTY_CELL || gone.has(r * W + c)) continue;
        const at = cellCentre(r, c, W, H);
        this.g.fillStyle(this.color(key), 1).fillCircle(at.x * k, at.y * k, radius * k);
      }
    });
    // 唯一开放的底边。
    this.g
      .lineStyle(2 * k, SLOT, 1)
      .lineBetween(left * k, (top + size * H) * k, (left + size * W) * k, (top + size * H) * k);
  }

  private docks(game: Game): void {
    const s = game.session;
    DOCK_RECTS.forEach((r, d) => {
      if (s.open[d] === true) this.outline(this.g, r, SLOT, 1.5, 8);
      else if (d < 5) {
        // 被本关等待上限锁定的车位：灰色、不可点（B2-0002 §5）。
        this.rect(this.g, r, LOCKED, 0.6, 8);
        this.text(r.x + r.w / 2, r.y + r.h / 2, "锁", 13, "#9ca3af");
      } else {
        const k = this.k;
        this.g.lineStyle(1 * k, FAINT, 1).strokeRoundedRect(r.x * k, r.y * k, r.w * k, r.h * k, 8 * k);
      }
    });
    const k = this.k;
    this.g.lineStyle(1 * k, FAINT, 1).lineBetween(0, (LANE.y + LANE.h / 2) * k, LANE.w * k, (LANE.y + LANE.h / 2) * k);
  }

  private carBox(at: { x: number; y: number }): Rect {
    return { x: (at.x - CAR_HALF.w) / 10, y: (at.y - CAR_HALF.h) / 10, w: CAR_HALF.w / 5, h: CAR_HALF.h / 5 };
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
      const box = this.carBox(at);
      this.rect(this.g, box, this.color(c.color), 1, 8);
      const left = c.seats - (p.boarded.get(id) ?? 0);
      if (left > 0) this.text(box.x + box.w / 2, box.y + box.h / 2, String(left), 18);
    }
    // 列中的车：队首能发照常画；会超等待上限的置灰并标「上限」；任选模式里可选的后排车描蓝边。
    for (const box of queueCars(game)) {
      const view = s.view(box.id);
      const refusal = game.tapRefusal(box.id);
      const capped = refusal === "waitCap";
      const alpha = capped ? 0.3 : 1;
      this.rect(this.g, box, view === null ? SILHOUETTE : this.color(view.color), alpha, 8);
      if (game.state === "pick" && s.isSelectableBack(box.id) && refusal === null)
        this.outline(this.overlay, box, PRIMARY, 3, 8);
      if (view !== null) this.text(box.x + box.w / 2, box.y + box.h / 2 - (capped ? 6 : 0), String(view.seats), 18);
      if (capped) this.text(box.x + box.w / 2, box.y + box.h - 10, "上限", 11, "#1f2937");
    }
  }

  private beadsInFlight(game: Game): void {
    const { width: W, height: H } = game.level.artwork;
    const k = this.k;
    // 在途豆子比格里的豆子小一些（大画作的格子很大，跑起来会挡住车位），但不小于格里豆子的一半。
    const radius = Math.min(cellSize(W, H) * 0.42, Math.max(10, cellSize(W, H) * 0.21));
    for (const run of game.presenter.runs.values()) {
      if (run.done) continue;
      const at = game.presenter.beadPoint(run);
      const color = this.color(game.session.car(run.lock.carId).color);
      this.overlay.fillStyle(color, 1).fillCircle((at.x / 10) * k, (at.y / 10) * k, radius * k);
      this.overlay.lineStyle(1 * k, INK, 0.25).strokeCircle((at.x / 10) * k, (at.y / 10) * k, radius * k);
    }
  }

  private tools(game: Game): void {
    const k = this.k;
    const top = (TOOL_RECTS[0] as Rect).y - 8;
    // 道具栏盖住从屏幕下方前移上来的车。
    this.overlay.fillStyle(0xffffff, 1).fillRect(0, top * k, LANE.w * k, (844 - top) * k);
    const active = game.state === "playing" || game.state === "reaction" || game.state === "pick";
    (["pick", "shuffle", "sixth"] as const).forEach((tool, i) => {
      const r = TOOL_RECTS[i] as Rect;
      const left = game.toolsLeft(tool);
      const usable = active && left > 0;
      this.rect(this.overlay, r, usable ? PRIMARY : FAINT, 1, 12);
      const color = usable ? "#ffffff" : "#9ca3af";
      this.text(r.x + r.w / 2, r.y + r.h / 2 - 8, TOOL_TITLES[tool], 15, color, "ui");
      this.text(r.x + r.w / 2, r.y + r.h / 2 + 12, `剩 ${left} 次`, 11, color, "ui");
    });
  }

  private feedback(game: Game): void {
    const f = game.feedback;
    if (f === null || game.tick - f.tick >= FEEDBACK_TICKS) return;
    this.text(195, LANE.y + LANE.h / 2, feedbackText(f, game.usableDocks()), 14, DANGER, "ui");
  }

  private popup(game: Game): void {
    const state = game.state;
    if (state !== "revive" && state !== "won" && state !== "failed") return;
    const k = this.k;
    const g = this.graphics.popup;
    g.fillStyle(0xffffff, 0.6).fillRect(0, 0, LANE.w * k, 844 * k);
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
