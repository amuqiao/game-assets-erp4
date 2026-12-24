import { type GameDeclaration, ReportDocumentSchema } from "@erp4/sdk";
import { type ChildCall, runProduction } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { TEXTS_GENERATE } from "../../src/server/art/jobs.ts";
import { creativeCardBatch, creativeCardMake } from "../../src/server/card/concept-job.ts";
import {
  creativeCard,
  creativeCardAttributes,
  decodeCreativeCard,
  validateCreativeCardContent,
} from "../../src/server/products/creative-card.ts";
import { textsResult } from "./support/plans.ts";

const game: GameDeclaration = {
  id: "pixel-bus",
  title: "创意卡测试",
  products: [creativeCard],
  jobs: [creativeCardMake, creativeCardBatch],
};

const concept = {
  title: "三明治的午餐",
  subject: "sandwich",
  summary_zh: "一块三明治坐在餐桌前，拿着刀叉准备吃午餐。",
  concept: "An anthropomorphic sandwich is enjoying lunch at a table.",
  action: "holding a knife and fork",
  props: "a knife and fork",
  environment: "a dining table",
  emotion: "happy",
};

const params = { seed: 0, brief: { strategy: "free", subject: concept.subject } };

async function make() {
  return runProduction(game, creativeCardMake.type, params, {
    seed: 914,
    stubs: { [TEXTS_GENERATE]: () => ({ result: textsResult(concept) }) },
  });
}

describe("creative card production", () => {
  test("one text purchase produces a reusable card with its complete input and readable report", async () => {
    const run = await make();
    expect(run.submitted.map((call) => call.type)).toEqual([TEXTS_GENERATE]);
    expect(run.output.items).toHaveLength(1);
    const item = run.output.items[0];
    if (!item?.report) throw Error("Creative card and its report are required");
    expect(item.attributes).toEqual({});
    expect(item.content.media_type).toBe("application/json");
    const record = decodeCreativeCard(item.content.bytes);
    expect(record.concept).toEqual(concept);
    expect(record.ingredients).toMatchObject({ seed: 0, strategy: "free", subject: "sandwich" });
    expect(record.ingredients.vocab_version).toMatch(/^[0-9a-f]{16}$/);
    expect(creativeCardAttributes(item.content.bytes)).toEqual({
      title: concept.title,
      subject: concept.subject,
      summary_zh: concept.summary_zh,
      strategy: "free",
      vocab_version: record.ingredients.vocab_version,
      seed: 0,
      model: record.model,
    });
    expect(validateCreativeCardContent(item.content.bytes)).toEqual([]);
    const report = ReportDocumentSchema.parse(JSON.parse(new TextDecoder().decode(item.report.bytes)));
    expect(JSON.stringify(report)).toContain(concept.summary_zh);
    expect(creativeCard.importable).toBe(false);
  });

  test("a failed text purchase fails the job without producing an item", async () => {
    await expect(
      runProduction(game, creativeCardMake.type, params, {
        stubs: { [TEXTS_GENERATE]: () => ({ failed: "PROVIDER_ERROR" }) },
      }),
    ).rejects.toMatchObject({ code: "PIXEL_BUS_WRITE_FAILED" });
  });

  test("invalid model output and invalid parameters cannot become creative cards", async () => {
    await expect(
      runProduction(game, creativeCardMake.type, params, {
        stubs: { [TEXTS_GENERATE]: () => ({ result: textsResult({ subject: "carrot" }) }) },
      }),
    ).rejects.toMatchObject({ code: "PIXEL_BUS_WRITE_INVALID" });
    const submitted: ChildCall[] = [];
    await expect(
      runProduction(
        game,
        creativeCardMake.type,
        { seed: 0, brief: { subject: "" } },
        {
          observe: { submitted: (call) => submitted.push(call) },
        },
      ),
    ).rejects.toThrow();
    expect(submitted).toEqual([]);
  });

  test("stored content refuses malformed JSON and contract drift", async () => {
    const run = await make();
    const item = run.output.items[0];
    if (!item) throw Error("Creative card is required");
    const record = decodeCreativeCard(item.content.bytes);
    const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    expect(validateCreativeCardContent(new TextEncoder().encode("not json"))).not.toEqual([]);
    expect(validateCreativeCardContent(encode({ ...record, extra: true }))).not.toEqual([]);
    expect(
      validateCreativeCardContent(encode({ ...record, concept: { ...record.concept, subject: "carrot" } })),
    ).not.toEqual([]);
  });
});

describe("creative card batch", () => {
  test("each frozen entry can run alone; extending a batch preserves existing seeds and brief", () => {
    const brief = { strategy: "free", subject: "sandwich" };
    if (creativeCardBatch.kind !== "BATCH") throw Error("Expected creative card batch");
    const batch = creativeCardBatch;
    const plan = (n: number) => batch.plan(creativeCardBatch.params.parse({ seed: 28, n, brief }));
    const small = plan(2);
    const large = plan(5);
    expect(large.slice(0, small.length)).toEqual(small);
    expect(new Set(large.map((entry) => entry.seed)).size).toBe(large.length);
    for (const entry of large) {
      expect(entry.brief).toEqual(brief);
      expect(creativeCardMake.params.safeParse(entry).success).toBe(true);
    }
    expect(creativeCardBatch.kind === "BATCH" && creativeCardBatch.select).toBe("ALL");
  });
});
