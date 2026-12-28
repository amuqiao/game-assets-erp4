# 画作生产

画作 `source_artwork` 保存原始 PNG，独立于关卡画作审核。生图保留原尺寸与原颜色。游戏画幅、色卡和颜色数由后续拼豆加工决定。

```text
自定义提示词 ── source_artwork_generate ── images.generate
                                              │
                                     原始 PNG 与模型证据
                                              │
                                              ▼
                                             画作
                                              │
外部 PNG ── 画作导入 ──────────────────────────┤
                                              │
已有图片证据 ── source_artwork_from_evidence ──┘
                                              │
                                          独立审核
                                              │
                                 拼豆工作台 / CLI art_process
                                              │
                                          关卡画作
```

## 自由生图

在「新建生产 → 画作 → AI 自由生图」填写名称、用途、提示词与模型支持的原图尺寸。未选择画风和参考图时，模型收到填写的提示词原文。选择画风会使用它的前缀、禁止事项和参考图，完整生效提示词、模型、图片证据写在生产报告，模型与费用也由平台生产记录保留。

创意卡可以作为来源登记，提示词由操作人或 Agent 编写。其内容不会自动变成提示词。指定参考图用于引导内容，画风参考用于风格指导。来源的实验或竞品用途限制会在买图前检查。

CLI 复用正式提交接口。以下仅校验，不调用模型。

```sh
pnpm --silent erp4 api submitJob --param game_id=pixel-bus --param validate_only=true --json \
  --body '{"type":"pixel_bus.source_artwork_generate","params":{"name":"海湾冰淇淋","usage":"experiment","prompt":"海湾边的冰淇淋小店，水彩插画","size":"832x1056","quality":"low"}}'
```

正式生产去掉 `validate_only`，保存响应的 Job ID，用 `erp4 job wait pixel-bus <job_id>` 等待。真实生图按平台模型设置计费，原始尺寸须符合供应商限制。

## 收录已有图片证据

平台的自定义生图只提供图片证据。生产记录详情里的候选图支持选择本游戏已注册的收录方式。「从生成记录收录画作」通过 `evidenceRef()` 锁定同游戏的证据，原样保存为画作。证据过期会明确失败，收录过程不提交生图子任务。

```sh
pnpm --silent erp4 api submitJob --param game_id=pixel-bus --json \
  --body '{"type":"pixel_bus.source_artwork_from_evidence","params":{"name":"已生成原图","usage":"experiment","evidence":"<image_evidence_id>"}}'
```

报告保留证据 ID，Job 参数与绑定输入负责追溯原始生产记录。原始证据没有完整上游用途，只能收录为实验画作。正式制作请在新建生产时选择画作及用途。若需要保留画风和参考图的正式来源关系，优先使用自由生图 Job。

## 用途与加工

源画作的用途属性可选，以便独立导入与旧库存保持完整。未声明用途不等于正式制作。两种新生产方式都要求显式填写用途，新画作等待人工审核，关卡画作仍需自己的审核。

实现入口为 `jobs.ts` 和产品声明 `../products/source-artwork.ts`。定向验证为 `test/unit/source-artwork-jobs.test.ts`、`source-artwork.test.ts`、`style-products.test.ts`，证据选择行为由平台前端 `apps/web/test/evidence.test.tsx` 覆盖。
