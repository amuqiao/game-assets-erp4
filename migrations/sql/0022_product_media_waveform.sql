-- ADR-0042 §12（M11 阶段 3a）：产品投影的 `media` 加 `waveform`（音频原件的波形属性名，没有为 null）。
-- 已登记产品的声明快照补上缺省值 null（已声明的产品启动同步时会整份刷新；这里主要补已停用产品的最后一份声明，
-- 否则 GET /products 列出停用产品时响应不合合同）。
UPDATE "games"."products"
SET "declaration" = jsonb_set("declaration", '{media,waveform}', 'null'::jsonb)
WHERE jsonb_typeof("declaration" -> 'media') = 'object'
  AND NOT ("declaration" -> 'media') ? 'waveform';
