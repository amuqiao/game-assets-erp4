// 只读 ERP4 的整图任务与已购原图，生成可重复离线回放的计划。不提交 Job、不切换供应商。
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { z } from "@erp4/sdk";
import { decodePng } from "@erp4/sdk/png";
import { artChildren, getJob, imageEvidence } from "../../scripts/api.ts";
import { billedUsd } from "../../scripts/art-results.ts";
import { type Input, LabOptions, LabPlan } from "./contracts.ts";

const jobs = z
  .array(z.looseObject({ job_id: z.uuid().transform((id) => id.toLowerCase()) }))
  .min(1)
  .max(500);
const artwork = z.looseObject({
  type: z.literal("pixel_bus.art_pixel_openai"),
  state: z.enum(["SUCCEEDED", "FAILED", "CANCELED"]),
  params: z.looseObject({ size: LabPlan.shape.size, creative_card: z.uuid().optional() }),
  basis: z.looseObject({
    fingerprint: z.string().min(1),
    image_provider: z.strictObject({ provider: z.string(), model: z.string() }),
  }),
});
const result = z.looseObject({ model: z.string(), evidence_id: z.uuid() });
const api = { getJob, artChildren, imageEvidence };

export async function collect(
  repository: string,
  config: z.input<typeof LabOptions>,
  entries: unknown,
  read: typeof api = api,
) {
  const ids = jobs.parse(entries).map((row) => row.job_id);
  if (new Set(ids).size !== ids.length) throw Error("同一生产 Job 只能计一次");
  const options = LabOptions.parse(config);
  const root = await realpath(repository);
  const parent = join(root, "var/scratch/games/pixel-bus/artwork-sources");
  await mkdir(parent, { recursive: true });
  if (!(await realpath(parent)).startsWith(root + sep)) throw Error("实验输入目录不可链接到仓库之外");
  const directory = join(parent, options.run_id);
  await mkdir(directory);
  const samples: Input[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const job = await read.getJob(id);
    const { params, basis } = artwork.parse(job);
    if (job.id !== id || params.size !== options.size) throw Error(`任务身份或目标画幅不符：${id}`);
    const { provider, model } = basis.image_provider;
    const children = await read.artChildren(id);
    const design = children.find((c) => c.type === "texts.generate" && c.state === "SUCCEEDED");
    const title = z
      .looseObject({ output: z.looseObject({ title: z.string().trim().min(1).max(40) }) })
      .safeParse(design?.result);
    const sample = {
      id,
      title: title.success ? title.data.output.title : `原画 ${id.slice(-8)}`,
      source: {
        usage: "candidate" as const,
        role: "whole" as const,
        strategy: `${provider}/${model}`,
        version: basis.fingerprint,
        description: `ERP4 整图任务 ${id}（${job.state}），历史整图任务费用，回放不产生新费用`,
        cost_usd: billedUsd(job),
        ...(params.creative_card ? { creative_card: params.creative_card } : {}),
      },
    };
    const images = children.filter((c) => c.type === "images.generate");
    const image = images[0];
    if (!image || images.length !== 1 || image.state !== "SUCCEEDED") {
      samples.push({
        ...sample,
        kind: "unavailable",
        error: `没有唯一成功的生图子任务：${images.length} 项，${image?.failure?.code ?? job.failure?.code ?? job.state}`,
      });
      continue;
    }
    const evidence = result.parse(image.result);
    if (image.parent_job_id !== id || evidence.model !== model) throw Error(`原图与冻结依据不符：${id}`);
    if (seen.has(evidence.evidence_id)) throw Error(`重复引用同一购买证据：${evidence.evidence_id}`);
    seen.add(evidence.evidence_id);
    const prompt = z.looseObject({ prompt: z.string().min(1) }).parse(image.params).prompt;
    const source = {
      ...sample.source,
      prompt,
      description: `${sample.source.description}。生图任务 ${image.id}，原图证据 ${evidence.evidence_id}`,
    };
    let bytes: Uint8Array;
    try {
      bytes = await read.imageEvidence(evidence.evidence_id);
      decodePng(bytes);
    } catch (error) {
      samples.push({
        ...sample,
        source,
        kind: "unavailable",
        error: `原图读取失败：${error instanceof Error ? error.message : String(error)}`,
      });
      continue;
    }
    const file = `${id}.png`;
    await writeFile(join(directory, file), bytes, { flag: "wx" });
    samples.push({ ...sample, source, kind: "file", file });
  }
  const plan = LabPlan.parse({ version: 1, ...options, samples });
  const file = join(directory, "plan.json");
  await writeFile(file, JSON.stringify(plan, null, 2), { flag: "wx" });
  return { file, plan };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      jobs: { type: "string", multiple: true },
      run: { type: "string" },
      size: { type: "string" },
      processors: { type: "string" },
      colors: { type: "string" },
      help: { type: "boolean" },
    },
  });
  const help =
    "用法：--jobs <任务清单.json> [--jobs <另一批.json>] --run <实验名> --size s38x52 [--processors erp4,perfect_pixel] [--colors 16]";
  if (values.help) console.log(help);
  else {
    if (!values.jobs?.length || !values.run || !values.size) throw Error(help);
    const entries = (
      await Promise.all(values.jobs.map(async (file) => jobs.parse(JSON.parse(await readFile(file, "utf8")))))
    ).flat();
    const { file, plan } = await collect(
      fileURLToPath(new URL("../../../../", import.meta.url)),
      {
        run_id: values.run,
        size: LabPlan.shape.size.parse(values.size),
        processors: LabPlan.shape.processors.parse((values.processors ?? "erp4").split(",")),
        ...(values.colors ? { colors: Number(values.colors) } : {}),
      },
      entries,
    );
    const failed = plan.samples.filter((s) => s.kind === "unavailable").length;
    console.log(`${plan.samples.length} 次历史尝试，${failed} 次无可用原图。离线计划 ${file}`);
    if (failed) process.exitCode = 1;
  }
}
