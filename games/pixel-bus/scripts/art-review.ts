// 同一批 Job 可以反复出报告，读的是当时冻结的请求和产物，不用今天的配方冒充历史请求。
import { z } from "@erp4/sdk";
import { artSizeByKey } from "../src/server/art/sizes.ts";
import { JOB_NAMESPACE } from "../src/shared/game.ts";
import { Job } from "./api.ts";
import { billedUsd } from "./art-results.ts";
import type { ReviewSample } from "./art-review-html.ts";

interface Selection {
  round: string;
  job: string;
}
const summary = z.array(z.object({ job_id: z.string().regex(/^[A-Za-z0-9_-]+$/) })).min(1);
export function parseRuns(args: readonly string[], read: (path: string) => unknown): Selection[] {
  const seen = new Set<string>();
  return args.flatMap((arg) => {
    const pos = arg.indexOf("=");
    if (pos < 1 || pos === arg.length - 1) throw Error("Use --run name=summary.json");
    const round = arg.slice(0, pos);
    return summary.parse(read(arg.slice(pos + 1))).map(({ job_id: job }) => {
      if (seen.has(job)) throw Error(`Duplicate job: ${job}`);
      seen.add(job);
      return { round, job };
    });
  });
}
interface Reader {
  job: (id: string) => Promise<unknown>;
  children: (id: string) => Promise<unknown>;
  item: (id: string) => Promise<unknown>;
  content: (id: string) => Promise<Uint8Array>;
  evidence: (id: string) => Promise<Uint8Array>;
}
const record = z.record(z.string(), z.unknown());
const child = z.object({
  id: z.string(),
  type: z.string(),
  state: z.string(),
  params: record,
  result: record.nullable(),
  failure: z.unknown().optional(),
});
const text = (x: unknown) => (typeof x === "string" ? x : null);
const num = (x: unknown) => (typeof x === "number" ? x : null);
const object = (x: unknown) => record.safeParse(x).data;
export const dataUri = (bytes: Uint8Array) => `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
export async function collectReview({ round, job }: Selection, api: Reader, note?: string): Promise<ReviewSample> {
  const root = Job.extend({ type: z.string(), params: record, basis: record }).parse(await api.job(job));
  if (
    root.id !== job ||
    root.type !== JOB_NAMESPACE + ".art_pixel_openai" ||
    !["SUCCEEDED", "FAILED", "CANCELED"].includes(root.state)
  )
    throw Error(`Expected a terminal pixel_bus.art_pixel_openai job: ${job}`);
  const chain = root.type.slice(JOB_NAMESPACE.length + 1);
  const size = artSizeByKey(z.string().parse(root.params.size));
  const children = z.array(child).parse(await api.children(job));
  const design =
    children
      .filter((x) => x.type === "texts.generate")
      .map((x) => object(x.result?.output))
      .find((x) => x?.design_zh !== undefined) ?? object(root.params.design);
  const purchase = children.find((x) => x.type === "images.generate");
  const evidenceId = text(purchase?.result?.evidence_id) ?? text(root.params.evidence);
  const source = evidenceId ? dataUri(await api.evidence(evidenceId)) : null;
  let image: string | null = null;
  let attrs: Record<string, unknown> = {};
  let itemId: string | undefined;
  if (root.state === "SUCCEEDED") {
    const { items } = z.object({ items: z.tuple([z.object({ item_id: z.string() })]) }).parse(root.result);
    itemId = items[0].item_id;
    attrs = z.object({ attributes: record }).parse(await api.item(itemId)).attributes;
    image = dataUri(await api.content(itemId));
  }
  const model = text(object(root.basis.image_provider)?.model);
  const writer = text(object(root.basis.text_provider)?.model);
  const fingerprint = z.string().min(1).parse(root.basis.fingerprint);
  return {
    round,
    job,
    chain,
    version: [fingerprint.slice(0, 12), writer, model].filter(Boolean).join(" · "),
    size: size.title,
    seed: num(root.params.seed),
    title: text(attrs.title) ?? text(design?.title) ?? text(object(root.params.brief)?.subject) ?? chain,
    state: root.state,
    failure: root.failure ? [root.failure.code, root.failure.detail].filter(Boolean).join(" · ") : null,
    cost: billedUsd(root),
    unbilled: root.cost === null,
    source,
    image,
    note: note ?? null,
    colors: num(attrs.colors),
    fidelity: num(attrs.fidelity),
    hit: typeof attrs.picture_hit === "boolean" ? attrs.picture_hit : null,
    readable: text(attrs.readable),
    details: {
      id: job,
      type: root.type,
      basis: root.basis,
      params: root.params,
      cost: root.cost,
      item_id: itemId,
      attributes: attrs,
      evidence_id: evidenceId,
      children: children.map((c) =>
        c.type === "images.match" ? { id: c.id, type: c.type, state: c.state, failure: c.failure } : c,
      ),
    },
  };
}
