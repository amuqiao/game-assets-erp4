// Drawing a note on a 2D canvas: a paper with its title, its line count and one ruled line per line. Pure apart from
// the context it draws on, which is the subset of `CanvasRenderingContext2D` used here (tests pass a recorder).

/** The parts of a 2D context the note uses. */
export interface NoteCanvas {
  fillStyle: string | CanvasGradientLike;
  strokeStyle: string | CanvasGradientLike;
  lineWidth: number;
  font: string;
  textBaseline: "alphabetic" | "top" | "hanging" | "middle" | "ideographic" | "bottom";
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
}

/** Stands in for gradients and patterns, which the note never sets. */
type CanvasGradientLike = object;

export const NOTE_WIDTH = 360;
const PADDING = 20;
const HEADER = 76;
const LINE_HEIGHT = 24;
/** The canvas is drawn at twice its CSS size so it stays sharp on 2x screens. */
export const RENDER_SCALE = 2;

/** The note's CSS size: as tall as its lines (the host sizes the frame to it with `SIZE`). */
export function noteSize(lines: number): { width: number; height: number } {
  return { width: NOTE_WIDTH, height: HEADER + lines * LINE_HEIGHT + PADDING };
}

export function drawNote(ctx: NoteCanvas, note: { readonly title: string; readonly lines: number }): void {
  const { width, height } = noteSize(note.lines);
  ctx.setTransform(RENDER_SCALE, 0, 0, RENDER_SCALE, 0, 0);
  ctx.fillStyle = "#fff8c5";
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = "top";
  ctx.fillStyle = "#1f1f1f";
  ctx.font = "600 20px system-ui, sans-serif";
  ctx.fillText(note.title, PADDING, PADDING, width - 2 * PADDING);
  ctx.fillStyle = "#8c8c8c";
  ctx.font = "14px system-ui, sans-serif";
  ctx.fillText(`共 ${note.lines} 行`, PADDING, PADDING + 30);
  ctx.strokeStyle = "#e6d98a";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let line = 1; line <= note.lines; line += 1) {
    const y = HEADER + line * LINE_HEIGHT - 0.5;
    ctx.moveTo(PADDING, y);
    ctx.lineTo(width - PADDING, y);
  }
  ctx.stroke();
}
