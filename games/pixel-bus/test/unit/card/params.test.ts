import { z } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { artPixelOpenai } from "../../../src/server/art/chains/pixel-openai/pixel-art.ts";
import { artSplitOpenai } from "../../../src/server/art/chains/pixel-openai/split.ts";
import { CARDS, cardShape, designRecord } from "../../../src/server/card/index.ts";
import { PIXEL_DESIGN } from "../support/plans.ts";

describe("picture content contract", () => {
  test("unspecified content stays random, optional subjects can be omitted, and the main subject cannot be null", () => {
    const schema = z.strictObject(cardShape());
    expect(schema.parse({})).toEqual({});
    expect(schema.parse({ card: { prop: null } })).toEqual({ card: { prop: null } });
    expect(schema.safeParse({ card: { subject: null } }).success).toBe(false);
    expect(schema.safeParse({ card: { subject: "fox", prop: "a letter" } }).success).toBe(true);
    expect(artPixelOpenai.params.parse({})).not.toHaveProperty("design");
  });

  test("the exported schema identifies subject choices and the main subject without relying on parameter names", () => {
    const schema = z.toJSONSchema(artPixelOpenai.params, { io: "input" });
    const card = schema.properties?.card;
    expect(card).toMatchObject({ "x-parameter-role": "ART_SUBJECTS" });
    const subject = CARDS.slots.find((slot) => slot.names_item)?.key;
    if (!subject || typeof card !== "object") throw new Error("Missing picture subject declaration");
    expect(card.properties?.[subject]).toMatchObject({ "x-parameter-role": "REQUIRED_SUBJECT" });
    expect(schema.properties?.evidence).toMatchObject({ "x-parameter-role": "REPLAY_EVIDENCE" });
  });

  test("hand-written descriptions expose the declared fields and reject incomplete or unknown fields", () => {
    const DesignRecord = designRecord(CARDS.images.whole.design);
    expect(DesignRecord.parse(PIXEL_DESIGN)).toEqual(PIXEL_DESIGN);
    expect(DesignRecord.safeParse({ ...PIXEL_DESIGN, title: "" }).success).toBe(false);
    expect(DesignRecord.safeParse({ title: "a title" }).success).toBe(false);
    expect(DesignRecord.safeParse({ ...PIXEL_DESIGN, unknown: "a field" }).success).toBe(false);
    const schema = z.toJSONSchema(artPixelOpenai.params, { io: "input" });
    expect(schema.properties?.design).toMatchObject({
      "x-parameter-role": "ART_DESIGN",
      properties: { title: { title: "名称" }, subject: { title: "主体与构图" }, background: { title: "背景与层次" } },
    });
  });

  test("split source controls expose their roles and cannot mix two background sources", () => {
    const schema = z.toJSONSchema(artSplitOpenai.params, { io: "input" });
    expect(schema.properties).toMatchObject({
      backdrop_theme: { "x-parameter-role": "SCENE_THEME" },
      backdrop_evidence: { "x-parameter-role": "SCENE_EVIDENCE", minLength: 1, "x-ref": { kind: "IMAGE_EVIDENCE" } },
      sprite_evidence: { "x-parameter-role": "REPLAY_EVIDENCE" },
    });
    expect(artSplitOpenai.params.safeParse({ backdrop_evidence: "" }).success).toBe(false);
    expect(artSplitOpenai.params.safeParse({ backdrop_theme: "garden", backdrop_evidence: "old" }).success).toBe(false);
  });
});
