// M5 主链路经真实进程（ADR-0037 §1：api + worker 进程，像 CLI 一样经 HTTP 驱动）：建定时 → 立即执行（S10）→ Job
// 成功 → 删件被册阻止并列出持有者（409 holders[]）→ 删册 → 删件 → 回收站批量恢复（207 逐项结果）→ 操作记录按
// request_id 串联（含 Job 执行期写的记录）→ 导出 CSV（BOM 与表头）。另有件导出（I10）：受理 → worker 执行 → J12
// 下载，校验 ZIP 条目。只证明链路接通；到期、错过、暂停的时序与各条规则由 unit / integration 覆盖。api 启动会同步
// 系统定时，worker 可能在整点提交维护 Job，所以断言都按具体的 Job 与记录，不按总数。
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type GameClient, gameClient, type Json } from "./client.ts";
import { type BackendProcesses, startBackend } from "./processes.ts";

let backend: BackendProcesses;
let api: GameClient;

beforeAll(async () => {
  backend = await startBackend({ readyTimeoutMs: 90_000 });
  api = gameClient(backend, "card-lab");
});

afterAll(async () => {
  await backend?.stop();
});

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

test("schedule → trigger → held delete → album delete → item delete → batch restore → audit by request_id → CSV", async () => {
  const { call, json, settled } = api;

  // S1：一个补货定时（循环 + 库存条件）；S10 立即执行，带自己的 X-Request-Id。
  const created = await json("POST", "/schedules", {
    name: "e2e 补货",
    rule: { kind: "RECURRING", cron: "0 9 * * *", timezone: "Asia/Shanghai" },
    job: { type: "card_lab.card_draw", params: { seed: 7, count: 3 } },
    condition: { kind: "ITEMS_STOCK_BELOW", product_id: "card", threshold: 10 },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  expect(created.body).toMatchObject({ origin: "USER", state: "ACTIVE" });
  const scheduleId = created.body.id as string;

  const requestId = "e2e-m5-trigger";
  const accepted = await json("POST", `/schedules/${scheduleId}:trigger`, undefined, {
    "idempotency-key": "e2e-m5-trigger",
    "x-request-id": requestId,
  });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  const job = await settled(accepted.body.id);
  expect(job.state, `${JSON.stringify(job.failure)}\n${backend.output()}`).toBe("SUCCEEDED");
  expect(job).toMatchObject({ type: "card_lab.card_draw", source: "SCHEDULE" });
  const drawn = (job.result.items as Json[]).map((r) => r.item_id as string);
  expect(drawn).toHaveLength(3);

  // S11：执行记录里有这次人工执行。
  const runs = await json("GET", `/schedules/${scheduleId}/runs`);
  expect(runs.status, JSON.stringify(runs.body)).toBe(200);
  expect(runs.body.items).toEqual([
    expect.objectContaining({ manual: true, job: expect.objectContaining({ id: job.id }) }),
  ]);

  // 册持有第一张卡：删件被拒，409 列出持有者。
  const card = drawn[0] as string;
  const album = await json("POST", "/albums", {
    name: "e2e 持有册",
    exporter: "zip",
    slots: [{ name: "第 1 关", requirements: [{ product_id: "card", count: 1 }] }],
  });
  expect(album.status, JSON.stringify(album.body)).toBe(201);
  const albumId = album.body.id as string;
  const [cell] = (await json("GET", `/albums/${albumId}/cells`)).body.cells as Json[];
  const set = await json("POST", `/albums/${albumId}:set-cells`, {
    changes: [{ cell_id: cell?.id, expected_item_id: null, item_id: card }],
  });
  expect(set.status, JSON.stringify(set.body)).toBe(200);

  const held = await json("DELETE", `/items/${card}`);
  expect(held.status).toBe(409);
  expect(held.body).toMatchObject({ code: "ITEM_HAS_HOLDERS" });
  expect(held.body.holders).toEqual([{ kind: "ALBUM", id: albumId, name: "e2e 持有册" }]);

  // 删册（If-Match）后，件不再被持有，可以删。
  const head = await json("GET", `/albums/${albumId}`);
  const albumGone = await call("DELETE", `/albums/${albumId}`, undefined, { "if-match": head.etag as string });
  expect(albumGone.status).toBe(204);
  const itemGone = await call("DELETE", `/items/${card}`);
  expect(itemGone.status).toBe(204);

  // T1：两条都在回收站；T2 一批恢复，逐项 200（件先于册恢复，所以册的格没有被清空）。
  const trash = await json("GET", "/trash-entries");
  expect(trash.status, JSON.stringify(trash.body)).toBe(200);
  const entries = (trash.body.items as Json[]).filter((e) => e.id === card || e.id === albumId);
  expect(entries.map((e) => e.kind).sort()).toEqual(["ALBUM", "ITEM"]);
  const restoreRequest = "e2e-m5-restore";
  const restored = await json(
    "POST",
    "/trash-entries:batch-restore",
    { entries: entries.map((e) => ({ kind: e.kind, id: e.id, deletion_generation: e.deletion_generation })) },
    { "x-request-id": restoreRequest },
  );
  expect(restored.status, JSON.stringify(restored.body)).toBe(207);
  expect(restored.body.results).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: card, status: 200 }),
      expect.objectContaining({ id: albumId, status: 200, output: { cleared_cells: [] } }),
    ]),
  );
  expect((await json("GET", `/items/${card}`)).body.deleted_at).toBeNull();
  const cells = (await json("GET", `/albums/${albumId}/cells`)).body.cells as Json[];
  expect(cells.map((c) => c.item?.id)).toEqual([card]);

  // U1：按 request_id 串起立即执行这一请求——定时的执行、Job 的受理，以及 Job 执行期写下的建件记录。
  const audit = await json("GET", `/audit-records?request_id=${requestId}&page_size=200`);
  expect(audit.status, JSON.stringify(audit.body)).toBe(200);
  const records = audit.body.items as Json[];
  expect(records.every((r) => r.request_id === requestId)).toBe(true);
  const actions = records.map((r) => r.action);
  expect(actions).toEqual(expect.arrayContaining(["SCHEDULE_TRIGGER", "JOB_SUBMIT", "ITEM_CREATE"]));
  const createdItems = records.filter((r) => r.action === "ITEM_CREATE");
  expect(createdItems.map((r) => r.object.id).sort()).toEqual([...drawn].sort());
  expect(createdItems.every((r) => r.job_id === job.id)).toBe(true);
  const restoreAudit = await json("GET", `/audit-records?request_id=${restoreRequest}`);
  expect((restoreAudit.body.items as Json[]).map((r) => r.action).sort()).toEqual(["ALBUM_RESTORE", "ITEM_RESTORE"]);

  // U2：同一筛选导出 CSV，BOM + 表头 + 每条记录一行。
  const exported = await call("GET", `/audit-records/export?format=CSV&request_id=${requestId}`);
  expect(exported.status).toBe(200);
  expect(exported.headers.get("content-type")).toBe("text/csv; charset=utf-8");
  const bytes = Buffer.from(await exported.arrayBuffer());
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const lines = bytes.toString("utf8").slice(1).split("\r\n");
  expect(lines[0]).toBe("id,occurred_at,action,object_kind,object_id,object_name,source,request_id,job_id,changes");
  expect(lines.slice(1).filter((l) => l !== "")).toHaveLength(records.length);
  expect(records.every((r) => lines.some((l) => l.startsWith(`${r.id},`)))).toBe(true);
});

test("items.export: accepted → run by the worker → the ZIP downloaded through J12 holds each original", async () => {
  const { call, json, settled, produce } = api;
  const draw = await produce("card_lab.card_draw", { seed: 41, count: 3 }, "e2e-m5-export-draw");
  const ids = (draw.result.items as Json[]).map((r) => r.item_id as string);

  const accepted = await json("POST", "/items:export", { item_ids: ids }, { "idempotency-key": "e2e-m5-export" });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  expect(accepted.body.type).toBe("items.export");
  const job = await settled(accepted.body.id);
  expect(job.state, `${JSON.stringify(job.failure)}\n${backend.output()}`).toBe("SUCCEEDED");
  const files = job.result.files as Json[];
  expect(files.map((f) => f.name)).toEqual(["items.zip"]);

  const download = await call("GET", `/jobs/${job.id}/files/items.zip`);
  expect(download.status).toBe(200);
  expect(download.headers.get("content-type")).toBe("application/zip");
  const entries = Object.entries(unzipSync(new Uint8Array(await download.arrayBuffer()))).map(([name, bytes]) => ({
    name,
    bytes: Buffer.from(bytes),
  }));

  // 每件一个条目 `<id>.<扩展名>`（扩展名按原件的媒体类型），字节与件的原件摘要一致。
  const items = await Promise.all(ids.map(async (id) => (await json("GET", `/items/${id}`)).body));
  expect(entries).toHaveLength(items.length);
  for (const item of items) {
    const entry = entries.find((e) => e.name.startsWith(`${item.id}.`));
    expect(entry?.name, JSON.stringify(entries.map((e) => e.name))).toMatch(/^[0-9a-f-]+\.[a-z0-9]+$/);
    expect(sha256(entry?.bytes ?? Buffer.alloc(0))).toBe(item.content.sha256);
  }
});
