// The item store over `items.items` and `items.item_sources` (raw SQL with the alias `i` for the judged item, so the
// condition compiler's EXISTS subqueries and the grading query's scope can refer to it). Ids that are not UUIDs name
// no item and never reach SQL.
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { type SQL, sql } from "drizzle-orm";
import type {
  ImageCandidateRow,
  ItemFilter,
  ItemRecord,
  ItemStore,
  OrderKey,
  SourceRecord,
} from "../application/ports.ts";
import { modelRenderStore } from "./model-render-store.ts";
import { allOf, arrayOf, gradedItems, type JudgedItem, sortKey, UNGRADED } from "./sql/conditions.ts";
import { withoutJit } from "./sql/jit.ts";
import { itemSources, items } from "./tables.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const wellFormed = (ids: readonly string[]) => [
  ...new Set(ids.filter((id) => UUID.test(id)).map((id) => id.toLowerCase())),
];

const I: JudgedItem = { id: sql.raw("i.id"), attributes: sql.raw("i.attributes") };

const COLUMNS = sql.raw(
  "i.id, i.game_id, i.product_id, i.attributes, i.content_sha256, i.content_size_bytes, i.media_type, i.report_sha256, " +
    "i.report_size_bytes, i.report_media_type, i.grade, i.recommended, i.producer_job_id, i.import_key, i.review_status, i.review_revision, i.review_note, i.review_tags, " +
    // ISO 8601 text: raw queries get timestamps as text, and this form parses everywhere.
    "to_json(i.created_at) #>> '{}' AS created_at, to_json(i.deleted_at) #>> '{}' AS deleted_at",
);

type Row = Record<string, unknown>;

function recordOf(row: Row): ItemRecord {
  return {
    id: row.id as string,
    review_status: row.review_status as NonNullable<ItemRecord["review_status"]>,
    review_revision: Number(row.review_revision),
    review_note: row.review_note as string | null,
    review_tags: row.review_tags as string[],
    game_id: row.game_id as string,
    product_id: row.product_id as string,
    attributes: row.attributes as Record<string, unknown>,
    content: {
      sha256: row.content_sha256 as string,
      size_bytes: Number(row.content_size_bytes),
      media_type: row.media_type as string,
    },
    report:
      row.report_sha256 === null
        ? null
        : {
            sha256: row.report_sha256 as string,
            size_bytes: Number(row.report_size_bytes),
            media_type: row.report_media_type as string,
          },
    grade: row.grade as string,
    recommended: row.recommended as boolean,
    producer_job_id: (row.producer_job_id as string | null) ?? null,
    import_key: (row.import_key as string | null) ?? null,
    created_at: new Date(row.created_at as string),
    deleted_at: row.deleted_at === null ? null : new Date(row.deleted_at as string),
  };
}

async function rows(tx: Tx, query: SQL): Promise<Row[]> {
  const result = await connOf(tx).db.execute(query);
  return result.rows as Row[];
}

/** `%`, `_` and `\` match literally (ILIKE … ESCAPE '\'). */
const likeLiteral = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

function whereOf(filter: ItemFilter): SQL {
  const parts: SQL[] = [sql`i.game_id = ${filter.game_id}`];
  if (filter.ids !== undefined) {
    const ids = wellFormed(filter.ids);
    parts.push(ids.length === 0 ? sql`false` : sql`i.id = ANY(${arrayOf(ids, "uuid")})`);
  }
  if (filter.review !== undefined) {
    const required = filter.review.required_products;
    if (filter.review.status === "INVENTORY") {
      if (required.length)
        parts.push(sql`(NOT (i.product_id = ANY(${arrayOf(required, "text")})) OR i.review_status = 'APPROVED')`);
    } else {
      parts.push(
        required.length
          ? sql`i.product_id = ANY(${arrayOf(required, "text")}) AND i.review_status = ${filter.review.status}`
          : sql`false`,
      );
    }
  }
  if (filter.product_id !== undefined) parts.push(sql`i.product_id = ${filter.product_id}`);
  if (filter.grades !== undefined) parts.push(sql`i.grade = ANY(${arrayOf(filter.grades, "text")})`);
  if (filter.recommended !== undefined) parts.push(sql`i.recommended = ${filter.recommended}`);
  if (filter.producer_job_ids !== undefined) {
    const ids = wellFormed(filter.producer_job_ids);
    parts.push(ids.length === 0 ? sql`false` : sql`i.producer_job_id = ANY(${arrayOf(ids, "uuid")})`);
  }
  if (filter.source_item_id !== undefined) {
    const [source] = wellFormed([filter.source_item_id]);
    parts.push(
      source === undefined
        ? sql`false`
        : sql`EXISTS (SELECT 1 FROM items.item_sources d WHERE d.item_id = i.id AND d.source_item_id = ${source}::uuid)`,
    );
  }
  if (filter.conditions.length > 0) parts.push(allOf(filter.conditions, I));
  if (filter.q !== undefined) {
    const title =
      filter.q.titles.length === 0
        ? sql`NULL::text`
        : sql`(CASE i.product_id ${sql.join(
            filter.q.titles.map(
              (t) => sql`WHEN ${t.product_id}::text THEN i.attributes ->> ${t.title_attribute}::text`,
            ),
            sql` `,
          )} END)`;
    const named = sql`${title} ILIKE ${`%${likeLiteral(filter.q.text)}%`} ESCAPE '\\'`;
    parts.push(
      filter.q.id_suffix
        ? sql`(${named} OR i.id::text ILIKE ${`%${likeLiteral(filter.q.text)}`} ESCAPE '\\')`
        : sql`COALESCE(${named}, false)`,
    );
  }
  if (filter.created_from !== undefined)
    parts.push(sql`i.created_at >= ${filter.created_from.toISOString()}::timestamptz`);
  if (filter.created_to !== undefined) parts.push(sql`i.created_at < ${filter.created_to.toISOString()}::timestamptz`);
  if (!filter.include_deleted) parts.push(sql`i.deleted_at IS NULL`);
  if (filter.exclude !== undefined) {
    const excluded = wellFormed(filter.exclude);
    if (excluded.length > 0) parts.push(sql`NOT (i.id = ANY(${arrayOf(excluded, "uuid")}))`);
  }
  return sql.join(parts, sql` AND `);
}

function orderKeySql(key: OrderKey): SQL {
  const direction = sql.raw(key.desc ? "DESC NULLS LAST" : "ASC NULLS LAST");
  switch (key.kind) {
    case "created_at":
      return sql`i.created_at ${direction}`;
    case "recommended":
      return sql`i.recommended ${direction}`;
    case "title":
      return sql`(CASE WHEN jsonb_typeof(i.attributes -> ${key.title_attribute}::text) = 'string' THEN i.attributes ->> ${key.title_attribute}::text END) ${direction}`;
    case "attribute":
      return sql`${sortKey(key.attribute, I.attributes)} ${direction}`;
    case "match":
      return sql`(CASE WHEN jsonb_typeof(i.attributes -> ${key.attribute}::text) = 'string' THEN i.attributes ->> ${key.attribute}::text = ${key.value}::text ELSE false END) DESC`;
    case "grade":
      // 阶梯高档在前，位置 1 最高：高档在前即位置升序；未分档、待分档不在阶梯里，取空排最后。
      return sql`(SELECT g.ord FROM items.grade_ladders l, jsonb_array_elements(l.grades) WITH ORDINALITY AS g(grade, ord)
                  WHERE l.game_id = i.game_id AND l.product_id = i.product_id AND g.grade ->> 'id' = i.grade)
                 ${sql.raw(key.desc ? "ASC NULLS LAST" : "DESC NULLS LAST")}`;
  }
}

function orderOf(order: readonly OrderKey[]): SQL {
  const keys = order.map(orderKeySql);
  // The tie-breaker (ADR-0024): UUIDv7 ids follow creation time, so they run the way created_at runs when it is sorted.
  const created = [...order].reverse().find((k) => k.kind === "created_at");
  keys.push(sql`i.id ${sql.raw(created === undefined || created.desc ? "DESC" : "ASC")}`);
  return sql.join(keys, sql`, `);
}

export function itemStore(): ItemStore {
  return {
    ...modelRenderStore(),
    async lockForReview(tx, gameId, id) {
      const found = await rows(
        tx,
        sql`SELECT ${COLUMNS} FROM items.items i WHERE i.game_id = ${gameId} AND i.id = ${id}::uuid FOR UPDATE`,
      );
      return found[0] === undefined ? undefined : recordOf(found[0]);
    },
    async saveReview(tx, gameId, id, review) {
      await connOf(tx).db.execute(
        sql`UPDATE items.items SET review_status = ${review.status}, review_revision = ${review.revision}, review_note = ${review.note}, review_tags = ${JSON.stringify(review.tags)}::jsonb WHERE game_id = ${gameId} AND id = ${id}::uuid`,
      );
    },
    async findLive(tx, gameId, ids) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return new Map();
      const found = await rows(
        tx,
        sql`SELECT id, product_id FROM items.items
            WHERE game_id = ${gameId} AND id = ANY(${arrayOf(wanted, "uuid")}) AND deleted_at IS NULL`,
      );
      return new Map(found.map((r) => [r.id as string, { product_id: r.product_id as string }]));
    },

    async lockAlive(tx, gameId, ids) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return [];
      const found = await rows(
        tx,
        sql`SELECT id, product_id FROM items.items
            WHERE game_id = ${gameId} AND id = ANY(${arrayOf(wanted, "uuid")}) AND deleted_at IS NULL
            ORDER BY id FOR SHARE`,
      );
      return found.map((r) => ({ id: r.id as string, product_id: r.product_id as string }));
    },

    async lockForRanking(tx, gameId, ids) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return [];
      const found = await rows(
        tx,
        sql`SELECT id, attributes FROM items.items
            WHERE game_id = ${gameId} AND id = ANY(${arrayOf(wanted, "uuid")}) AND deleted_at IS NULL
            ORDER BY id FOR NO KEY UPDATE`,
      );
      return found.map((r) => ({ id: r.id as string, attributes: r.attributes as Record<string, unknown> }));
    },

    async markRecommended(tx, gameId, ids) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return;
      await rows(
        tx,
        sql`UPDATE items.items SET recommended = true
            WHERE game_id = ${gameId} AND id = ANY(${arrayOf(wanted, "uuid")}) RETURNING id`,
      );
    },

    async insert(tx, newRows, links) {
      const { db } = connOf(tx);
      if (newRows.length === 0) return;
      await db.insert(items).values(
        newRows.map((row) => ({
          id: row.id,
          game_id: row.game_id,
          product_id: row.product_id,
          attributes: row.attributes,
          content_sha256: row.content.sha256,
          content_size_bytes: row.content.size_bytes,
          media_type: row.content.media_type,
          report_sha256: row.report?.sha256 ?? null,
          report_size_bytes: row.report?.size_bytes ?? null,
          report_media_type: row.report?.media_type ?? null,
          grade: UNGRADED,
          recommended: row.recommended,
          review_status: row.review_status,
          producer_job_id: row.producer_job_id,
          import_key: row.import_key,
          created_at: sql`now()`,
        })),
      );
      if (links.length > 0)
        await db.insert(itemSources).values(
          links.map((l) => ({
            item_id: l.item_id,
            role: l.role,
            position: l.position,
            source_item_id: l.source_item_id,
          })),
        );
    },

    async grade(tx, ids, grades) {
      if (ids.length === 0) return new Map();
      if (grades.length === 0) return new Map(ids.map((id) => [id, UNGRADED]));
      const graded = await withoutJit(tx, () =>
        rows(
          tx,
          sql`UPDATE items.items u SET grade = g.grade
              FROM (${gradedItems(grades, sql`i.id = ANY(${arrayOf(wellFormed(ids), "uuid")})`)}) g
              WHERE u.id = g.id RETURNING u.id, u.grade`,
        ),
      );
      return new Map(graded.map((r) => [r.id as string, r.grade as string]));
    },

    async regradeProduct(tx, gameId, productId, grades) {
      const result = await withoutJit(tx, () =>
        connOf(tx).db.execute(
          sql`UPDATE items.items u SET grade = g.grade
              FROM (${gradedItems(grades, sql`i.game_id = ${gameId} AND i.product_id = ${productId}`)}) g
              WHERE u.id = g.id`,
        ),
      );
      return result.rowCount ?? 0;
    },

    async match(tx, gameId, ids, grades, target) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return new Map();
      const judged = await withoutJit(tx, () =>
        rows(
          tx,
          sql`SELECT g.id, g.grade = ${target}::text AS matched
              FROM (${gradedItems(grades, sql`i.game_id = ${gameId} AND i.id = ANY(${arrayOf(wanted, "uuid")})`)}) g`,
        ),
      );
      return new Map(judged.map((r) => [r.id as string, r.matched as boolean]));
    },

    async records(tx, gameId, ids) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return [];
      const found = await rows(
        tx,
        sql`SELECT ${COLUMNS} FROM items.items i WHERE i.game_id = ${gameId} AND i.id = ANY(${arrayOf(wanted, "uuid")})`,
      );
      return found.map(recordOf);
    },

    async lockImportKey(tx, gameId, importKey) {
      await connOf(tx).db.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`items.import:${gameId}:${importKey}`}, 0))`,
      );
    },

    async byImportKey(tx, gameId, importKey) {
      const [row] = await rows(
        tx,
        sql`SELECT ${COLUMNS} FROM items.items i WHERE i.game_id = ${gameId} AND i.import_key = ${importKey}`,
      );
      return row === undefined ? undefined : recordOf(row);
    },

    async sourcesOf(tx, ids) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return [];
      const found = await rows(
        tx,
        sql`SELECT item_id, role, position, source_item_id FROM items.item_sources
            WHERE item_id = ANY(${arrayOf(wanted, "uuid")}) ORDER BY item_id, role, position`,
      );
      return found as unknown as SourceRecord[];
    },

    async lineage(tx, id) {
      const found = await rows(
        tx,
        sql`WITH RECURSIVE chain(item_id) AS (
              SELECT ${id}::uuid
              UNION
              SELECT s.source_item_id FROM items.item_sources s JOIN chain c ON s.item_id = c.item_id
            )
            SELECT s.item_id, s.role, s.position, s.source_item_id FROM items.item_sources s
            WHERE s.item_id IN (SELECT item_id FROM chain) ORDER BY s.item_id, s.role, s.position`,
      );
      return found as unknown as SourceRecord[];
    },

    async search(tx, plan) {
      const where = whereOf(plan.filter);
      const [page, counted] = [
        await rows(
          tx,
          sql`SELECT ${COLUMNS} FROM items.items i WHERE ${where}
              ORDER BY ${orderOf(plan.order)} LIMIT ${plan.limit} OFFSET ${plan.offset}`,
        ),
        await rows(tx, sql`SELECT count(*)::int AS n FROM items.items i WHERE ${where}`),
      ];
      return { rows: page.map(recordOf), total: (counted[0]?.n as number | undefined) ?? 0 };
    },

    async pick(tx, filter, order, limit) {
      if (limit <= 0) return [];
      const found = await rows(
        tx,
        sql`SELECT ${COLUMNS} FROM items.items i WHERE ${whereOf(filter)} ORDER BY ${orderOf(order)} LIMIT ${limit}`,
      );
      return found.map(recordOf);
    },

    async pickDistinctSource(tx, filter, order, limit, role, latestByContent) {
      // 先排除有更新证据的记录。新证据不满足条件或缺读数时，不允许从同组挑一个更有利的旧值。
      const current =
        latestByContent === undefined
          ? sql`true`
          : sql`NOT EXISTS (
        SELECT 1 FROM items.items newer
        WHERE newer.game_id=i.game_id AND newer.product_id=i.product_id AND newer.deleted_at IS NULL
        AND newer.content_sha256=i.content_sha256 AND (newer.created_at,newer.id)>(i.created_at,i.id)
        AND ${sql.join(
          latestByContent.map(
            (key) => sql`(newer.attributes -> ${key}::text) IS NOT DISTINCT FROM (i.attributes -> ${key}::text)`,
          ),
          sql` AND `,
        )}
      )`;
      if (limit <= 0) return [];
      const excluded = wellFormed(filter.exclude ?? []);
      const unused =
        excluded.length === 0
          ? sql`true`
          : sql`NOT EXISTS (
        SELECT 1 FROM items.item_sources held
        WHERE held.item_id = ANY(${arrayOf(excluded, "uuid")})
          AND held.role = ${role} AND held.source_item_id = origin.source_item_id
      )`;
      const found = await rows(
        tx,
        sql`
        WITH candidates AS (
          SELECT i.*, origin.source_item_id,
                 ROW_NUMBER() OVER (PARTITION BY origin.source_item_id ORDER BY ${orderOf(order)}) AS source_rank
          FROM items.items i
          JOIN items.item_sources origin ON origin.item_id = i.id AND origin.role = ${role} AND origin.position = 0
          WHERE ${whereOf(filter)} AND ${unused} AND ${current}
        )
        SELECT ${COLUMNS}, i.source_item_id FROM candidates i
        WHERE source_rank = 1 ORDER BY ${orderOf(order)} LIMIT ${limit}
      `,
      );
      return found.map((r) => ({ ...recordOf(r), source_item_id: r.source_item_id as string }));
    },

    async count(tx, filter, groupBy) {
      const column = sql.raw(groupBy === "PRODUCT" ? "i.product_id" : "i.grade");
      const found = await rows(
        tx,
        sql`SELECT ${column} AS key, count(*)::int AS count FROM items.items i WHERE ${whereOf(filter)}
            GROUP BY ${column} ORDER BY ${column}`,
      );
      return found.map((r) => ({ key: r.key as string, count: r.count as number }));
    },

    async imageCandidates(tx, roots) {
      const wanted = wellFormed(roots);
      if (wanted.length === 0) return [];
      const found = await rows(
        tx,
        sql`WITH RECURSIVE walk(root, node, hops) AS (
              SELECT i.id, i.id, '[]'::jsonb FROM items.items i WHERE i.id = ANY(${arrayOf(wanted, "uuid")})
              UNION ALL
              SELECT w.root, s.source_item_id,
                     w.hops || jsonb_build_array(jsonb_build_object('product_id', n.product_id, 'role', s.role, 'position', s.position))
              FROM walk w
              JOIN items.items n ON n.id = w.node AND n.media_type NOT LIKE 'image/%'
              JOIN items.item_sources s ON s.item_id = n.id
            )
            SELECT w.root, w.node AS item_id, w.hops FROM walk w
            JOIN items.items x ON x.id = w.node WHERE x.media_type LIKE 'image/%'`,
      );
      return found as unknown as ImageCandidateRow[];
    },

    async bakeOutputs(tx, game, ids) {
      const wanted = wellFormed(ids);
      if (!wanted.length) return [];
      const found = await rows(
        tx,
        sql`SELECT i.id AS item,r.model_id AS model,r.id AS bake,
          r.recipe->>'source_sha256' AS source,r.content_sha256 AS sha256,r.recipe->'delivery' AS details
        FROM items.model_renders r JOIN items.items i ON i.id::text=r.recipe->>'original_item_id'
        JOIN items.items m ON m.id=r.model_id AND m.game_id=i.game_id AND m.content_sha256=r.model_sha256
        WHERE r.recipe->>'purpose'='BAKE' AND r.recipe ? 'delivery' AND i.content_sha256=r.content_sha256
          AND i.game_id=${game} AND i.id=ANY(${arrayOf(wanted, "uuid")})`,
      );
      return found.map(({ item, ...rest }) => ({ item: item as string, output: { ...rest, item } }));
    },
    async bakedOriginals(tx, ids) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return [];
      const found = await rows(
        tx,
        sql`SELECT DISTINCT model_id, recipe->>'original_item_id' AS item_id
        FROM items.model_renders WHERE model_id = ANY(${arrayOf(wanted, "uuid")})
        AND recipe->>'purpose'='BAKE' AND recipe->>'original_item_id' IS NOT NULL`,
      );
      return found.map((r) => ({ model_id: r.model_id as string, item_id: r.item_id as string }));
    },

    async withLiveDerived(tx, ids) {
      const wanted = wellFormed(ids);
      if (wanted.length === 0) return new Set();
      const found = await rows(
        tx,
        sql`SELECT DISTINCT s.source_item_id AS id FROM items.item_sources s
            JOIN items.items d ON d.id = s.item_id AND d.deleted_at IS NULL
            WHERE s.source_item_id = ANY(${arrayOf(wanted, "uuid")})`,
      );
      return new Set(found.map((r) => r.id as string));
    },
  };
}
