// The schedule store over `schedules.schedules` and `schedules.runs` (raw SQL through the transaction's pg client,
// arrays passed as array parameters, JSON as jsonb text). Ids that are not UUIDs name nothing and never reach SQL.
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import type {
  ListPlan,
  RunListFilter,
  RunRecord,
  ScheduleChange,
  ScheduleListFilter,
  ScheduleRecord,
  ScheduleStore,
  StockCondition,
} from "../application/ports.ts";
import { FAILURE_WINDOW } from "../application/ports.ts";
import type { ScheduleOrigin, SchedulePauseReason, ScheduleRunOutcome, ScheduleState } from "../contract/schemas.ts";
import type { RuleValue } from "../domain/rule.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (id: string) => UUID.test(id);
const wellFormed = (ids: readonly string[]) => [...new Set(ids.filter(isUuid).map((id) => id.toLowerCase()))];

type Row = Record<string, unknown>;

async function query(tx: Tx, text: string, values: readonly unknown[] = []): Promise<Row[]> {
  const result = await connOf(tx).client.query(text, values as unknown[]);
  return result.rows as Row[];
}

const COLUMNS = `s.id, s.game_id, s.origin, s.owner, s.key, s.name, s.rule_kind, s.run_at, s.cron, s.timezone,
  s.job_type, s.job_params, s.condition, s.state, s.pause_reason, s.pause_detail, s.next_run_at, s.counted_from,
  s.last_round_at, s.last_success_at, s.last_job_id, s.created_at, s.updated_at`;

const RUN_COLUMNS =
  "r.id, r.schedule_id, r.due_at, r.outcome, r.manual, r.job_id, r.detail, r.created_at, r.settled_at, r.job_state";

const dateOrNull = (value: unknown) => (value === null ? null : (value as Date));

function ruleOf(row: Row): RuleValue {
  if (row.rule_kind === "ONCE") return { kind: "ONCE", at: row.run_at as Date };
  return { kind: "RECURRING", cron: row.cron as string, timezone: row.timezone as string };
}

function scheduleOf(row: Row): ScheduleRecord {
  return {
    id: row.id as string,
    game_id: (row.game_id as string | null) ?? null,
    origin: row.origin as ScheduleOrigin,
    owner: (row.owner as string | null) ?? null,
    key: (row.key as string | null) ?? null,
    name: row.name as string,
    rule: ruleOf(row),
    job: { type: row.job_type as string, params: row.job_params as Record<string, unknown> },
    condition: (row.condition as StockCondition | null) ?? null,
    state: row.state as ScheduleState,
    pause_reason: (row.pause_reason as SchedulePauseReason | null) ?? null,
    pause_detail: (row.pause_detail as string | null) ?? null,
    next_run_at: dateOrNull(row.next_run_at),
    counted_from: row.counted_from as Date,
    last_round_at: dateOrNull(row.last_round_at),
    last_success_at: dateOrNull(row.last_success_at),
    last_job_id: (row.last_job_id as string | null) ?? null,
    created_at: row.created_at as Date,
    updated_at: row.updated_at as Date,
  };
}

function runOf(row: Row): RunRecord {
  return {
    id: row.id as string,
    schedule_id: row.schedule_id as string,
    due_at: row.due_at as Date,
    outcome: row.outcome as ScheduleRunOutcome,
    manual: row.manual as boolean,
    job_id: (row.job_id as string | null) ?? null,
    detail: (row.detail as string | null) ?? null,
    created_at: row.created_at as Date,
    settled_at: dateOrNull(row.settled_at),
    job_state: (row.job_state as string | null) ?? null,
  };
}

/** The rule's columns: `ONCE` has only `run_at`, `RECURRING` only `cron` + `timezone` (CHECK schedules_rule). */
function ruleColumns(rule: RuleValue) {
  return rule.kind === "ONCE"
    ? { rule_kind: "ONCE", run_at: rule.at, cron: null, timezone: null }
    : { rule_kind: "RECURRING", run_at: null, cron: rule.cron, timezone: rule.timezone };
}

/** Column values of a change (the rule and the Job expand to their columns). */
function changeColumns(change: ScheduleChange): Record<string, unknown> {
  const columns: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(change)) {
    if (value === undefined) continue;
    if (key === "rule") Object.assign(columns, ruleColumns(value as RuleValue));
    else if (key === "job") {
      const job = value as ScheduleRecord["job"];
      columns.job_type = job.type;
      columns.job_params = JSON.stringify(job.params);
    } else if (key === "condition") columns.condition = value === null ? null : JSON.stringify(value);
    else columns[key] = value;
  }
  return columns;
}

const JSON_COLUMNS = new Set(["job_params", "condition"]);

function listOrder(sort: readonly string[]): string {
  const columns: Record<string, string> = { next_run_at: "s.next_run_at", created_at: "s.created_at", name: "s.name" };
  const keys = sort.map((value) => {
    const desc = value.startsWith("-");
    const column = columns[desc ? value.slice(1) : value];
    if (column === undefined) throw new Error(`Unknown schedule sort ${value}`);
    return `${column} ${desc ? "DESC" : "ASC"} NULLS LAST`;
  });
  return [...keys, "s.id DESC"].join(", ");
}

function runOrder(sort: readonly string[]): string {
  const keys = sort.map((value) => {
    if (value === "due_at") return "r.due_at ASC";
    if (value === "-due_at") return "r.due_at DESC";
    throw new Error(`Unknown schedule run sort ${value}`);
  });
  return [...keys, "r.id DESC"].join(", ");
}

const likeLiteral = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/** The game's schedule or a platform-level one. */
const OF_GAME = "s.id = $1 AND (s.game_id = $2 OR s.game_id IS NULL)";

export function scheduleStore(): ScheduleStore {
  const insertValues = (record: ScheduleRecord) => {
    const rule = ruleColumns(record.rule);
    return [
      record.id,
      record.game_id,
      record.origin,
      record.owner,
      record.key,
      record.name,
      rule.rule_kind,
      rule.run_at,
      rule.cron,
      rule.timezone,
      record.job.type,
      JSON.stringify(record.job.params),
      record.condition === null ? null : JSON.stringify(record.condition),
      record.state,
      record.pause_reason,
      record.pause_detail,
      record.next_run_at,
      record.counted_from,
      record.last_round_at,
      record.last_success_at,
      record.last_job_id,
      record.created_at,
      record.updated_at,
    ];
  };
  const INSERT = `INSERT INTO schedules.schedules (id, game_id, origin, owner, key, name, rule_kind, run_at, cron,
      timezone, job_type, job_params, condition, state, pause_reason, pause_detail, next_run_at, counted_from,
      last_round_at, last_success_at, last_job_id, created_at, updated_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13::jsonb, $14, $15, $16, $17, $18, $19, $20,
      $21, $22, $23)`;

  return {
    async find(tx, gameId, id) {
      if (!isUuid(id)) return undefined;
      const [row] = await query(tx, `SELECT ${COLUMNS} FROM schedules.schedules s WHERE ${OF_GAME}`, [id, gameId]);
      return row === undefined ? undefined : scheduleOf(row);
    },

    async lock(tx, gameId, id) {
      if (!isUuid(id)) return undefined;
      const [row] = await query(tx, `SELECT ${COLUMNS} FROM schedules.schedules s WHERE ${OF_GAME} FOR UPDATE`, [
        id,
        gameId,
      ]);
      return row === undefined ? undefined : scheduleOf(row);
    },

    async get(tx, id) {
      if (!isUuid(id)) return undefined;
      const [row] = await query(tx, `SELECT ${COLUMNS} FROM schedules.schedules s WHERE s.id = $1`, [id]);
      return row === undefined ? undefined : scheduleOf(row);
    },

    async lockDue(tx, now, limit) {
      const rows = await query(
        tx,
        `SELECT id FROM schedules.schedules WHERE state = 'ACTIVE' AND next_run_at <= $1
         ORDER BY next_run_at, id FOR UPDATE SKIP LOCKED LIMIT $2`,
        [now, limit],
      );
      return rows.map((r) => r.id as string);
    },

    async insert(tx, record) {
      await query(tx, INSERT, insertValues(record));
    },

    async insertSystem(tx, record) {
      const rows = await query(
        tx,
        `${INSERT} ON CONFLICT ((coalesce(game_id, '')), owner, key) WHERE origin = 'SYSTEM' DO NOTHING RETURNING id`,
        insertValues(record),
      );
      return rows.length === 1;
    },

    async update(tx, id, change) {
      const columns = Object.entries(changeColumns(change));
      const sets = columns.map(([column], i) => `${column} = $${i + 2}${JSON_COLUMNS.has(column) ? "::jsonb" : ""}`);
      const [row] = await query(
        tx,
        `UPDATE schedules.schedules s SET ${sets.join(", ")} WHERE s.id = $1 RETURNING ${COLUMNS}`,
        [id, ...columns.map(([, value]) => value)],
      );
      if (row === undefined) throw new Error(`Schedule ${id} vanished during an update`);
      return scheduleOf(row);
    },

    async remove(tx, id) {
      await query(tx, "DELETE FROM schedules.schedules WHERE id = $1", [id]);
    },

    async list(tx, plan: ListPlan<ScheduleListFilter>) {
      const f = plan.filter;
      const values: unknown[] = [];
      const where: string[] = [];
      const add = (clause: (n: number) => string, value: unknown) => {
        values.push(value);
        where.push(clause(values.length));
      };
      if (f.game_id === null) where.push("s.game_id IS NULL");
      else add((n) => `s.game_id = $${n}`, f.game_id);
      add((n) => `s.state = ANY($${n}::text[])`, f.states);
      if (f.origins !== undefined) add((n) => `s.origin = ANY($${n}::text[])`, f.origins);
      if (f.job_types !== undefined) add((n) => `s.job_type = ANY($${n}::text[])`, f.job_types);
      if (f.q !== undefined) add((n) => `s.name ILIKE $${n} ESCAPE '\\'`, `%${likeLiteral(f.q)}%`);
      const from = `FROM schedules.schedules s WHERE ${where.join(" AND ")}`;
      const page = await query(
        tx,
        `SELECT ${COLUMNS} ${from} ORDER BY ${listOrder(plan.sort)} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, plan.limit, plan.offset],
      );
      const [counted] = await query(tx, `SELECT count(*)::int AS n ${from}`, values);
      return { rows: page.map(scheduleOf), total: (counted?.n as number | undefined) ?? 0 };
    },

    async ofGame(tx, gameId) {
      const rows = await query(
        tx,
        `SELECT ${COLUMNS} FROM schedules.schedules s WHERE s.game_id = $1 ORDER BY s.created_at, s.id`,
        [gameId],
      );
      return rows.map(scheduleOf);
    },

    async lockSystem(tx) {
      const rows = await query(
        tx,
        `SELECT ${COLUMNS} FROM schedules.schedules s WHERE s.origin = 'SYSTEM' ORDER BY s.id FOR UPDATE`,
      );
      return rows.map(scheduleOf);
    },

    async insertRun(tx, run) {
      await query(
        tx,
        `INSERT INTO schedules.runs (id, schedule_id, due_at, outcome, manual, job_id, detail, created_at, settled_at,
           job_state) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          run.id,
          run.schedule_id,
          run.due_at,
          run.outcome,
          run.manual,
          run.job_id,
          run.detail,
          run.created_at,
          run.settled_at,
          run.job_state,
        ],
      );
    },

    async unsettledRuns(tx, scheduleId) {
      const rows = await query(
        tx,
        `SELECT ${RUN_COLUMNS} FROM schedules.runs r
         WHERE r.schedule_id = $1 AND r.job_id IS NOT NULL AND r.settled_at IS NULL ORDER BY r.created_at, r.id`,
        [scheduleId],
      );
      return rows.map(runOf);
    },

    async settleRuns(tx, settled) {
      if (settled.length === 0) return;
      await query(
        tx,
        `UPDATE schedules.runs r SET settled_at = v.settled_at, job_state = v.job_state
         FROM unnest($1::uuid[], $2::timestamptz[], $3::text[]) AS v(id, settled_at, job_state)
         WHERE r.id = v.id AND r.settled_at IS NULL`,
        [settled.map((s) => s.id), settled.map((s) => s.settled_at), settled.map((s) => s.job_state)],
      );
    },

    async lastRuns(tx, scheduleIds) {
      const ids = wellFormed(scheduleIds);
      if (ids.length === 0) return new Map();
      const rows = await query(
        tx,
        `SELECT DISTINCT ON (r.schedule_id) ${RUN_COLUMNS} FROM schedules.runs r
         WHERE r.schedule_id = ANY($1::uuid[]) ORDER BY r.schedule_id, r.created_at DESC, r.id DESC`,
        [ids],
      );
      return new Map(rows.map((r) => [r.schedule_id as string, runOf(r)]));
    },

    async countedRuns(tx, scheduleIds) {
      const ids = wellFormed(scheduleIds);
      if (ids.length === 0) return new Map();
      const rows = await query(
        tx,
        `SELECT ${RUN_COLUMNS} FROM schedules.schedules s
         CROSS JOIN LATERAL (
           SELECT * FROM schedules.runs r
           WHERE r.schedule_id = s.id AND NOT r.manual AND r.created_at >= s.counted_from
             AND (r.outcome = 'REJECTED' OR r.settled_at IS NOT NULL)
           ORDER BY r.due_at DESC, r.id DESC LIMIT $2
         ) r
         WHERE s.id = ANY($1::uuid[]) ORDER BY r.schedule_id, r.due_at DESC, r.id DESC`,
        [ids, FAILURE_WINDOW],
      );
      const byId = new Map<string, RunRecord[]>();
      for (const row of rows) {
        const run = runOf(row);
        byId.set(run.schedule_id, [...(byId.get(run.schedule_id) ?? []), run]);
      }
      return byId;
    },

    async listRuns(tx, plan: ListPlan<RunListFilter>) {
      const f = plan.filter;
      const values: unknown[] = [f.schedule_id];
      const where = ["r.schedule_id = $1"];
      const add = (clause: (n: number) => string, value: unknown) => {
        values.push(value);
        where.push(clause(values.length));
      };
      if (f.outcomes !== undefined) add((n) => `r.outcome = ANY($${n}::text[])`, f.outcomes);
      if (f.due_at_from !== undefined) add((n) => `r.due_at >= $${n}`, f.due_at_from);
      if (f.due_at_to !== undefined) add((n) => `r.due_at < $${n}`, f.due_at_to);
      const from = `FROM schedules.runs r WHERE ${where.join(" AND ")}`;
      const page = await query(
        tx,
        `SELECT ${RUN_COLUMNS} ${from} ORDER BY ${runOrder(plan.sort)} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, plan.limit, plan.offset],
      );
      const [counted] = await query(tx, `SELECT count(*)::int AS n ${from}`, values);
      return { rows: page.map(runOf), total: (counted?.n as number | undefined) ?? 0 };
    },
  };
}
