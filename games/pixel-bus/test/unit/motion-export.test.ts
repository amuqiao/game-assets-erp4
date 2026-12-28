import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { proceduralMotion } from "../../src/server/motion/product.ts";
import { motionConfig } from "../../src/shared/motion/config.ts";
import { type MotionTemplate, motionTemplates } from "../../src/shared/motion/manifest.ts";

test.each(Object.keys(motionTemplates) as MotionTemplate[])(
  "asset-pack validates %s against the exact reviewed template",
  (name) => {
    const v1 = motionConfig(name);
    const v2 = motionConfig(name, "#ff9933", { stroke: 95, speed: 110, amplitude: 120 });
    const file = new URL(`../../src/shared/motion/${motionTemplates[name].file}`, import.meta.url);
    expect(createHash("sha256").update(readFileSync(file)).digest("hex")).toBe(v1.source_sha256);
    for (const config of [v1, v2]) {
      const { template, version, use, source_sha256 } = config;
      const spec = { template, version, use, source_sha256 };
      const check = proceduralMotion.delivery_check?.({
        slot_id: "slot",
        name: "departure",
        target: use,
        variant: 1,
        part: null,
        spec,
      });
      if (!check) throw Error("Missing delivery validator");
      const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));
      expect(check(bytes(config), { production_usage: "production" })).toEqual([]);
      for (const bad of [
        version === 1 ? v2 : v1,
        { ...config, source_sha256: "1".repeat(64) },
        { ...config, script: "invalid" },
      ]) {
        expect(check(bytes(bad), { production_usage: "production" })).not.toEqual([]);
      }
    }
  },
);
