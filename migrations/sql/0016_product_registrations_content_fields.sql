-- ADR-0042 §1、§3、§12：产品投影新增 `importable`、`media.max_bytes`、`media.fields`、`sources[].required_on_restore`。已登记的声明快照
-- 补上缺省值（已声明的产品启动同步时会整份刷新；这里主要补已停用产品留下的最后一份声明）。
UPDATE "games"."products"
SET "declaration" = jsonb_set(
  jsonb_set(
    "declaration" || jsonb_build_object('importable', COALESCE("declaration" -> 'importable', 'false'::jsonb)),
    '{media}',
    ("declaration" -> 'media') || jsonb_build_object(
      'max_bytes', COALESCE("declaration" -> 'media' -> 'max_bytes', 'null'::jsonb),
      'fields', COALESCE("declaration" -> 'media' -> 'fields', 'null'::jsonb)
    )
  ),
  '{sources}',
  COALESCE(
    (
      SELECT jsonb_agg(
        s || jsonb_build_object('required_on_restore', COALESCE(s -> 'required_on_restore', 'false'::jsonb))
        ORDER BY ordinality
      )
      FROM jsonb_array_elements("declaration" -> 'sources') WITH ORDINALITY AS t(s, ordinality)
    ),
    '[]'::jsonb
  )
);
