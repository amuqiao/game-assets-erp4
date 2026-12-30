import { createHash } from "node:crypto";
import { basename, extname } from "node:path";
import type { components } from "@erp4/api-types";
import { apiUrl, type Call, type Command, Failure, flag, list, text, UsageError } from "./cli-types.ts";
import { CliFailure } from "./errors.ts";
import { call, httpFailure, request } from "./http.ts";
import { parseTimeout, waitTerminal } from "./job-wait.ts";

type View = components["schemas"]["AudioWorkspaceView"];
type Workspace = View["workspace"];
type Session = { base: string; url: string; view: View; etag: string };
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const json = { type: "boolean" } as const;
const string = { type: "string" } as const;
const many = { type: "string", multiple: true } as const;
const edit = { json, name: string, style: string, brief: string };
function print(c: Call, value: unknown) {
  c.io.out(JSON.stringify(value, null, flag(c, "json") ? 0 : 2));
  return 0;
}
function required(c: Call, key: string) {
  const v = text(c, key)?.trim();
  if (!v) throw new UsageError(`缺少 --${key}`);
  return v;
}
async function read(c: Call, count: number): Promise<Session> {
  const game = c.positionals[0];
  if (!game || c.positionals.length !== count) throw new UsageError("位置参数有误，请查看 --help");
  const base = `${apiUrl(c.io.env)}/api/games/${encodeURIComponent(game)}`;
  const url = `${base}/audio-workspace`;
  const res = await call("GET", url);
  if (!res.ok) throw httpFailure(res, "GET");
  if (!res.etag) throw new Failure("缺少工作台 ETag");
  return { base, url, view: res.body as View, etag: res.etag };
}
async function save(s: Session) {
  const { activation, workspace } = s.view;
  return (await request("PUT", s.url, { headers: { "If-Match": s.etag }, body: { activation, workspace } })) as View;
}
async function contract(s: Session) {
  const page = (await request("GET", `${s.base}/exporters`)) as { items: components["schemas"]["Exporter"][] };
  const result = page.items.flatMap((e) => e.contracts ?? []).find((d) => d.id === s.view.design.contract_id);
  if (!result) throw new Failure("未找到声明的交付合同");
  return result;
}
function cell(c: Call, s: Session, key: string) {
  const cue = s.view.design.cues.find((v) => v.key === key);
  if (!cue) throw new UsageError(`未登记声音用途 ${key}`);
  const id = c.positionals[1] as string;
  const { directions } = s.view.workspace;
  let direction = directions.find((d) => d.id === id);
  if (!direction) {
    direction = { id, name: text(c, "name") ?? id, style: required(c, "style"), cells: [] };
    directions.push(direction);
  } else if (
    (text(c, "style") && text(c, "style") !== direction.style) ||
    (text(c, "name") && text(c, "name") !== direction.name)
  ) {
    throw new UsageError("方向已存在，请使用新 ID 或在矩阵编辑设计");
  }
  let target = direction.cells.find((v) => v.key === key);
  if (!target) {
    target = { key, brief: text(c, "brief") ?? cue.purpose, items: [] };
    direction.cells.push(target);
  } else if (text(c, "brief") && text(c, "brief") !== target.brief)
    throw new UsageError("该用途已有设计说明，请在矩阵修改");
  return { direction, target, cue };
}
function attach(target: Workspace["directions"][number]["cells"][number], ids: string[]) {
  for (const id of ids) if (!target.items.includes(id)) target.items.push(id);
}
function jobInput(s: Session, kind: string, params: unknown) {
  return { type: `${s.view.design.game_id.replaceAll("-", "_")}.${kind}`, params };
}
async function runJob(
  c: Call,
  s: Session,
  kind: string,
  params: unknown,
  requestId = text(c, "request-id") ?? crypto.randomUUID(),
) {
  const timeout = parseTimeout(text(c, "timeout"));
  const { id } = (await request("POST", `${s.base}/jobs`, {
    headers: { "Idempotency-Key": requestId },
    body: jobInput(s, kind, params),
  })) as { id: string };
  const job = await waitTerminal(c.io, `${s.base}/jobs/${id}`, timeout);
  if (job.state !== "SUCCEEDED") throw new Failure(`生产失败 ${id} ${JSON.stringify(job.failure)}`);
  return job;
}
async function persistProduction(c: Call, s: Session, report: Record<string, unknown>) {
  try {
    const saved = await save(s);
    return print(c, { ...report, eligible_ids: saved.eligible_ids });
  } catch (error) {
    throw new Failure(`已生产但未保存到矩阵，可用 audio collect 关联。${JSON.stringify(report)} ${String(error)}`);
  }
}
const matrix: Command = {
  name: "audio matrix",
  usage: "audio matrix <游戏> [--json]",
  summary: "读取用途、方向、候选、收藏、组合与试听记录",
  options: { json },
  async run(c) {
    const s = await read(c, 1);
    const audio = (await contract(s)).slots.filter((slot) => slot.product_id === "audio");
    return print(c, { etag: s.etag, ...s.view, delivery: audio });
  },
};
const collect: Command = {
  name: "audio collect",
  usage:
    "audio collect <游戏> <方向> <用途> --item <件>… [--style <新方向风格>] [--name <方向名>] [--brief <设计说明>] [--json]",
  summary: "关联已有音频候选，按用途校验",
  options: { ...edit, item: many },
  async run(c) {
    const s = await read(c, 3);
    const ids = list(c, "item");
    if (!ids.length) throw new UsageError("请指定 --item");
    attach(cell(c, s, c.positionals[2] as string).target, ids);
    return print(c, await save(s));
  },
};
const batch: Command = {
  name: "audio batch",
  usage:
    "audio batch <游戏> <方向> --entry <用途[=预设或原件ID]>… [--mode local|generate|conform] [--rounds <轮数>] [--tone natural|soft|bright] [--model <模型>] [--duration-ms <毫秒>] [--confirm generate] [--style <新方向风格>] [--name <方向名>] [--brief <设计说明>] [--dry-run] [--request-id <幂等键>] [--timeout <秒>] [--json]",
  summary: "按设计成组制作候选：本地合成、模型生成或规整已有音频，成功件进入对应单元格",
  details: [
    "默认 local：--entry 用途=预设，可用 --tone 调整音色。generate：--entry 用途，可选 --model、--duration-ms。conform：--entry 用途=音频件ID，只制作一轮。",
    "generate 会使用已配置的音频模型，实际提交必须给 --confirm generate 确认可能产生费用；--dry-run 只校验参数，不购买或保存。",
  ],
  options: {
    ...edit,
    entry: many,
    mode: string,
    tone: string,
    model: string,
    "duration-ms": string,
    confirm: string,
    rounds: string,
    "dry-run": json,
    "request-id": string,
    timeout: string,
  },
  async run(c) {
    parseTimeout(text(c, "timeout"));
    const mode = text(c, "mode") ?? "local";
    if (!["local", "generate", "conform"].includes(mode))
      throw new UsageError("--mode 只支持 local、generate 或 conform");
    const kind =
      mode === "generate" ? "audio_generate_batch" : mode === "conform" ? "audio_conform_batch" : "audio_batch";
    const tone = text(c, "tone");
    const model = text(c, "model");
    const milliseconds = text(c, "duration-ms");
    const duration = milliseconds === undefined ? undefined : Number(milliseconds);
    if (tone !== undefined && (mode !== "local" || !["natural", "soft", "bright"].includes(tone)))
      throw new UsageError("--tone 仅用于 local，支持 natural、soft 或 bright");
    if ((model !== undefined || duration !== undefined) && mode !== "generate")
      throw new UsageError("--model 与 --duration-ms 仅用于 generate");
    if (model !== undefined && !model.trim()) throw new UsageError("--model 不能为空");
    if (duration !== undefined && (!Number.isSafeInteger(duration) || duration < 1 || duration > 600_000))
      throw new UsageError("--duration-ms 需要 1 至 600000 的整数");
    if (mode === "generate" && !flag(c, "dry-run") && text(c, "confirm") !== "generate")
      throw new UsageError("模型生成可能产生费用，请用 --confirm generate 明确确认，或先用 --dry-run 预检");
    const rounds = Number(text(c, "rounds") ?? 1);
    if (mode === "conform" && rounds !== 1) throw new UsageError("conform 只支持 --rounds 1");
    const selections = list(c, "entry").map((entry) => {
      const [key, value, ...rest] = entry.split("=");
      if (!key?.trim() || rest.length || (mode === "generate" ? value !== undefined : !value?.trim()))
        throw new UsageError(
          mode === "generate" ? "generate 需要 --entry 用途" : `需要 用途=${mode === "local" ? "预设" : "音频件ID"}`,
        );
      return { key, value };
    });
    if (
      !selections.length ||
      new Set(selections.map((e) => e.key)).size !== selections.length ||
      !Number.isInteger(rounds) ||
      rounds < 1 ||
      rounds > 5 ||
      rounds * selections.length > 50
    )
      throw new UsageError("用途不能为空或重复，需要 1 至 5 轮且最多 50 件");
    const s = await read(c, 2);
    const entries = selections.map(({ key, value }) => {
      const { target } = cell(c, s, key);
      return {
        key,
        brief: target.brief,
        ...(mode === "local"
          ? { preset: value }
          : mode === "conform"
            ? { source: value }
            : {
                ...(model === undefined ? {} : { model }),
                ...(duration === undefined ? {} : { duration_ms: duration }),
              }),
      };
    });
    const d = s.view.workspace.directions.find((d) => d.id === c.positionals[1]);
    if (!d) throw new UsageError("未找到设计方向");
    const params = {
      activation: s.view.activation,
      direction_id: d.id,
      style: d.style,
      rounds,
      entries,
      ...(tone === undefined ? {} : { tone }),
    };
    if (flag(c, "dry-run")) {
      const check = await request("POST", `${s.base}/jobs?validate_only=true`, {
        body: jobInput(s, kind, params),
      });
      if (!check || typeof check !== "object" || !("ok" in check) || check.ok !== true)
        throw new Failure("生产预检没有返回确认结果");
      return print(c, params);
    }
    const job = await runJob(c, s, kind, params);
    const result = job.result as { entries: { key: string; item_id: string | null }[] };
    for (const row of result.entries) if (row.item_id) attach(cell(c, s, row.key).target, [row.item_id]);
    await persistProduction(c, s, { job_id: job.id, ...result });
    return result.entries.some((e) => !e.item_id) ? 1 : 0;
  },
};
async function importUsage(c: Call, s: Session) {
  for (let page = 1; ; page++) {
    const products = (await request(
      "GET",
      `${s.base}/products?page_size=100&page=${page}`,
    )) as components["schemas"]["ProductPage"];
    const audio = products.items.find((product) => product.id === "audio");
    if (audio) {
      if (audio.attributes.some((field) => field.name === "production_usage"))
        return { production_usage: required(c, "production-usage") };
      if (text(c, "production-usage") !== undefined)
        throw new UsageError("该游戏的音频产品未声明使用用途，不能传 --production-usage");
      return {};
    }
    if (!products.items.length || page * products.page_size >= products.total)
      throw new Failure("未找到该游戏的音频产品");
  }
}
const external: Command = {
  name: "audio import",
  usage:
    "audio import <游戏> <方向> <用途> <文件> --origin <来源及授权> [--production-usage <使用用途，产品声明时必填>] [--title <音频名>] [--style <新方向风格>] [--name <方向名>] [--brief <设计说明>] [--request-id <幂等键>] [--timeout <秒>] [--json]",
  summary: "导入 WAV、MP3 或 OGG，保留原件并规整成试听候选",
  options: {
    ...edit,
    title: string,
    origin: string,
    "production-usage": string,
    "request-id": string,
    timeout: string,
  },
  async run(c) {
    parseTimeout(text(c, "timeout"));
    const s = await read(c, 4);
    const key = c.positionals[2] as string;
    const path = c.positionals[3] as string;
    const { target, cue } = cell(c, s, key);
    const mime = new Map([
      [".wav", "audio/wav"],
      [".mp3", "audio/mpeg"],
      [".ogg", "audio/ogg"],
    ]).get(extname(path).toLowerCase());
    if (!mime) throw new UsageError("仅支持 WAV、MP3 或 OGG");
    const usage = await importUsage(c, s);
    const spec = (await contract(s)).slots
      .flatMap((v) => v.outputs)
      .find((o) => o.key === key && o.product_id === "audio" && o.role === "main")?.spec;
    if (!spec) throw new Failure(`没有找到音频规格 ${key}`);
    const attributes = {
      name: text(c, "title") ?? cue.name,
      description: target.brief,
      origin: required(c, "origin"),
      ...usage,
      type: spec.type,
      target_slot: key,
    };
    const bytes = await c.io.readBytes(path);
    const import_key = digest([s.view.design.game_id, attributes, createHash("sha256").update(bytes).digest("hex")]);
    const form = new FormData();
    form.append("metadata", JSON.stringify({ product_id: "audio", attributes, sources: [], import_key }));
    form.append("content", new Blob([new Uint8Array(bytes)], { type: mime }), basename(path));
    const raw = (await request("POST", `${s.base}/items:import`, { form })) as { id: string };
    const conformParams = {
      derived_from: [raw.id],
      target_slot: key,
      type: spec.type,
      ...(spec.loop ? { loop: {} } : {}),
    };
    const requestId = text(c, "request-id") ?? digest(["audio_conform", import_key, conformParams]);
    let job: components["schemas"]["Job"];
    try {
      job = await runJob(c, s, "audio_conform", conformParams, requestId);
    } catch (error) {
      if (!(error instanceof Failure)) throw error;
      const recovery = `原件 ${raw.id} 已保留。用同一导入命令及相同参数继续，或凭任务记录恢复。`;
      if (error instanceof CliFailure)
        throw new CliFailure(`${recovery} ${error.message}`, {
          ...error.problem,
          title: `${recovery} ${error.problem.title}`,
          issues: [...error.problem.issues, { raw_id: raw.id, target_slot: key, idempotency_key: requestId }],
        });
      throw new Failure(`${recovery} ${error.message}`);
    }
    const id = (job.result as { items: { item_id: string }[] }).items[0]?.item_id;
    if (!id) throw new Failure(`规整未返回候选 ${job.id}`);
    attach(target, [id]);
    return persistProduction(c, s, { raw_id: raw.id, item_id: id, job_id: job.id, key });
  },
};
const star: Command = {
  name: "audio star",
  usage: "audio star <游戏> <件> [--remove] [--json]",
  summary: "收藏或取消收藏，独立于组合",
  options: { json, remove: json },
  async run(c) {
    const s = await read(c, 2);
    const id = c.positionals[1] as string;
    const stars = new Set(s.view.workspace.stars);
    if (flag(c, "remove")) stars.delete(id);
    else stars.add(id);
    s.view.workspace.stars = [...stars];
    return print(c, { stars: (await save(s)).workspace.stars });
  },
};
const mix: Command = {
  name: "audio mix",
  usage: "audio mix <游戏> <组合ID> (--item <件>… | --from-stars) [--name <组合名>] [--json]",
  summary: "按用途混搭新组合，每个用途只能选一件",
  options: { json, item: many, name: string, "from-stars": json },
  async run(c) {
    const s = await read(c, 2);
    const id = c.positionals[1] as string;
    const w = s.view.workspace;
    if (w.combinations.some((v) => v.id === id)) throw new UsageError("组合已存在，请用新 ID");
    if (flag(c, "from-stars") && list(c, "item").length) throw new UsageError("不能同时指定 --item 与 --from-stars");
    const ids = flag(c, "from-stars") ? w.stars : list(c, "item");
    const choices = w.directions.flatMap((d) =>
      d.cells.flatMap((cell) =>
        cell.items.filter((i) => ids.includes(i)).map((item_id) => ({ key: cell.key, direction_id: d.id, item_id })),
      ),
    );
    if (!ids.length || choices.length !== ids.length || new Set(choices.map((v) => v.key)).size !== ids.length)
      throw new UsageError("请明确选用已关联的候选，同一用途只能选一件");
    const combination = { id, name: text(c, "name") ?? id, choices };
    w.combinations.push(combination);
    await save(s);
    return print(c, combination);
  },
};
const apply: Command = {
  name: "audio apply",
  usage: "audio apply <游戏> <组合ID> <素材册草稿ID> [--confirm <预检摘要>] [--json]",
  summary: "先预检，再凭摘要确认替换组合涉及的声音，不发布",
  options: { json, confirm: string },
  async run(c) {
    const s = await read(c, 3);
    const mix = s.view.workspace.combinations.find((v) => v.id === c.positionals[1]);
    if (!mix?.choices.length || mix.choices.some((v) => !s.view.eligible_ids.includes(v.item_id)))
      throw new Failure("组合为空、不存在或有不可交付候选");
    const url = `${s.base}/albums/${encodeURIComponent(c.positionals[2] as string)}`;
    const album = (await request("GET", url)) as components["schemas"]["Album"];
    if (album.state !== "DRAFT" || album.manifest?.contract_digest !== (await contract(s)).digest)
      throw new Failure("需要同一交付合同的素材册草稿");
    const readCells = async () => (await request("GET", `${url}/cells`)) as components["schemas"]["AlbumCells"];
    const before = await readCells();
    const expected = new Map(
      before.cells.filter((v) => v.product_id === "audio").map((v) => [v.id, v.item?.id ?? null]),
    );
    const changes = mix.choices.flatMap(({ key, item_id }) => {
      const slots = album.slots.filter((v) => v.target === key);
      const matches = before.cells.filter((v) => v.product_id === "audio" && v.slot_id === slots[0]?.id);
      const cell = matches[0];
      if (!cell || slots.length !== 1 || matches.length !== 1) throw new Failure(`找不到唯一音频格 ${key}`);
      expected.set(cell.id, item_id);
      return cell.item?.id === item_id ? [] : [{ cell_id: cell.id, expected_item_id: cell.item?.id ?? null, item_id }];
    });
    const plan = digest([s.etag, s.view.activation, album.id, before.review_digest, mix, changes]);
    const confirm = text(c, "confirm");
    if (confirm !== undefined && confirm !== plan) throw new Failure("预检已失效，请重新预检");
    if (changes.length)
      await request("POST", `${url}:set-cells${confirm ? "" : "?validate_only=true"}`, { body: { changes } });
    if (!confirm) return print(c, { plan, changes, review_digest: before.review_digest });
    const after = await readCells();
    const latestAlbum = (await request("GET", url)) as components["schemas"]["Album"];
    if (latestAlbum.state !== "DRAFT" || latestAlbum.manifest?.contract_digest !== album.manifest.contract_digest)
      throw new Failure("选定项已写入，但目标册状态或合同已变化，请复核草稿");
    const audio = after.cells.filter((v) => v.product_id === "audio");
    if (audio.length !== expected.size || audio.some((v) => expected.get(v.id) !== (v.item?.id ?? null)))
      throw new Failure("写入后音频与预检不符，请复核草稿");
    return print(c, { applied: changes.length, review_digest: after.review_digest });
  },
};
const reference: Command = {
  name: "audio reference",
  usage: "audio reference <游戏> <已发布素材册ID> [--name <方案名>] [--json]",
  summary: "把已发布素材册中的声音加入试听，已有候选保持原归属，不改变选用",
  options: { json, name: string },
  async run(c) {
    const s = await read(c, 2);
    const url = `${s.base}/albums/${encodeURIComponent(c.positionals[1] as string)}`;
    const album = (await request("GET", url)) as components["schemas"]["Album"];
    const delivery = await contract(s);
    if (album.state !== "PUBLISHED" || album.manifest?.contract_digest !== delivery.digest)
      throw new Failure("需要同一交付合同的已发布素材册");
    const { cells } = (await request("GET", `${url}/cells`)) as components["schemas"]["AlbumCells"];
    const after = (await request("GET", url)) as components["schemas"]["Album"];
    if (
      after.state !== "PUBLISHED" ||
      after.revision !== album.revision ||
      after.manifest?.digest !== album.manifest.digest
    )
      throw new Failure("参考册已发生变化");
    const { directions } = s.view.workspace;
    const existing = new Set(directions.flatMap((d) => d.cells.flatMap((v) => v.items)));
    const entries = s.view.design.cues.flatMap((cue) => {
      const slots = album.slots.filter((v) => v.target === cue.key);
      const matches = cells.filter((v) => v.product_id === "audio" && v.slot_id === slots[0]?.id);
      const item = matches[0]?.item;
      if (
        item === null &&
        slots.length === 1 &&
        matches.length === 1 &&
        delivery.slots.some((p) => p.name === cue.key && p.optional)
      )
        return [];
      if (!item || slots.length !== 1 || matches.length !== 1) throw new Failure(`参考册缺少唯一的声音 ${cue.key}`);
      return existing.has(item.id) ? [] : [{ key: cue.key, brief: cue.purpose, items: [item.id] }];
    });
    const id = `reference-${album.id}-${album.revision}`;
    if (entries.length) {
      const previous = directions.find((d) => d.id === id);
      if (previous) throw new Failure("参考方向已编辑，请显式关联缺少的候选");
      directions.push({
        id,
        name: text(c, "name") ?? album.name,
        style: `已发布素材册 ${album.name} · 修订 ${album.revision} · ${album.manifest.digest}`,
        cells: entries,
      });
      await save(s);
    }
    return print(c, { id, added: entries.length, manifest: album.manifest.digest });
  },
};
export const WORKSPACE_COMMANDS: readonly Command[] = [matrix, reference, external, collect, batch, star, mix, apply];
