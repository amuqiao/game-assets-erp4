-- 从历史已发布凭据一次性补齐烘焙产品输出。保留原册、清单和修订，冲突中止事务。
CREATE TEMP TABLE bake_backfill ON COMMIT DROP AS
SELECT DISTINCT a.game_id, c.product_id, c.item_id, s.spec->'model_image' AS proof
FROM albums.albums a JOIN albums.slots s ON s.album_id=a.id
JOIN albums.cells c ON c.slot_id=s.id AND c.album_id=a.id
WHERE a.game_id='bead-bus2' AND a.state='PUBLISHED' AND s.spec ? 'model_image';
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT item_id FROM bake_backfill GROUP BY item_id HAVING count(*)>1)
    OR EXISTS (
      SELECT 1 FROM bake_backfill b
      WHERE NOT EXISTS (
        SELECT 1 FROM items.model_renders r
        JOIN items.items m ON m.id=r.model_id AND m.game_id=b.game_id AND m.content_sha256=r.model_sha256
        JOIN items.items i ON i.id=b.item_id AND i.game_id=b.game_id AND i.product_id=b.product_id
        WHERE r.id::text=b.proof->>'bake' AND r.model_id::text=b.proof->>'model'
          AND r.recipe->>'purpose'='BAKE' AND r.recipe->>'source_sha256'=b.proof->>'source'
          AND r.recipe->>'original_item_id'=i.id::text AND i.id::text=b.proof->>'item'
          AND i.product_id=b.proof->>'product' AND i.attributes->>'target_slot'=b.proof->>'slot'
          AND r.content_sha256=i.content_sha256 AND i.content_sha256=b.proof->>'sha256'
          AND jsonb_typeof(b.proof->'details')='object'
      )
    ) THEN RAISE EXCEPTION 'Conflicting or unverified model output'; END IF;
END $$;
--> statement-breakpoint
UPDATE items.model_renders r
SET recipe=r.recipe || jsonb_build_object('delivery',b.proof->'details')
FROM bake_backfill b WHERE r.id::text=b.proof->>'bake';
