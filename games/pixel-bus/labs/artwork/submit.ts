// 仅转交明确选中的一个结果。正式入库仍由导入 Job 重新校验，人工选片使用素材库或 reviewItem。
import { readFile, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { producedItems, submitJob, waitJob } from "../../scripts/api.ts";
import { artImport } from "../../src/server/art/chains/import/index.ts";
import { LabManifest } from "./contracts.ts";
import { hash } from "./strategies.ts";

export async function prepareImport(file: string, sampleId: string, processor: string) {
  const manifest = LabManifest.parse(JSON.parse(await readFile(file, "utf8")));
  const samples = manifest.samples.filter((s) => s.id === sampleId);
  const sample = samples[0];
  if (!sample || samples.length !== 1 || !sample.original || sample.source.role !== "whole")
    throw Error("须指定本轮唯一、具有原件的完整画作");
  if (sample.source.usage === "reference") throw Error("参考图只供对照，不得转为生产候选");
  const result = sample.results.find((r) => r.processor === processor);
  if (result?.status !== "READY" || !result.file || !result.sha256 || !result.version)
    throw Error("只允许转入有版本记录的 READY 结果");
  const directory = await realpath(dirname(file));
  async function verify(name: string, sha: string) {
    const path = await realpath(join(directory, name));
    if (dirname(path) !== directory) throw Error("文件越出本轮实验目录");
    const bytes = await readFile(path);
    if (hash(bytes) !== sha) throw Error(`文件摘要不符：${name}`);
    return bytes;
  }
  await verify(sample.original.file, sample.original.sha256);
  const bytes = await verify(result.file, result.sha256);
  const s = sample.source;
  const source = [
    `实验 ${manifest.run_id} / ${sample.id}`,
    `原画 ${s.strategy} @ ${s.version}，SHA-256 ${sample.original.sha256}`,
    `规整 ${processor} @ ${result.version}，SHA-256 ${result.sha256}`,
    `费用（美元）${s.cost_usd ?? "未知"}，授权说明：${s.license ?? "未提供，采用前请核实"}`,
    s.description,
    ...(s.prompt ? [`提示词：${s.prompt}`] : []),
  ].join("\n");
  const params = artImport.params.parse({
    kind: "native",
    size: manifest.size,
    composition: manifest.transparent ? "SUBJECT" : "SCENE",
    title: sample.title,
    source,
    image: bytes.toString("base64"),
    seed: 0,
    ...(s.creative_card ? { creative_card: s.creative_card } : {}),
  });
  return { params, key: `lab:${hash(Buffer.from(JSON.stringify(params)))}` };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      manifest: { type: "string" },
      sample: { type: "string" },
      processor: { type: "string" },
      submit: { type: "boolean" },
    },
  });
  if (!values.manifest || !values.sample || !values.processor)
    throw Error("用法：--manifest <manifest.json> --sample <id> --processor <规整器> [--submit]");
  const { params, key } = await prepareImport(values.manifest, values.sample, values.processor);
  console.log(params.title, params.source);
  if (values.submit) {
    const job = await submitJob("art_import", params, key);
    console.log("导入 Job", job.id);
    const done = await waitJob(job.id, 120000);
    const item = producedItems(done).item;
    if (done.state !== "SUCCEEDED" || !item) throw Error(`导入未成功：${done.state} ${JSON.stringify(done.failure)}`);
    console.log("画作件", item, "请在素材库查看当前审核状态");
  } else console.log("已核对清单与文件。未提交，显式指定 --submit 才会创建导入 Job。");
}
