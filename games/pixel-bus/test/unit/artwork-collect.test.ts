import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { encodePng } from "@erp4/sdk/png";
import { expect, test } from "vitest";
import { collect } from "../../labs/artwork/collect.ts";
import { runLab } from "../../labs/artwork/run.ts";

const first = crypto.randomUUID(),
  other = crypto.randomUUID(),
  card = crypto.randomUUID(),
  receipt = crypto.randomUUID();
const rows = [{ job_id: first }, { job_id: other }];
const config = { run_id: "paired", size: "s38x52" as const, processors: ["native" as const] };
const png = encodePng({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) });
const temp = () => mkdtemp(join(tmpdir(), "artwork-source-"));
function reader() {
  const common = { state: "SUCCEEDED", result: null, failure: null, cost: null };
  return {
    async getJob(id: string) {
      return {
        ...common,
        id,
        type: "pixel_bus.art_pixel_openai",
        params: { size: "s38x52", creative_card: card },
        basis: { fingerprint: "recipe", image_provider: { provider: "OPENAI", model: "mock" } },
        cost: id === first ? { status: "CONFIRMED" as const, micros: { USD: 123 } } : null,
      };
    },
    async artChildren(id: string) {
      return id === other
        ? []
        : [
            {
              ...common,
              id: crypto.randomUUID(),
              type: "images.generate",
              parent_job_id: id,
              params: { prompt: "one red shape" },
              result: { model: "mock", evidence_id: receipt },
            },
          ];
    },
    async imageEvidence(id: string) {
      expect(id).toBe(receipt);
      return new Uint8Array(png);
    },
  };
}
test("collect stores the purchased original once, with frozen metadata, and does not drop missing attempts", async () => {
  const repository = await temp();
  const { file, plan } = await collect(repository, config, rows, reader());
  expect(plan.samples[0]).toMatchObject({
    kind: "file",
    source: { prompt: "one red shape", version: "recipe", creative_card: card, cost_usd: 0.000123 },
  });
  expect(await readFile(join(dirname(file), first + ".png"))).toEqual(Buffer.from(png));
  expect(plan.samples[1]).toMatchObject({ kind: "unavailable", source: { cost_usd: null } });
  const { manifest } = await runLab(file, { repository });
  expect(manifest.samples[1]?.error).toContain("生图子任务");
  await expect(collect(repository, config, rows, reader())).rejects.toMatchObject({ code: "EEXIST" });
});
test("ids, provenance and canvas cannot silently change between runs", async () => {
  const repo = await temp();
  await expect(collect(repo, config, [...rows, ...rows], reader())).rejects.toThrow("只能计一次");
  await expect(collect(repo, { ...config, run_id: "other", size: "s17x18" }, rows, reader())).rejects.toThrow("画幅");
  const api = reader();
  await expect(
    collect(repo, config, rows, { ...api, artChildren: async () => api.artChildren(first) }),
  ).rejects.toThrow("冻结依据");
});
test("unreadable evidence is an explicit failure without a replacement purchase", async () => {
  const { plan } = await collect(await temp(), config, rows.slice(0, 1), {
    ...reader(),
    imageEvidence: async () => {
      throw Error("expired");
    },
  });
  expect(plan.samples[0]).toMatchObject({ kind: "unavailable", error: expect.stringContaining("expired") });
});
