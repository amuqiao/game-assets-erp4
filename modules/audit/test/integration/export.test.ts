// U2 on PostgreSQL over a real socket (ADR-0021 §3, ADR-0016 §2): refused over the bound before any byte; CSV with a
// BOM, one header, formula-looking fields escaped and keyset batches; JSON as one array; scope PLATFORM; and the
// failure paths — the database session ended mid-stream and the client gone mid-stream both leave a response that is
// not complete (the socket destroyed), roll the snapshot back and let the next export run (one at a time).
import { randomUUID } from "node:crypto";
import http from "node:http";
import Papa from "papaparse";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { type AuditHarness, openAuditHarness, PROBE_APPLICATION } from "./harness.ts";

let h: AuditHarness;

beforeAll(async () => {
  h = await openAuditHarness({ export: { max_records: 1000, batch_size: 2 } });
});

afterAll(async () => {
  await h?.close();
});

interface Raw {
  readonly status: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: string;
  /** Whether the response ended properly (the last chunk arrived). */
  readonly complete: boolean;
}

/** GETs `path` and reads the whole body, noting whether the response completed or the socket went down first. */
function download(path: string): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const request = http.get(`${h.base}${path}`, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (c: Buffer) => chunks.push(c));
      const done = () =>
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: Buffer.concat(chunks).toString("utf8"),
          complete: response.complete,
        });
      response.on("end", done);
      response.on("error", done);
      response.on("aborted", done);
    });
    request.on("error", reject);
  });
}

/** Backends of this database inside a transaction but waiting (the export blocked on a slow client). */
async function idleInTransaction(): Promise<number[]> {
  const result = await h.sql.query<{ pid: number }>(
    "SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND application_name <> $1 AND state = 'idle in transaction'",
    [PROBE_APPLICATION],
  );
  return result.rows.map((r) => r.pid);
}

/** 本库里处于事务中的其他会话（只有导出的快照）：不论此刻在等客户端（idle in transaction）还是在取下一批（active）。 */
async function inTransaction(): Promise<number[]> {
  const result = await h.sql.query<{ pid: number }>(
    "SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND application_name <> $1 AND xact_start IS NOT NULL",
    [PROBE_APPLICATION],
  );
  return result.rows.map((r) => r.pid);
}

/** Ends every other backend of this database that is inside a transaction (only the export's); how many. */
async function terminateSnapshot(): Promise<number> {
  const result = await h.sql.query<{ n: number }>(
    `SELECT count(*) FILTER (WHERE pg_terminate_backend(pid))::int AS n FROM pg_stat_activity
     WHERE datname = current_database() AND application_name <> $1 AND xact_start IS NOT NULL`,
    [PROBE_APPLICATION],
  );
  return result.rows[0]?.n ?? 0;
}

function connections(): Promise<number> {
  return new Promise((resolve, reject) =>
    h.app.server.getConnections((error, n) => (error ? reject(error) : resolve(n))),
  );
}

async function waitFor(condition: () => Promise<boolean>, what: string): Promise<void> {
  const started = Date.now();
  while (!(await condition())) {
    if (Date.now() - started > 20_000) throw new Error(`${what} did not hold`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Large records (100 KB each, 40 MB in all): far more than the socket buffers, so a paused client stalls the export. */
async function seedLarge(requestId: string): Promise<void> {
  await h.sql.query(
    `INSERT INTO audit.records (id, game_id, request_id, source, object_kind, object_id, object_name, action, after)
     SELECT gen_random_uuid(), 'g1', $1, 'CLI', 'ITEM', g::text, '件', 'ITEM_CREATE',
            jsonb_build_object('blob', repeat('x', 100000))
     FROM generate_series(1, 400) g`,
    [requestId],
  );
}

describe("bound", () => {
  test("over the bound: 422 AUDIT_EXPORT_TOO_LARGE as problem+json, no file headers, nothing streamed", async () => {
    await h.sql.query(
      `INSERT INTO audit.records (id, game_id, request_id, source, object_kind, object_id, object_name, action)
       SELECT gen_random_uuid(), 'g2', 'many', 'CLI', 'ITEM', g::text, '件', 'ITEM_CREATE' FROM generate_series(1, 1001) g`,
    );
    const refused = await download("/api/games/g2/audit-records/export?format=CSV&request_id=many");
    expect(refused.status).toBe(422);
    expect(refused.headers["content-type"]).toMatch(/^application\/problem\+json/);
    expect(refused.headers["content-disposition"]).toBeUndefined();
    expect(JSON.parse(refused.body)).toMatchObject({ code: "AUDIT_EXPORT_TOO_LARGE", status: 422 });
    // At the bound it goes out.
    await h.sql.query(
      "DELETE FROM audit.records WHERE id = (SELECT id FROM audit.records WHERE request_id = 'many' LIMIT 1)",
    );
    const exact = await download("/api/games/g2/audit-records/export?format=JSON&request_id=many");
    expect([exact.status, exact.complete, (JSON.parse(exact.body) as unknown[]).length]).toEqual([200, true, 1000]);
  });
});

describe("formats", () => {
  test("CSV: attachment, BOM, one header, every record across batches in order, formulas escaped", async () => {
    const requestId = `csv-${randomUUID()}`;
    const names = ['=HYPERLINK("x")', "＋1", "普通", "@SUM(1)", "-2"];
    for (const name of names) await h.record("g1", { name, after: { name } }, { request_id: requestId });
    const file = await download(`/api/games/g1/audit-records/export?format=CSV&request_id=${requestId}`);
    expect(file.status).toBe(200);
    expect(file.complete).toBe(true);
    expect(file.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(file.headers["content-disposition"]).toBe('attachment; filename="audit-records-g1.csv"');
    expect(file.headers["x-request-id"]).toBeDefined();
    expect(file.body.startsWith("﻿")).toBe(true);
    const text = file.body.slice(1);
    expect(text.split("\r\n")[0]).toBe(
      "id,occurred_at,action,object_kind,object_id,object_name,source,request_id,job_id,changes",
    );
    const parsed = Papa.parse<Record<string, string>>(text, { header: true });
    expect(parsed.errors).toEqual([]);
    expect(parsed.data.map((r) => r.object_name)).toEqual(['\'=HYPERLINK("x")', "'＋1", "普通", "'@SUM(1)", "'-2"]);
    expect(JSON.parse(parsed.data[2]?.changes ?? "")).toEqual([{ path: "/name", before: null, after: "普通" }]);
  });

  test("JSON: one array, oldest first, the records as U1 gives them", async () => {
    const requestId = `json-${randomUUID()}`;
    for (let i = 0; i < 5; i++)
      await h.record("g1", { name: `n${i}`, before: { i }, after: { i: i + 1 } }, { request_id: requestId });
    const file = await download(`/api/games/g1/audit-records/export?format=JSON&request_id=${requestId}`);
    expect(file.headers["content-type"]).toBe("application/json; charset=utf-8");
    const records = JSON.parse(file.body) as Record<string, unknown>[];
    const listed = (await (
      await fetch(`${h.base}/api/games/g1/audit-records?request_id=${requestId}&sort=occurred_at`)
    ).json()) as {
      items: unknown[];
    };
    expect(records).toEqual(listed.items);
    expect(records.map((r) => r.changes)).toEqual(
      [0, 1, 2, 3, 4].map((i) => [{ path: "/i", before: i, after: i + 1 }]),
    );
    const empty = await download("/api/games/g1/audit-records/export?format=JSON&request_id=none");
    expect(JSON.parse(empty.body)).toEqual([]);
  });

  test("scope PLATFORM exports only records without a game", async () => {
    const requestId = `platform-${randomUUID()}`;
    await h.record(null, { name: "平台" }, { request_id: requestId, source: "STARTUP" });
    await h.record("g1", { name: "游戏" }, { request_id: requestId });
    const file = await download(
      `/api/games/g1/audit-records/export?format=JSON&scope=PLATFORM&request_id=${requestId}`,
    );
    expect(file.headers["content-disposition"]).toBe('attachment; filename="audit-records-platform.json"');
    expect((JSON.parse(file.body) as { object: { name: string } }[]).map((r) => r.object.name)).toEqual(["平台"]);
  });
});

describe("failures mid-stream", () => {
  test("the database session ends mid-stream: the response is cut (not complete), the next export runs", async () => {
    const requestId = `cut-${randomUUID()}`;
    await seedLarge(requestId);
    const result = await new Promise<Raw>((resolve, reject) => {
      const request = http.get(
        `${h.base}/api/games/g1/audit-records/export?format=JSON&request_id=${requestId}`,
        (response) => {
          const chunks: Buffer[] = [];
          response.once("data", async (first: Buffer) => {
            chunks.push(first);
            response.pause();
            // The server fills the socket and waits for it to drain, its snapshot open: end that session (the only
            // other backend of this database inside a transaction), in one statement.
            try {
              await waitFor(async () => (await terminateSnapshot()) === 1, "the export's session ended");
            } catch (error) {
              reject(error);
              return;
            }
            response.on("data", (c: Buffer) => chunks.push(c));
            response.resume();
          });
          const done = () =>
            resolve({
              status: response.statusCode ?? 0,
              headers: response.headers,
              body: Buffer.concat(chunks).toString("utf8"),
              complete: response.complete,
            });
          response.on("end", done);
          response.on("error", done);
          response.on("aborted", done);
        },
      );
      request.on("error", reject);
    });
    expect(result.status).toBe(200);
    expect(result.complete).toBe(false);
    expect(() => JSON.parse(result.body)).toThrow();
    expect(result.body.length).toBeLessThan(400 * 100_000);
    await waitFor(async () => (await idleInTransaction()).length === 0, "no transaction left open");
    const next = await download(`/api/games/g1/audit-records/export?format=CSV&request_id=none`);
    expect([next.status, next.complete]).toEqual([200, true]);
  });

  test("the client goes away mid-stream: the snapshot rolls back; an export waiting behind it then runs", async () => {
    const requestId = `gone-${randomUUID()}`;
    await seedLarge(requestId);
    const small = `small-${randomUUID()}`;
    await h.record("g1", { name: "小" }, { request_id: small });
    let second: Promise<Raw> | undefined;
    await new Promise<void>((resolve, reject) => {
      const request = http.get(
        `${h.base}/api/games/g1/audit-records/export?format=JSON&request_id=${requestId}`,
        (response) => {
          response.once("data", async () => {
            response.pause();
            try {
              await waitFor(async () => (await idleInTransaction()).length === 1, "the export waiting on the client");
              // One export at a time: this one waits behind the stalled export (no second snapshot opens).
              second = download(`/api/games/g1/audit-records/export?format=JSON&request_id=${small}`);
              await waitFor(async () => (await connections()) === 2, "the second export reaching the server");
              // 第二个导出在进程内排队，没有开第二个快照。按「处于事务中」计数：停住的导出可能正好在取下一批
              // （内核缓冲区还能吸收数据），此刻是 active 而不是 idle in transaction。
              expect(await inTransaction()).toHaveLength(1);
              resolve();
            } catch (error) {
              reject(error);
            } finally {
              // 断言失败也要断开，否则停住的导出一直占着导出位与连接，afterAll 关闭时会挂到超时。
              request.destroy();
            }
          });
        },
      );
      request.on("error", () => undefined);
    });
    await waitFor(async () => (await idleInTransaction()).length === 0, "the stalled snapshot rolled back");
    const after = await (second as Promise<Raw>);
    expect([after.status, after.complete]).toEqual([200, true]);
    expect((JSON.parse(after.body) as unknown[]).length).toBe(1);
  });
});
