// Image fixtures (ADR-0037 §1): card-lab's image Job types as a game declares them — a production type buying two
// candidates through the platform's `images.generate`, a type picking one piece of evidence again and a type taking an
// array of evidence — the evidence M1 lists, and the provider setting M3 answers. Checked against the contract with
// `satisfies`. Shared by the jsdom tests and the layout checks.
import type { components } from "@erp4/api-types";
import { jobType, page } from "./fixtures.ts";
import { job, jobId } from "./job-fixtures.ts";

type Schemas = components["schemas"];

const PRODUCTION_RESULT = { type: "object", properties: { items: { type: "array" } }, required: ["items"] };
const EVIDENCE_REF = { type: "string", "x-ref": { kind: "IMAGE_EVIDENCE" } };

export const PAINT = jobType("card_lab.art_draw", "画一张卡面", {
  kind: "PRODUCTION",
  execution: "ORCHESTRATED",
  product_ids: ["card"],
  child_types: ["images.generate"],
  paid: true,
  params_schema: {
    type: "object",
    properties: { prompt: { type: "string", title: "提示词", minLength: 1 } },
    required: ["prompt"],
    additionalProperties: false,
  },
  result_schema: PRODUCTION_RESULT,
  max_items: 1,
});

export const IMAGE = jobType("images.generate", "生图", { origin: "PLATFORM", visibility: "INTERNAL", paid: true });

export const PICK = jobType("card_lab.art_pick", "凭证据挑卡面", {
  kind: "PRODUCTION",
  product_ids: ["card"],
  params_schema: {
    type: "object",
    properties: {
      title: { type: "string", title: "标题", minLength: 1 },
      evidence: { ...EVIDENCE_REF, title: "候选图证据" },
    },
    required: ["title", "evidence"],
    additionalProperties: false,
  },
  result_schema: PRODUCTION_RESULT,
  max_items: 1,
});

export const SELECT = jobType("card_lab.combo_select", "凭证据选组合图", {
  kind: "PRODUCTION",
  product_ids: ["combo"],
  params_schema: {
    type: "object",
    properties: { evidence: { type: "array", items: EVIDENCE_REF, minItems: 1, maxItems: 2, title: "候选图证据" } },
    required: ["evidence"],
    additionalProperties: false,
  },
  result_schema: PRODUCTION_RESULT,
  max_items: 1,
});

export const IMAGE_JOB_TYPES = page([PAINT, IMAGE, PICK, SELECT]) satisfies Schemas["JobTypePage"];

/** A finished card_lab.art_draw (root 80) with its two image children (81, 82). */
export const PAINT_JOB = job(80, { type: "card_lab.art_draw", child_count: 2, params: { prompt: "火焰龙" } });
export const IMAGE_CHILDREN = [81, 82].map((n, index) =>
  job(n, {
    type: "images.generate",
    source: "JOB",
    parent_job_id: jobId(80),
    root_job_id: jobId(80),
    call_key: index === 0 ? "a" : "b",
    params: { prompt: "火焰龙", size: "1024x1024" },
  }),
);

export const evidenceId = (n: number) => `01a22550-0000-7000-8000-${String(n).padStart(12, "0")}`;

export const evidence = (n: number, jobN: number, rootN = 80): Schemas["Evidence"] => ({
  id: evidenceId(n),
  job_id: jobId(jobN),
  root_job_id: jobId(rootN),
  media_type: "image/png",
  size_bytes: 2048,
  created_at: `2026-11-29T05:0${n % 10}:00.000Z`,
  expires_at: "2026-12-06T05:00:00.000Z",
  pinned: false,
});

/** The tree's evidence, newest first (M1's fixed order). */
export const TREE_EVIDENCE = page([evidence(2, 82), evidence(1, 81)]) satisfies Schemas["EvidencePage"];

const PROVIDERS = [
  {
    id: "OPENAI",
    title: "OpenAI",
    configured: false,
    models: [{ id: "gpt-image-1", title: "GPT Image 1" }],
  },
  {
    id: "FAKE",
    title: "假供应商（免费）",
    configured: true,
    models: [
      { id: "flare", title: "Flare" },
      { id: "ember", title: "Ember" },
    ],
  },
] satisfies Schemas["ImageSettings"]["providers"];

/** The setting at `revision`: unset, or a provider and model. */
export const imageSettings = (
  revision: number,
  provider: Schemas["ImageProvider"] | null = null,
  model: string | null = null,
): Schemas["ImageSettings"] => ({ provider, default_model: model, revision, providers: PROVIDERS });
