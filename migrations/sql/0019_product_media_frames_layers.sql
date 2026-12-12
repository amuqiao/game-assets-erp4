-- ADR-0042 §12（M11 阶段 2a+）：产品投影的 `media.frames` 加 `layers`（层按行叠放的层名属性）与 `anchors`（锚点属性）。
-- 已登记且声明了 `media.frames` 的快照补上缺省值 null（已声明的产品启动同步时会整份刷新；这里主要补已停用产品的最后一份声明）。
UPDATE "games"."products"
SET "declaration" = jsonb_set(
  "declaration",
  '{media,frames}',
  jsonb_build_object('layers', 'null'::jsonb, 'anchors', 'null'::jsonb) || ("declaration" -> 'media' -> 'frames')
)
WHERE jsonb_typeof("declaration" -> 'media' -> 'frames') = 'object';
