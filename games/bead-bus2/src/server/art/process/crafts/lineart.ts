// 加工工艺「补线 → 线稿」（R67）：补线后用一种深色描主体外轮廓与部件内线，让部件各自成闭合的格（画面锁），再回环。
import { closeLines } from "../close-lines.ts";
import { chainCraft } from "../craft.ts";
import { lineArt } from "../line-art.ts";
import { STANDARD_LOOP } from "./loop-steps.ts";

export const lineart = chainCraft(
  { key: "lineart", version: 1, title: "补线 → 线稿" },
  [closeLines, lineArt],
  STANDARD_LOOP,
);
