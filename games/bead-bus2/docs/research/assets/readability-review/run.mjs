// RS-17 生图评审（真实付费）：切到真实供应商 → 按计划逐批提交 art_generate（提示词第 6 版，默认评审可读性）→ 等终态
// → 取原件、原图证据、报告里的可读性读数 → 无论成败都切回 FAKE。每批后核对累计花费，超过预算即停止提交。
// 用法：node run.mjs <输出目录> [预算 USD，默认 1]
// 原图证据先存成 PNG；归档时缩成 512 像素 JPEG（仓库不放 1024 像素原件，原件按 evidence_id 留在开发库证据里）。
// api 地址取 ERP4_API_URL，缺省 http://127.0.0.1:5401。
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = process.argv[2];
if (!OUT) {
  console.error("usage: node run.mjs <out-dir> [budget-usd]");
  process.exit(2);
}
const BUDGET_MICROS = Math.round(Number(process.argv[3] ?? "1") * 1e6);
const API = process.env.ERP4_API_URL ?? "http://127.0.0.1:5401";
const GAME = "bead-bus2";
const IMAGE = { provider: "OPENAI", default_model: "gpt-image-2.5-flare" };
const TEXT = { provider: "OPENAI", default_model: "gpt-6.1-terra" };
const FAKE_IMAGE = { provider: "FAKE", default_model: "fake-multi" };
const FAKE_TEXT = { provider: "FAKE", default_model: "fake-schema" };

// 单物件主题只出 17×18；场景主题各出三种铺满尺寸，看同一主题的可读性随尺寸的变化。
const OBJECTS = ["红苹果", "蓝色马克杯", "黄色雨伞", "红色谷仓"];
const SCENES = ["灯塔海岸", "热气球", "乡间风车", "火箭升空"];
const SCENE_SIZES = ["s24x28", "s30x32", "s38x52"];
const PLAN = [
  ...OBJECTS.map((title) => ({ title, size: "s17x18" })),
  ...SCENES.flatMap((title) => SCENE_SIZES.map((size) => ({ title, size }))),
];
const BATCH = 4;
// 平台不给文本调用计费（ADR-0019 §13 首版不计费），预算守卫按每张画作两次文本调用保守估 0.02 USD。
const TEXT_ESTIMATE_MICROS = 20_000;
const RUN = process.env.RUN_TAG ?? "rs17-v6";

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

async function main() {
  mkdirSync(join(OUT, "img"), { recursive: true });
  const themes = (await api("POST", "/items:search", { product_id: "theme", page_size: 100 })).items;
  const themeId = new Map(themes.map((t) => [t.attributes.title, t.id]));
  for (const p of PLAN) if (!themeId.has(p.title)) throw new Error(`theme not found: ${p.title}`);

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
            key: `${RUN}-${themeId.get(p.title)}-${p.size}`,
            json: { type: "bead_bus2.art_generate", params: { theme: themeId.get(p.title), size: p.size, candidates: 1 } },
          }),
        ),
      );
      const done = await Promise.all(jobs.map((j) => waitJob(j.id)));
      for (const [k, job] of done.entries()) {
        spent += micros(job) + TEXT_ESTIMATE_MICROS;
        results.push({ ...batch[k], job_id: job.id, state: job.state, failure: job.failure, cost_micros: micros(job) });
        console.log(`${batch[k].title} ${batch[k].size} ${job.state} ${micros(job) / 1e6} USD`);
      }
    }
  } finally {
    await putSettings("/image-settings", FAKE_IMAGE);
    await putSettings("/text-settings", FAKE_TEXT);
    console.log("providers switched back to FAKE");
  }

  for (const r of results) {
    const children = (await api("GET", `/jobs?parent_job_id=${r.job_id}&visibility=INTERNAL&page_size=50`)).items;
    const gen = children.find((c) => c.type === "images.generate" && c.state === "SUCCEEDED");
    const match = children.find((c) => c.type === "images.match");
    r.match_state = match?.state ?? null;
    r.match_failure = match?.failure?.code ?? null;
    r.evidence_id = gen?.result?.evidence_id ?? null;
    if (gen) {
      writeFileSync(join(OUT, "img", `${r.job_id}-raw.png`), await api("GET", `/image-evidence/${gen.result.evidence_id}/content`));
      r.raw = `img/${r.job_id}-raw.png`;
    }
    const job = await api("GET", `/jobs/${r.job_id}`);
    const item = job.result?.items?.[0]?.item_id;
    if (!item) continue;
    const got = await api("GET", `/items/${item}`);
    r.item_id = item;
    r.attributes = got.attributes;
    writeFileSync(join(OUT, "img", `${r.job_id}.png`), await api("GET", `/items/${item}/content`));
    r.png = `img/${r.job_id}.png`;
    const report = await api("GET", `/items/${item}/report`);
    const rows = report.blocks?.[0]?.blocks?.[0]?.rows ?? [];
    r.readability = rows.find((row) => String(row.metric).startsWith("可读性")) ?? null;
    const prompt = JSON.stringify(report).match(/Theme, which must stay[^"\\]*/);
    r.theme_line = prompt?.[0] ?? null;
  }
  const images = results.reduce((sum, r) => sum + r.cost_micros, 0);
  const summary = { run: RUN, image_micros: images, text_estimate_micros: TEXT_ESTIMATE_MICROS * results.length, results };
  writeFileSync(join(OUT, "results.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`images ${images / 1e6} USD + text estimate ${(TEXT_ESTIMATE_MICROS * results.length) / 1e6} USD; ${results.length} jobs`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
