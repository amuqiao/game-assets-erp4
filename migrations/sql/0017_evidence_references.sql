-- ADR-0042 §6：证据记下生图所用的参考（件 id 与摘要，按请求顺序）。
ALTER TABLE "images"."evidence" ADD COLUMN "references" jsonb DEFAULT '[]'::jsonb NOT NULL;