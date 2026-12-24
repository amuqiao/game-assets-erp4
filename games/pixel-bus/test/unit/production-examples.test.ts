import { runJob } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { audioBatch, audioConformBatch, audioGenerateBatch } from "../../src/server/audio/batch.ts";
import { SERIES_JOBS } from "../../src/server/skin/series.ts";
import { sheetCompose } from "../../src/server/skin/sheet-compose.ts";

// 演示用的原料引用由用例替身接收，不连素材库，也不买图或提交建模。
const made = (id: string) => ({ result: { items: [{ item_id: id }] } });

test("each composite production example reaches the declared stages", async () => {
  for (const entry of [...SERIES_JOBS, sheetCompose, audioBatch, audioGenerateBatch, audioConformBatch]) {
    if (entry.kind !== "COMPOSITE") continue;
    const examples = entry.examples ?? [];
    expect(examples.length, entry.type).toBeGreaterThan(0);
    for (const example of examples) {
      const stubs = Object.fromEntries(
        entry.child_types.map((type) => [
          type,
          () => {
            const child = pixelBusGame.jobs.find((j) => j.type === type);
            if (child?.kind === "PRODUCTION" && child.model_builder?.series)
              return { result: { items: child.model_builder.series.operations.map((item_id) => ({ item_id })) } };
            return made(type);
          },
        ]),
      );
      const result = await runJob(pixelBusGame, entry.type, example.params, { stubs });
      const calls = result.submitted.map((c) => `child:${c.type}`);
      if (example.diagram) {
        const nodes = new Set(example.diagram.edges.flatMap((e) => [e.source, e.target]));
        expect(new Set(calls)).toEqual(nodes);
        for (const edge of example.diagram.edges)
          expect(calls.indexOf(edge.source)).toBeLessThan(calls.indexOf(edge.target));
      } else {
        const p = result.params as { rounds: number; entries: unknown[] };
        expect(calls).toHaveLength(p.rounds * p.entries.length);
        expect(new Set(calls)).toEqual(new Set(entry.child_types.map((type) => `child:${type}`)));
      }
    }
  }
});
