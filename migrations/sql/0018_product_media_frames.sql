-- ADR-0042 §12（M11 阶段 2a）：产品投影新增 `media.frames`（横条原件的帧数与状态名取自哪个属性）。已登记的声明快照
-- 补上缺省值 null（已声明的产品启动同步时会整份刷新；这里主要补已停用产品留下的最后一份声明）。
UPDATE "games"."products"
SET "declaration" = jsonb_set(
  "declaration",
  '{media}',
  ("declaration" -> 'media') || jsonb_build_object('frames', COALESCE("declaration" -> 'media' -> 'frames', 'null'::jsonb))
);
