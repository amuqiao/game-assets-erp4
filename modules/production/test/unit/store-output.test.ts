// The report of a produced item is checked against ReportDocument before anything is registered or written (ADR-0023 §2).
import { AppError } from "@erp4/platform";
import { defineProduct, type ProductionOutput, REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import type { ProductionDeps } from "../../application/ports.ts";
import { storeOutput } from "../../application/store-output.ts";

const product = defineProduct({
  id: "card",
  title: "卡",
  attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN" }],
  title_attribute: "name",
  media: { content: ["application/json"], report: [REPORT_MEDIA_TYPE] },
  sources: [],
});

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const output = (report: unknown): ProductionOutput => ({
  items: [
    {
      attributes: { name: "a" },
      content: { bytes: bytes({}), media_type: "application/json" },
      report: { bytes: bytes(report), media_type: REPORT_MEDIA_TYPE },
    },
  ],
});

describe("storeOutput report check", () => {
  test("an invalid report fails the output with the field path, before any write", async () => {
    const deps = {} as ProductionDeps; // touched only after the check passes
    const bad = output({ blocks: [{ kind: "LIST", entries: [1] }] });
    const error = await storeOutput(deps, product, 10, bad).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: "PRODUCTION_OUTPUT_INVALID" });
    expect((error as AppError).detail).toContain("第 1 件报告：blocks.0.entries.0");
  });
});
