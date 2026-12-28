import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";

test("the public title production accepts a name and supplies the home cover settings", () => {
  const job = pixelBusGame.jobs.find((j) => j.type === "pixel_bus.home_title");
  expect(job).toMatchObject({ product: "ui_image", kind: "PRODUCTION", execution: "LEAF", max_items: 1 });
  if (!job) throw Error("Missing title job");
  expect(job.visibility).not.toBe("INTERNAL");
  expect(job.params.parse({ text: "出发啦" })).toEqual({
    text: "出发啦",
    production_usage: "production",
    style: "marshmallow",
    palette: "original",
    width: 768,
    height: 320,
  });
  for (const bad of [
    { text: "一" },
    { text: "出发\n" },
    { text: "/tmp" },
    { palette: "red" },
    { style: "script" },
    { width: 2049 },
    { height: 63 },
    { file: "foo" },
  ]) {
    expect(job.params.safeParse({ text: "出发啦", ...bad }).success).toBe(false);
  }
});

test("the deployed title builder matches its sealed scripts and default canvas", () => {
  const root = new URL("../../builders/title-v1/", import.meta.url);
  const spec = JSON.parse(readFileSync(new URL("builder.json", root), "utf8"));
  const names = ["builder.json", ...spec.files].sort();
  expect(readdirSync(root).sort()).toEqual(names);
  const digest = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const entries = names.map((name) => {
    const bytes = readFileSync(new URL(name, root));
    return [name, bytes.length, digest(bytes)];
  });
  const job = pixelBusGame.jobs.find((j) => j.type === "pixel_bus.home_title");
  if (job?.kind !== "PRODUCTION") throw Error("missing title job");
  expect(job.model_builder).toMatchObject({
    id: spec.builder_id,
    version: spec.version,
    source_sha256: digest(JSON.stringify(entries)),
    bake: { operation: "TITLE" },
  });
  const [width, height] = spec.outputs.TITLE.size;
  for (const palette of spec.params.palette)
    for (const style of spec.params.style) {
      const params = job.params.parse({ text: "一起去旅行吧", palette, style });
      expect(job.model_builder?.bake?.delivery?.(params, [1, 2, 500, 100])).toEqual({
        text: "一起去旅行吧",
        style,
        size: [width, height],
        bounds: [1, 2, 500, 100],
        font: spec.font_sha256,
      });
      expect(job.model_builder?.params(params)).toEqual({ text: "一起去旅行吧", palette, style, width, height });
    }
});
