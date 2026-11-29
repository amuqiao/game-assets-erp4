// S1–S3, S6–S11 through Fastify with the platform plugins, over the use cases wired on the in-memory store (ADR-0037
// http layer): request validation, status codes and headers (201 + Location, 202 / replay 200 + Idempotency-Replayed +
// Location, 204), the `validate_only` switch, the reserved `schedule:` key prefix, problems mapped to their statuses,
// and responses that pass the response schemas.
import { Writable } from "node:stream";
import { JOBS_ERRORS } from "@erp4/jobs";
import { createErrorRegistry, createHttpServer, createLogger, type HttpServer, PLATFORM_ERRORS } from "@erp4/platform";
import { afterAll, beforeAll, expect, test } from "vitest";
import { SCHEDULES_ERRORS } from "../../contract/errors.ts";
import { harness, hourlyInput } from "../unit/fakes.ts";

const HOST = { host: "127.0.0.1:5401" };
const WRITE = { ...HOST, "x-client": "CLI" };
const errors = createErrorRegistry([...PLATFORM_ERRORS, ...JOBS_ERRORS, ...SCHEDULES_ERRORS]);
const h = harness();

let app: HttpServer;
beforeAll(async () => {
  const logger = createLogger({ level: "fatal", destination: new Writable({ write: (_c, _e, done) => done() }) });
  app = await createHttpServer({ logger, errors, openapi: { title: "t", version: "0" } });
  for (const route of h.routes) app.route(route);
  await app.ready();
});
afterAll(() => app.close());

const url = (path: string) => `/api/games/cards${path}`;

test("S3 validate_only answers { ok: true } and writes nothing; S3 creates with 201 and Location", async () => {
  const checked = await app.inject({
    method: "POST",
    url: url("/schedules?validate_only=true"),
    headers: WRITE,
    payload: hourlyInput(),
  });
  expect(checked.statusCode).toBe(200);
  expect(checked.json()).toEqual({ ok: true });
  expect(h.memory.schedules()).toEqual([]);

  const created = await app.inject({ method: "POST", url: url("/schedules"), headers: WRITE, payload: hourlyInput() });
  expect(created.statusCode).toBe(201);
  const body = created.json();
  expect(created.headers.location).toBe(`/api/games/cards/schedules/${body.id}`);
  expect(body).toMatchObject({ state: "ACTIVE", next_run_at: "2026-11-29T10:00:00.000Z", condition: null });
});

test("S3 refusals: 422 with the module codes and pointers; 400 for a malformed body; 404 for an unknown game", async () => {
  const internal = await app.inject({
    method: "POST",
    url: url("/schedules"),
    headers: WRITE,
    payload: hourlyInput({ job: { type: "cards.internal", params: {} } }),
  });
  expect(internal.statusCode).toBe(422);
  expect(internal.json()).toMatchObject({ code: "SCHEDULE_JOB_TYPE_NOT_SCHEDULABLE" });
  const params = await app.inject({
    method: "POST",
    url: url("/schedules"),
    headers: WRITE,
    payload: hourlyInput({ job: { type: "cards.draw", params: { count: "x" } } }),
  });
  expect(params.statusCode).toBe(422);
  expect(params.json()).toMatchObject({ code: "VALIDATION_FAILED", errors: [{ pointer: "/job/params/count" }] });
  const shape = await app.inject({
    method: "POST",
    url: url("/schedules"),
    headers: WRITE,
    payload: { ...hourlyInput(), rule: { kind: "RECURRING", cron: "0 * * * *" } },
  });
  expect(shape.statusCode).toBe(400);
  const game = await app.inject({
    method: "POST",
    url: "/api/games/nope/schedules",
    headers: WRITE,
    payload: hourlyInput(),
  });
  expect(game.statusCode).toBe(404);
});

test("S1, S2, S6, S8, S9, S11 and S7 answer with their statuses; refusals map to 409", async () => {
  const [schedule] = h.memory.schedules();
  if (schedule === undefined) throw new Error("no schedule");
  const one = url(`/schedules/${schedule.id}`);
  const list = await app.inject({ method: "GET", url: url("/schedules?state=ACTIVE&sort=-created_at"), headers: HOST });
  expect(list.statusCode).toBe(200);
  expect(list.json()).toMatchObject({ total: 1, page: 1, page_size: 50 });
  expect((await app.inject({ method: "GET", url: one, headers: HOST })).statusCode).toBe(200);
  expect((await app.inject({ method: "GET", url: url("/schedules/nope"), headers: HOST })).statusCode).toBe(404);

  const checked = await app.inject({
    method: "PUT",
    url: `${one}?validate_only=true`,
    headers: WRITE,
    payload: hourlyInput({ name: "改" }),
  });
  expect(checked.json()).toEqual({ ok: true });
  const replaced = await app.inject({ method: "PUT", url: one, headers: WRITE, payload: hourlyInput({ name: "改" }) });
  expect(replaced.statusCode).toBe(200);
  expect(replaced.json()).toMatchObject({ name: "改" });

  const resume = await app.inject({ method: "POST", url: `${one}:resume`, headers: WRITE });
  expect(resume.statusCode).toBe(409);
  expect(resume.json()).toMatchObject({ code: "SCHEDULE_NOT_PAUSED" });
  const paused = await app.inject({ method: "POST", url: `${one}:pause`, headers: WRITE });
  expect(paused.json()).toMatchObject({ state: "PAUSED", pause_reason: { reason: "MANUAL" } });
  expect((await app.inject({ method: "POST", url: `${one}:resume`, headers: WRITE })).statusCode).toBe(200);

  const runs = await app.inject({ method: "GET", url: `${one}/runs?outcome=SUBMITTED&sort=due_at`, headers: HOST });
  expect(runs.statusCode).toBe(200);
  expect(runs.json()).toMatchObject({ total: 0 });

  expect((await app.inject({ method: "DELETE", url: one, headers: WRITE })).statusCode).toBe(204);
  expect((await app.inject({ method: "GET", url: one, headers: HOST })).statusCode).toBe(404);
});

test("S10 answers 202 + Job + Location, a same-key replay 200 + Idempotency-Replayed; schedule: keys are refused", async () => {
  const created = await app.inject({ method: "POST", url: url("/schedules"), headers: WRITE, payload: hourlyInput() });
  const trigger = (key?: string) =>
    app.inject({
      method: "POST",
      url: url(`/schedules/${created.json().id}:trigger`),
      headers: key === undefined ? WRITE : { ...WRITE, "idempotency-key": key },
    });
  const first = await trigger("k-1");
  expect(first.statusCode).toBe(202);
  expect(first.headers.location).toBe(`/api/games/cards/jobs/${first.json().id}`);
  expect(first.json()).toMatchObject({ type: "cards.draw", source: "SCHEDULE" });
  const replay = await trigger("k-1");
  expect(replay.statusCode).toBe(200);
  expect(replay.headers["idempotency-replayed"]).toBe("true");
  expect(replay.json().id).toBe(first.json().id);
  const reserved = await trigger("schedule:x");
  expect(reserved.statusCode).toBe(400);
});
