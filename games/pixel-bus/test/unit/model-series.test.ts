import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { BakeRequest, bakePlan } from "../../src/server/bake-plan.ts";

const read = (relative: string) => readFileSync(new URL("../../" + relative, import.meta.url));
const json = (path: string) => JSON.parse(read(path).toString());
const digest = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
for (const craft of ["fleet", "passengers"] as const) {
  test(craft + " release matches the production sources and every declared output", () => {
    const root = "builders/" + craft + "-v1/";
    const spec = json(root + "builder.json");
    const entries = ["builder.json", ...spec.files].sort().map((name: string) => {
      let path = root + name;
      if (craft === "passengers" && name !== "builder.json" && name !== "entry.py")
        path =
          name === "clay.py"
            ? "studios/passengers/clay.py"
            : name === "profile.json"
              ? "studios/passengers/skins/kitten.json"
              : "builders/passenger-gloss/" + name;
      const bytes = read(path);
      return [name, bytes.length, digest(bytes)];
    });
    const job = pixelBusGame.jobs.find((j) => j.type === "pixel_bus." + craft + "_bake");
    if (job?.kind !== "PRODUCTION") throw Error("Missing series");
    expect(job.model_builder).toMatchObject({
      id: spec.builder_id,
      version: spec.version,
      source_sha256: digest(JSON.stringify(entries)),
    });
    for (const style of spec.params.style) {
      expect(job.params.safeParse({ name: "成套", style }).success).toBe(true);
      const { outputs } = bakePlan({ craft, style });
      expect(outputs.map((o) => o.role.toUpperCase())).toEqual(job.model_builder?.series?.operations);
      expect(Object.fromEntries(outputs.map((o) => [o.role.toUpperCase(), [o.width, o.height]]))).toEqual(
        Object.fromEntries(Object.keys(spec.outputs).map((k) => [k, spec.outputs[k].size])),
      );
    }
  });
}
test("frame plan differentiates reserves and signed originals from delivery positions", () => {
  const spec = json("builders/frame-v2/frame.json");
  for (const style of Object.keys(spec.themes)) {
    const plan = bakePlan({ craft: "frame", style });
    const theme = spec.themes[style];
    expect(plan).toMatchObject({
      name: theme.name,
      reference: !!theme.reference,
      outputs: [{ width: spec.width * spec.density, height: spec.height * spec.density }],
    });
  }
  expect(bakePlan({ craft: "frame", style: "winter" }).position).toBeNull();
  expect(BakeRequest.safeParse({ craft: "fleet", style: "winter" }).success).toBe(false);
});
