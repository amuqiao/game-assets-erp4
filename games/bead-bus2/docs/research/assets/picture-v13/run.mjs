// RS-19 第 13 版复跑（真实付费，R60 透明开关）：同种子复跑第 12 版铺满失败的 6 张（生图带 background: opaque），
// 加 17×18 默认透明与 24×28 开透明各两张（background: transparent）。切到真实供应商 → 逐批提交 art_generate
// （不填 colors，由种子抽 P）→ 等终态 → 取原图、原件、报告里的抽签、写画面与 P、可读性 → 无论成败都切回 FAKE。
// 每批后核对累计花费，超过预算即停止提交。
// 用法：node run.mjs <输出目录> [预算 USD，默认 0.15]；api 地址取 ERP4_API_URL，缺省 http://127.0.0.1:5401。
// 原图先存成 PNG；归档时用 sips 缩到 512 像素：铺满的转 JPEG，透明的保留 PNG（仓库不放 1024 像素原件）。
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = process.argv[2];
if (!OUT) {
  console.error("usage: node run.mjs <out-dir> [budget-usd]");
  process.exit(2);
}
const BUDGET_MICROS = Math.round(Number(process.argv[3] ?? "0.15") * 1e6);
const API = process.env.ERP4_API_URL ?? "http://127.0.0.1:5401";
const GAME = "bead-bus2";
const IMAGE = { provider: "OPENAI", default_model: "gpt-image-2.5-flare" };
const TEXT = { provider: "OPENAI", default_model: "gpt-6-luna" };
const FAKE_IMAGE = { provider: "FAKE", default_model: "fake-multi" };
const FAKE_TEXT = { provider: "FAKE", default_model: "fake-schema" };

// 第 12 版铺满失败的种子（5、6、8、10、11、12）不填 transparent（铺满）；17×18 默认开；24×28 显式开。
const PLAN = [
  { size: "s24x28", seed: 5 },
  { size: "s30x32", seed: 6 },
  { size: "s38x42", seed: 8 },
  { size: "s38x42", seed: 10 },
  { size: "s38x52", seed: 11 },
  { size: "s38x52", seed: 12 },
  ...[1, 2].map((seed) => ({ size: "s17x18", seed })),
  ...[4, 14].map((seed) => ({ size: "s24x28", seed, transparent: true })),
];
const BATCH = 4;
// 平台不给文本调用计费（ADR-0019 §13），预算守卫按每张一次写画面保守估 0.005 USD。
const TEXT_ESTIMATE_MICROS = 5_000;
const RUN = process.env.RUN_TAG ?? "rs19-v13";

async function api(method, path, body) {
  const res = await fetch(`${API}/api/games/${GAME}${path}`, {
    method,
    headers: {
      "X-Client": "CLI",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(method === "POST" && path === "/jobs" ? { "Idempotency-Key": body.key } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body.json ?? body),
  });
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${await res.text()}`);
  const type = res.headers.get("content-type") ?? "";
  return type.includes("json") ? res.json() : new Uint8Array(await res.arrayBuffer());
}

/** 设置走乐观锁：先读 ETag，再带 If-Match 写。 */
async function putSettings(path, body) {
  const got = await fetch(`${API}/api/games/${GAME}${path}`);
  const etag = got.headers.get("etag");
  if (!got.ok || etag === null) throw new Error(`GET ${path} → ${got.status}, etag ${etag}`);
  const res = await fetch(`${API}/api/games/${GAME}${path}`, {
    method: "PUT",
    headers: { "X-Client": "CLI", "Content-Type": "application/json", "If-Match": etag },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`PUT ${path} → ${res.status} ${await res.text()}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitJob(id) {
  for (;;) {
    const job = await api("GET", `/jobs/${id}`);
    if (["SUCCEEDED", "FAILED", "CANCELED"].includes(job.state)) return job;
    await sleep(3000);
  }
}
const micros = (job) => job.cost?.micros?.USD ?? 0;
const sectionOf = (report, title) => report.blocks?.find((b) => b.title === title);

async function main() {
  mkdirSync(join(OUT, "img"), { recursive: true });
  const results = [];
  let spent = 0;
  try {
    await putSettings("/image-settings", IMAGE);
    await putSettings("/text-settings", TEXT);
    for (let i = 0; i < PLAN.length; i += BATCH) {
      if (spent >= BUDGET_MICROS) {
        console.log(`budget reached (${spent / 1e6} USD), stop submitting`);
        break;
      }
      const batch = PLAN.slice(i, i + BATCH);
      const jobs = await Promise.all(
        batch.map((p) =>
          api("POST", "/jobs", {
            key: `${RUN}-${p.size}-${p.seed}`,
            json: { type: "bead_bus2.art_generate", params: { size: p.size, seed: p.seed, candidates: 1, ...(p.transparent === undefined ? {} : { transparent: p.transparent }) } },
          }),
        ),
      );
      const done = await Promise.all(jobs.map((j) => waitJob(j.id)));
      for (const [k, job] of done.entries()) {
        spent += micros(job) + TEXT_ESTIMATE_MICROS;
        results.push({ ...batch[k], job_id: job.id, state: job.state, failure: job.failure, cost_micros: micros(job) });
        console.log(`${batch[k].size} seed ${batch[k].seed} ${job.state} ${micros(job) / 1e6} USD ${job.failure?.code ?? ""}`);
      }
    }
  } finally {
    await putSettings("/image-settings", FAKE_IMAGE);
    await putSettings("/text-settings", FAKE_TEXT);
    console.log("providers switched back to FAKE");
  }

  for (const r of results) {
    const children = (await api("GET", `/jobs?parent_job_id=${r.job_id}&visibility=INTERNAL&visibility=PUBLIC&page_size=50`)).items;
    const gen = children.find((c) => c.type === "images.generate" && c.state === "SUCCEEDED");
    const write = children.find((c) => c.type === "texts.generate");
    r.write_usage = write?.result?.usage ?? null;
    r.written = write?.result?.output ?? null;
    r.evidence_id = gen?.result?.evidence_id ?? null;
    if (gen) {
      writeFileSync(join(OUT, "img", `${r.size}-${r.seed}${r.transparent ? "-t" : ""}-raw.png`), await api("GET", `/image-evidence/${gen.result.evidence_id}/content`));
      r.raw = `img/${r.size}-${r.seed}${r.transparent ? "-t" : ""}-raw.png`;
    }
    const job = await api("GET", `/jobs/${r.job_id}`);
    const item = job.result?.items?.[0]?.item_id;
    if (!item) continue;
    r.item_id = item;
    r.attributes = (await api("GET", `/items/${item}`)).attributes;
    writeFileSync(join(OUT, "img", `${r.size}-${r.seed}${r.transparent ? "-t" : ""}.png`), await api("GET", `/items/${item}/content`));
    r.png = `img/${r.size}-${r.seed}${r.transparent ? "-t" : ""}.png`;
    const report = await api("GET", `/items/${item}/report`);
    r.prompt_summary = sectionOf(report, "③ 拼提示词")?.summary ?? null;
    r.prompt = sectionOf(report, "③ 拼提示词")?.blocks?.[0]?.entries?.[0] ?? null;
    r.draw_summary = sectionOf(report, "① 抽签")?.summary ?? null;
    r.readability = sectionOf(report, "⑧ 评审 · 可读性")?.summary ?? null;
  }
  const images = results.reduce((sum, r) => sum + r.cost_micros, 0);
  const summary = { run: RUN, image_micros: images, results };
  writeFileSync(join(OUT, "results.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`images ${images / 1e6} USD; ${results.length} jobs`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
