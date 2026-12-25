import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { decodePng, encodePng } from "@erp4/sdk/png";
import { evaluate } from "../../src/server/art/evaluate.ts";
import { pictureModelRef } from "../../src/server/art/picture/index.ts";
import { artSizeByKey, withTransparent } from "../../src/server/art/sizes.ts";
import { LabManifest, LabPlan, type Manifest, type Result } from "./contracts.ts";
import { renderReport } from "./report.ts";
import { CandidateRejected, hash, PROCESSOR_STRATEGIES, SOURCE_STRATEGIES } from "./strategies.ts";

export interface RunOptions {
  readonly repository: string;
  readonly python?: string;
  readonly perfectPixelRoot?: string;
}
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** 显式配置的本地实验，不调用 API、不触碰库存，已有 run 永不覆盖。 */
export async function runLab(
  planFile: string,
  options: RunOptions,
): Promise<{ directory: string; manifest: Manifest }> {
  const plan = LabPlan.parse(JSON.parse(await readFile(planFile, "utf8")));
  const preset = artSizeByKey(plan.size);
  const size = withTransparent(preset, plan.transparent ?? preset.composition === "SUBJECT");
  const colors = plan.colors ?? size.colors.max;
  if (colors < size.colors.min || colors > size.colors.max)
    throw Error(`${size.title} 颜色预算须在 ${size.colors.min}–${size.colors.max}`);
  const root = await realpath(options.repository);
  const scratch = join(root, "var", "scratch", "games", "pixel-bus", "artwork-lab");
  await mkdir(scratch, { recursive: true });
  const actual = await realpath(scratch);
  if (!actual.startsWith(root + sep)) throw Error("实验输出目录不可链接到仓库之外");
  const directory = join(actual, plan.run_id);
  await mkdir(directory); // EEXIST 明确失败，避免复用旧输出掩盖本次失败。
  await writeFile(join(directory, "plan.json"), JSON.stringify(plan, null, 2));
  const manifest: Manifest = {
    version: 1,
    run_id: plan.run_id,
    size: plan.size,
    colors,
    transparent: size.composition === "SUBJECT",
    samples: [],
  };
  const save = async () => {
    LabManifest.parse(manifest);
    await writeFile(join(directory, "manifest.json"), JSON.stringify(manifest, null, 2));
    await writeFile(join(directory, "index.html"), renderReport(manifest));
  };
  for (const input of plan.samples) {
    const sample: Manifest["samples"][number] = { id: input.id, title: input.title, source: input.source, results: [] };
    manifest.samples.push(sample);
    if (input.kind === "unavailable") {
      sample.error = input.error;
      await save();
      continue;
    }
    let bytes: Uint8Array;
    try {
      const source = SOURCE_STRATEGIES.find((s) => s.id === input.kind);
      if (!source) throw Error(`未登记来源 ${input.kind}`);
      bytes = await source.produce(input, { directory: dirname(resolve(planFile)), size, colors });
      const file = `${input.id}.original.png`;
      await writeFile(join(directory, file), bytes);
      sample.original = { file, sha256: hash(bytes) };
    } catch (error) {
      sample.error = errorText(error);
      await save();
      continue;
    }
    const image = decodePng(bytes);
    for (const name of plan.processors) {
      const processor = PROCESSOR_STRATEGIES.find((p) => p.id === name);
      if (!processor) throw Error(`未登记规整器 ${name}`);
      const version = processor.version(size);
      let result: Result;
      try {
        const processed = await processor.process(image, {
          size,
          colors,
          directory,
          name: `${input.id}.${name}`,
          python: options.python ?? "python3",
          ...(options.perfectPixelRoot ? { perfectPixelRoot: options.perfectPixelRoot } : {}),
        });
        const file = `${input.id}.${name}.png`;
        const png = encodePng(processed.image);
        await writeFile(join(directory, file), png);
        const actual_size: [number, number] = [processed.image.width, processed.image.height];
        if (actual_size[0] !== size.width || actual_size[1] !== size.height || !processed.grid) {
          result = {
            processor: name,
            version,
            status: "REJECTED",
            file,
            sha256: hash(png),
            actual_size,
            error: `实际 ${actual_size.join("×")}，目标 ${size.title}，未缩放冒充达标`,
          };
        } else {
          const evaluation = evaluate(processed.grid, size, processed.fidelity);
          await writeFile(join(directory, `${input.id}.${name}.evaluation.json`), JSON.stringify(evaluation, null, 2));
          const admitted = evaluation.problems.length === 0;
          result = {
            processor: name,
            version,
            status: admitted ? "READY" : "REJECTED",
            file,
            sha256: hash(png),
            actual_size,
            evaluation: {
              admitted,
              problems: [...evaluation.problems],
              picture_model: pictureModelRef(evaluation.picture.resolved.model),
              picture_hit: evaluation.picture.hit,
              picture_loss: evaluation.picture.loss,
              readings: { ...evaluation.picture.values, ...evaluation.structure },
            },
            ...(admitted ? {} : { error: evaluation.problems.join("；") }),
          };
        }
      } catch (error) {
        result = {
          processor: name,
          version,
          status: error instanceof CandidateRejected ? "REJECTED" : "FAILED",
          error: errorText(error),
        };
      }
      sample.results.push(result);
      await save();
    }
  }
  await save();
  return { directory, manifest };
}
