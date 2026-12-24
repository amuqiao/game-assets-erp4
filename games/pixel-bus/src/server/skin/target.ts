import { z } from "@erp4/sdk";
import contract from "../export/contract.json" with { type: "json" };
import { SLOT_NAME } from "./content.ts";

type Product = "ui_image" | "skin_image";

// 仅约束普通图片工艺。外部原件和专用烘焙在入册时另验凭据。
export function targetProblem(target: string, product: Product, frames?: number) {
  if (target === "home.title") return "首页标题请使用三维标题制作或已烘焙的原图";
  if (target === "art.border") return "画框请使用专用烘焙原图";
  const slots = contract.slots.filter((s) => s.name === target || s.target === target);
  if (!slots.length) return;
  if (slots.some((s) => s.name.startsWith("frame."))) return "画框请使用专用烘焙原图";
  const matching = slots.filter((s) => s.product_id === product);
  if (!matching.length) return "目标用途属于其他产品";
  if (!matching.some((s) => (s.target ?? s.name) === target))
    return `请填写素材用途 ${matching[0]?.target}，不能填写册位名称`;
  if (frames !== undefined) return frameProblem(target, product, frames);
}

export function frameProblem(target: string, product: Product, frames: number) {
  const valid = new Set(
    contract.slots
      .filter((s) => s.product_id === product && (s.target ?? s.name) === target)
      .map((s) => s.spec.frames ?? 1),
  );
  if (valid.size && !valid.has(frames)) return `此用途的帧数应为 ${[...valid].join(" 或 ")}`;
}

export function imageTarget(product: Product, frames?: number) {
  return z
    .string()
    .regex(SLOT_NAME)
    .superRefine((target, ctx) => {
      const message = targetProblem(target, product, frames);
      if (message) ctx.addIssue({ code: "custom", message });
    });
}
