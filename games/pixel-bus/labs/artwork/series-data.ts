// 只读采集。一次公开出画任务只记一行，分层任务按父任务记账，成图取合成子任务落件。
import { z } from "@erp4/sdk";
import { decodePng, encodePng, resizeRgba } from "@erp4/sdk/png";
import {
  artChildren,
  getItem,
  getJob,
  imageEvidence,
  itemContent,
  type Job,
  producedItems,
} from "../../scripts/api.ts";
import { SPLIT_KEY } from "../../src/server/art/chains/pixel-openai/split.ts";
import { routeInfo } from "../../src/server/art/chains/routes.ts";
import type { ExperimentRow } from "./series-html.ts";
import { routes } from "./series-plan.ts";

const api = { getJob, getItem, itemContent, artChildren, imageEvidence };
const Root = z.looseObject({
  type: z.string(),
  basis: z.looseObject({ fingerprint: z.string().min(1) }),
  params: z.looseObject({ size: z.literal("s38x52") }),
  started_at: z.iso.datetime().nullable(),
  finished_at: z.iso.datetime().nullable(),
});
const Article = z.looseObject({
  id: z.uuid(),
  title: z.string(),
  product_id: z.literal("artwork"),
  producer_job_id: z.uuid().nullable(),
  attributes: z.looseObject({ size: z.literal("s38x52") }),
  review: z.looseObject({
    status: z.enum(["APPROVED", "REJECTED", "PENDING", "REFERENCE"]),
    note: z.string().nullable(),
    tags: z.array(z.string()),
  }),
});
const Measures = z.looseObject({
  chain: z.string(),
  chain_version: z.int().positive(),
  picture_hit: z.boolean(),
  picture_loss: z.number(),
  picture_model: z.string(),
  picture_model_version: z.int(),
  colors: z.number(),
  row_colors: z.number(),
  outline_coverage: z.number(),
});
const png = (bytes: Uint8Array, grid = false) => {
  const input = decodePng(bytes);
  const { width, height } = input;
  const scale = 512 / Math.max(width, height);
  // 只压缩 HTML 的预览。原图仍保存在任务证据中，评估只使用原格结果。
  if (!grid && scale < 1)
    bytes = encodePng(
      resizeRgba(input, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))),
    );
  if (grid && (width !== 38 || height !== 52)) throw Error("画作内容不符合 38×52");
  return "data:image/png;base64," + Buffer.from(bytes).toString("base64");
};
export async function reference(id: string, read = api) {
  const item = Article.parse(await read.getItem(id));
  if (item.review.status !== "REFERENCE" || item.id !== id) throw Error("对照栏只允许竞品参考件 " + id);
  return { title: item.title, image: png(await read.itemContent(id), true) };
}
function inputMode(params: Record<string, unknown>, route: (typeof routes)[number]) {
  if (route.code === "B3") return "参考图引导";
  if (route.code === "C3") return "观察修订";
  if (route.code === "C1") return "文字直绘";
  if (route.code === "E1") return "角色与几何背景";
  if (typeof params.evidence === "string" || typeof params.original === "string") return "原图转换";
  if (typeof params.commands === "string") return "离线指令";
  if (typeof params.rows === "string") return "矩阵输入";
  if (typeof params.image === "string") return "图片导入";
  if (route.key === SPLIT_KEY) return "分层生成";
  return route.job.paid ? "模型生成" : route.family;
}
export async function observe(round: string, subject: string, id: string, read = api): Promise<ExperimentRow> {
  const raw = await read.getJob(id);
  const job = Root.parse(raw);
  const route = routes.find((r) => r.type === job.type);
  if (!route || raw.id !== id || raw.parent_job_id !== null) throw Error("仅可选公开出画根任务 " + id);
  const split = route.key === SPLIT_KEY;
  const params: Record<string, unknown> = { ...job.params };
  const duration = job.started_at && job.finished_at ? Date.parse(job.finished_at) - Date.parse(job.started_at) : null;
  const cost = jobCost(raw, route.job.paid === true);
  const row: ExperimentRow = {
    mode: inputMode(params, route),
    round,
    subject,
    job: id,
    type: job.type,
    code: route.code,
    family: route.family,
    refs: route.refs,
    title: route.title,
    version: null,
    fingerprint: job.basis.fingerprint,
    state: raw.state,
    params,
    error: raw.failure ? [raw.failure.code, raw.failure.detail].filter(Boolean).join(" · ") : null,
    original: null,
    cost,
    duration,
    item: null,
  };
  // 原图只是预览依据。坏图本身就可能是技术拒收原因，不能让它抹去整轮失败记录。
  const preview = async (readBytes: () => Promise<Uint8Array>, slot: "original" | "guide" = "original") => {
    try {
      row[slot] = png(await readBytes());
    } catch (error) {
      row.error = [row.error, "原图读取失败：" + String(error)].filter(Boolean).join(" · ");
    }
  };
  if (typeof params.image === "string") {
    const encoded = params.image;
    await preview(async () => Buffer.from(encoded, "base64"));
    delete params.image;
  }
  if (raw.state === "SUCCEEDED") {
    const items = producedItems(raw);
    const itemId = split ? items.artwork : items.item;
    if (!itemId) throw Error("每个实验须恰好产出一张画作 " + id);
    const item = Article.parse(await read.getItem(itemId));
    if (item.id !== itemId || item.review.status === "REFERENCE") throw Error("成图身份不符或为参考件 " + itemId);
    const a = Measures.parse(item.attributes);
    if (split) {
      const child = (await read.artChildren(id)).find((c) => c.id === item.producer_job_id);
      if (child?.type !== "pixel_bus.art_compose" || child.parent_job_id !== id || a.chain !== "art_compose")
        throw Error("分层合成任务与成图不符 " + id);
      row.params = { ...params, 合成子任务: child.id, 合成工艺: routeInfo(a.chain).code + " v" + a.chain_version };
    } else {
      if (a.chain !== route.key || item.producer_job_id !== id) throw Error("成图不属于此路线或任务 " + id);
      row.version = a.chain_version;
    }
    row.item = {
      id: item.id,
      title: item.title,
      image: png(await read.itemContent(itemId), true),
      status: item.review.status,
      tags: item.review.tags,
      note: item.review.note,
      model: a.picture_model + " v" + a.picture_model_version,
      hit: a.picture_hit,
      colors: a.colors,
      rowColors: a.row_colors,
      outline: a.outline_coverage,
      loss: a.picture_loss,
    };
  }
  const referenceId = route.code === "B3" ? job.params.reference : job.params.original;
  if (typeof referenceId === "string" && ["A1", "A2", "A3", "B3"].includes(route.code)) {
    await preview(() => read.itemContent(z.uuid().parse(referenceId)), route.code === "B3" ? "guide" : "original");
  }
  let source = job.params.evidence;
  if (!split && raw.child_count) {
    const children = await read.artChildren(id);
    const generated = children.find((c) => c.type === "images.generate" && c.state === "SUCCEEDED");
    if (generated) source = z.looseObject({ evidence_id: z.uuid() }).parse(generated.result).evidence_id;
  }
  if (typeof source === "string") {
    row.params = { ...row.params, 原图证据: source };
    await preview(() => read.imageEvidence(z.uuid().parse(source)));
  }
  return row;
}
export function jobCost(job: Job, paid: boolean): number | null {
  if (!job.cost) return !paid || job.child_count === 0 ? 0 : null;
  if (job.cost.status !== "CONFIRMED" || job.cost.micros.USD === undefined || Object.keys(job.cost.micros).length !== 1)
    return null;
  return job.cost.micros.USD / 1e6;
}
