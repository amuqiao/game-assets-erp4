// 模型与图同模块，图片摘要与普通件共用账本。
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { sql } from "drizzle-orm";
import type { ModelRender, ModelRenderStore, RenderPreset } from "../contract/model-renders.ts";
import { arrayOf } from "./sql/conditions.ts";

const valid = (ids: readonly string[]) => ids.filter((id) => /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id));
const of = (row: Record<string, unknown>): ModelRender => ({
  id: row.id as string,
  model_id: row.model_id as string,
  name: row.name as string,
  recipe: row.recipe as ModelRender["recipe"],
  model_sha256: row.model_sha256 as string,
  image_id: row.image_id as string,
  content: {
    sha256: row.content_sha256 as string,
    size_bytes: Number(row.content_size_bytes),
    media_type: "image/png",
  },
  created_at: new Date(row.created_at as string).toISOString(),
});
async function rows(tx: Tx, query: ReturnType<typeof sql>) {
  return (await connOf(tx).db.execute(query)).rows as Record<string, unknown>[];
}
export function modelRenderStore(): ModelRenderStore {
  return {
    async findBake(tx, game, r) {
      const [match] = await rows(
        tx,
        sql`SELECT r.* FROM items.model_renders r JOIN items.items i ON i.id=r.model_id
        WHERE i.game_id=${game} AND r.model_id=${r.model_id}::uuid AND r.image_id=${r.image_id}
        AND r.content_sha256=${r.content.sha256}
        AND (r.recipe - 'original_item_id') = (${JSON.stringify(r.recipe)}::jsonb - 'original_item_id')`,
      );
      return match && of(match);
    },
    async rendersByIds(tx, game, ids) {
      const list = valid(ids);
      if (!list.length) return [];
      return (
        await rows(
          tx,
          sql`SELECT r.* FROM items.model_renders r JOIN items.items i ON i.id=r.model_id WHERE i.game_id=${game} AND r.id=ANY(${arrayOf(list, "uuid")}) ORDER BY r.id`,
        )
      ).map(of);
    },
    async modelRenders(tx, game, model, page, size) {
      const found = await rows(
        tx,
        sql`SELECT r.* FROM items.model_renders r JOIN items.items i ON i.id=r.model_id WHERE i.game_id=${game} AND r.model_id=${model}::uuid ORDER BY r.created_at DESC,r.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`,
      );
      const [count] = await rows(
        tx,
        sql`SELECT count(*)::int AS total FROM items.model_renders r JOIN items.items i ON i.id=r.model_id WHERE i.game_id=${game} AND r.model_id=${model}::uuid`,
      );
      const covers = await this.renderCovers(tx, game, [model]);
      return { items: found.map(of), total: Number(count?.total ?? 0), cover_id: covers.get(model) ?? null };
    },
    async renderCovers(tx, game, ids, mode = "MANUAL") {
      const list = valid(ids);
      if (!list.length) return new Map();
      const found = await rows(
        tx,
        // 手选状态与有效缩略图分离。同一用途的后续试图不能导致列表反复换图。
        sql`SELECT DISTINCT ON (r.model_id) r.model_id,r.id
          FROM items.model_renders r JOIN items.items i ON i.id=r.model_id AND i.content_sha256=r.model_sha256
          WHERE i.game_id=${game} AND r.model_id=ANY(${arrayOf(list, "uuid")})
            AND (r.is_cover OR ${mode === "THUMBNAIL"})
          ORDER BY r.model_id,r.is_cover DESC,
            CASE r.recipe->>'purpose' WHEN 'BAKE' THEN 0 WHEN 'RENDER' THEN 1 ELSE 2 END,
            r.created_at,r.id`,
      );
      return new Map(found.map((r) => [r.model_id as string, r.id as string]));
    },
    async insertRender(tx, _game, r) {
      await rows(
        tx,
        sql`INSERT INTO items.model_renders(id,model_id,name,recipe,model_sha256,image_id,content_sha256,content_size_bytes,created_at) VALUES (${r.id}::uuid,${r.model_id}::uuid,${r.name},${JSON.stringify(r.recipe)}::jsonb,${r.model_sha256},${r.image_id},${r.content.sha256},${r.content.size_bytes},${r.created_at}::timestamptz)`,
      );
    },
    async setRenderCover(tx, _game, model, id) {
      await rows(tx, sql`UPDATE items.model_renders SET is_cover=false WHERE model_id=${model}::uuid AND is_cover`);
      if (id !== null)
        await rows(
          tx,
          sql`UPDATE items.model_renders SET is_cover=true WHERE model_id=${model}::uuid AND id=${id}::uuid`,
        );
    },
    async renderDigests(tx, ids) {
      const list = valid(ids);
      if (!list.length) return [];
      return (
        await rows(
          tx,
          sql`SELECT DISTINCT content_sha256 FROM items.model_renders WHERE model_id=ANY(${arrayOf(list, "uuid")})`,
        )
      ).map((r) => r.content_sha256 as string);
    },
    async renderPresets(tx, game, lock) {
      if (lock)
        await rows(
          tx,
          sql`INSERT INTO items.render_presets(game_id,presets,revision) VALUES (${game},'[]'::jsonb,0) ON CONFLICT DO NOTHING`,
        );
      const [r] = await rows(
        tx,
        sql`SELECT presets,revision FROM items.render_presets WHERE game_id=${game} ${lock ? sql`FOR UPDATE` : sql``}`,
      );
      return { presets: (r?.presets ?? []) as RenderPreset[], revision: Number(r?.revision ?? 0) };
    },
    async replaceRenderPresets(tx, game, presets, revision) {
      await rows(
        tx,
        sql`UPDATE items.render_presets SET presets=${JSON.stringify(presets)}::jsonb,revision=${revision} WHERE game_id=${game}`,
      );
    },
  };
}
