import { z } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { ModelSkinParams, ModelUiParams } from "../../src/server/model-render.ts";
import { SkinImageGenerateParams, UiImageGenerateParams } from "../../src/server/skin/index.ts";
import { SkinPartsGenerateParams } from "../../src/server/skin/parts.ts";
import {
  AssetSheetGenerateParams,
  AssetSheetSliceParams,
  AssetSheetSliceUiParams,
} from "../../src/server/skin/sheet.ts";
import { ReferenceGenerateParams, StyleFinalizeParams } from "../../src/server/style/index.ts";
import { TitleParams } from "../../src/server/title-job.ts";

describe("media production parameter contract", () => {
  test("render selection declares its model field and still rejects an empty or malformed render", () => {
    const render = "10000000-0000-4000-8000-000000000001";
    for (const params of [ModelSkinParams, ModelUiParams]) {
      const schema = z.toJSONSchema(params, { io: "input" });
      expect(schema.properties?.render_id).toMatchObject({
        "x-parameter-role": "MODEL_RENDER",
        "x-model-field": "model",
      });
      expect(schema.properties?.model).toMatchObject({ "x-ref": { kind: "ITEM", product: "model_asset" } });
      const target_slot = params === ModelSkinParams ? "art.border" : "home.title";
      expect(params.safeParse({ model: "model-1", render_id: render, target_slot }).success).toBe(true);
      expect(params.safeParse({ model: "model-1", render_id: "", target_slot }).success).toBe(false);
      expect(params.safeParse({ model: "model-1", render_id: "not-a-render", target_slot }).success).toBe(false);
    }
  });

  test("required media inputs and paid image quality remain outside optional tuning", () => {
    for (const params of [
      SkinImageGenerateParams,
      UiImageGenerateParams,
      SkinPartsGenerateParams,
      AssetSheetGenerateParams,
      AssetSheetSliceParams,
      AssetSheetSliceUiParams,
      ReferenceGenerateParams,
      StyleFinalizeParams,
      TitleParams,
    ]) {
      const schema = z.toJSONSchema(params, { io: "input" });
      for (const name of [...(schema.required ?? []), ...(schema.properties?.quality ? ["quality"] : [])]) {
        const field = schema.properties?.[name];
        if (!field || typeof field === "boolean") throw new Error(`Missing field: ${name}`);
        expect(field["x-parameter-role"]).not.toBe("TUNING");
      }
    }
  });

  test("optional fitting and quality knobs carry their title and defaults into the form", () => {
    const skin = z.toJSONSchema(SkinImageGenerateParams, { io: "input" });
    expect(skin.properties?.key).toMatchObject({ "x-parameter-role": "TUNING", title: expect.any(String) });
    expect(skin.properties?.anchors).toMatchObject({ "x-parameter-role": "TUNING", title: expect.any(String) });
    expect(skin.properties?.grid).toMatchObject({ "x-parameter-role": "TUNING", title: expect.any(String) });
    const ui = z.toJSONSchema(UiImageGenerateParams, { io: "input" });
    expect(ui.properties?.residual_max).toMatchObject({
      "x-parameter-role": "TUNING",
      type: "number",
      default: expect.any(Number),
    });
    const title = z.toJSONSchema(TitleParams, { io: "input" });
    expect(title.properties?.width).toMatchObject({ "x-parameter-role": "TUNING", default: expect.any(Number) });
    expect(title.properties?.height).toMatchObject({ "x-parameter-role": "TUNING", default: expect.any(Number) });
  });
});
