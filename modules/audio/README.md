# @erp4/mod-audio

音频生成子 Job、供应商、模型能力字典、价格、证据与每游戏的三对音频设置（细节层）。规则与理由以 [ADR-0042](../../docs/adr/0042-content-products-and-delivery-albums.md) §6–§8、§12，[ADR-0040](../../docs/adr/0040-api-inventory.md) §2.4b 与 [ADR-0019](../../docs/adr/0019-images-and-cost.md) 的只买一次、证据与熔断为准；与 `images` 同一套发送与台账机制，本文只写音频自己的部分。

> 状态：阶段 3c 已实现（2026-12-13）。入口是 Gemini Interactions API，按类型（`SFX` / `MUSIC` / `VOICE`）取供应商与模型，模型能力受理即拒；`FAKE` 供应商（`fake-audio`）免费。四个真实模型都已各调用一次核对（2026-12-14，见「核对结果」）。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-audio` | `AUDIO_ERRORS`、`AUDIO_GENERATE_JOB_TYPE`、`AUDIO_CUSTOM_JOB_TYPE`、`AUDIO_PROVIDER_TIMEOUT_MS`（300 s，字典里最长的模型超时）、`AudioGenerateParams` / `AudioGenerateResult`、设置与能力 schema（`AudioSettings`、`AudioModelInfo`、`AudioModelCapabilities`）、类型 `FrozenAudio` | host、production |
| `@erp4/mod-audio/module` | `audioModule`、`audioParts`、`createFakeProvider` 等 | 只有 host 与本模块测试 |
| `@erp4/mod-audio/tables` | `audio` schema 的表 | 只有迁移 |

依赖 `jobs`；`production` 经 `AudioPort`（`frozenProviders`、`modelProblems`、`canTakeReferences`、`readEvidence`）使用本模块，图片参考的授予键与 `ungrantedReferences` 在 `@erp4/platform`，本模块不依赖 `images`。

## `audio.generate`（`INTERNAL`、叶子）

- 参数（zod 严格，与供应商无关）：`type`、`prompt`、可选 `duration_ms`、`image_references: [{ sha256 }]`、`lyrics`、`instrumental`、`sections`、`bpm`、`musical_key`、`vocals`、`speakers`（1–2 个）、`style`、`output_format`（`MP3` / `WAV`）、`model`。结果 `{ evidence_id, model, text? }`，一个 Job 只买一段；`text` 是模型写的歌词与结构，从证据文档读回，续跑与采纳后仍在。
- **受理**（`interface/jobs.ts`）：按自己 `type` 的那一对冻结的供应商核对——这一对为空 `AUDIO_PROVIDER_NOT_SET`；`model?` 必须属于该供应商，否则 `AUDIO_MODEL_UNSUPPORTED`；再按模型的能力字典核对每个参数（类型、时长、参考张数、歌词与纯器乐与人声、段落、速度与调性、说话风格、说话人数与音色、输出格式），不支持即拒，从不丢弃；提示词超长 `AUDIO_PROMPT_TOO_LONG`；`image_references` 必须在根受理时授予的参考里，否则 `IMAGE_REFERENCE_NOT_GRANTED`。
- **执行**：先读参考原件（读不到或摘要不符 `IMAGE_REFERENCE_MISSING`，此时还没有计费）→ 按模型的请求超时核对截止（不足一次完整发送加对象预算即 `JOB_TIMEOUT`，不发送）→ 一次请求（`maxRetries: 0`、`store: false`、不用后台、不续传）→ 分类。只买一次、台账、崩溃恢复、熔断同 `images`（`AUDIO_PURCHASE_HALTED`、`AUDIO_LOST`、`AUDIO_SEND_DEFERRED`）。响应没有音频块 `AUDIO_NO_OUTPUT`，已计费。
- **证据**：存供应商原始返回的音频字节；证据文档 JSON 记 `{ provider, model, family, request（图片只留摘要）, original_media_type, text, response（去掉音频数据） }`。TTS 返回裸 L16 PCM，适配器包上小端 WAV 头再存，证据的 `media_type` 是交付的类型，原始 mime 在文档的 `original_media_type`。

## `audio.custom`（`PUBLIC`、编排）与 CLI

自定义生成：`audio.generate` 的参数去掉 `image_references`，加 `count`（1–4），每条一个子 Job（调用键 `clip_N`），结果 `{ clips }`；证据留给人试听。`erp4 audio generate <游戏> --type … --prompt … --out <目录>` 提交它、等到终态并下载证据（[命令指南](../../docs/guides/commands.md)）。

## 模型能力字典与价格（`domain/models.ts`、`domain/pricing.ts`）

| 供应商 | 模型 | 类型 | 要点 | 超时 | 价格 |
| --- | --- | --- | --- | --- | --- |
| `GEMINI` | `lyria-3-clip-preview` | `SFX`、`MUSIC` | 固定 30 s，MP3 或 WAV | 180 s | 按次 $0.04 |
| `GEMINI` | `lyria-3.5` | `SFX`、`MUSIC` | 上限 180 s（首次调用核对） | 300 s | 按次 $0.08 |
| `GEMINI` | `lyria-3-pro-preview` | `MUSIC` | 预览版，上限同 3.5（未核对） | 300 s | 按次 $0.08 |
| `GEMINI` | `gemini-3.8-flash-tts` | `VOICE` | 30 个音色、至多 2 个说话人、时长由文本决定、输出 WAV | 180 s | 按 token，文本输入 $0.5、音频输出 $9 每百万 token；2027-01-01 起加倍 |
| `FAKE` | `fake-audio` | 三种 | 免费，按请求确定地造音（SFX 与语音单声道、音乐立体声），歌词原样当 `text` 返回 | — | 免费 |

价格条目带生效日期（`from`）；TTS 无用量记 `PENDING`。未核实价格的模型不进字典（`gemini-3.8-flash-lite-tts` 核实后另提）。

## 设置（V3 / V4，ADR-0040 §2.4b）

`AudioSettings = { sfx, music, voice, revision, providers, models }`：三对 `{ provider, default_model }` 共用一个 `ETag`、一起保存，某一对可为空；`models` 是能力字典的只读投影（工作台的生成表单按它渲染）。根 Job 受理时三对一起冻结进 `basis.audio_provider`；V4 的默认模型必须服务该对的 `type`（`AUDIO_MODEL_UNSUPPORTED`）。游戏用编排上下文的 `audioModelProblems(needs, model?)` 先问冻结的模型能不能做，用自己的码结束。

## 表（迁移 `0026_audio_voice_setting.sql`）

`audio.settings` 加 `voice_provider`、`voice_default_model`；三对列都可空，每对「同有同无」的检查约束；已有行 `voice` 为空。

## 核对结果

首次真实调用（用户 2026-12-14 批准「同意花费验证真实链路」，各一次，共约 $0.20），经 `erp4 audio generate`（`audio.custom`）：

| 模型 | 入口 | 返回 | 实际时长 | 计费 |
| --- | --- | --- | --- | --- |
| `lyria-3-clip-preview` | Interactions，成功 | MP3，44.1 kHz 立体声，约 192 kbps（没要 WAV） | 28.7 秒（不是整 30 秒） | $0.04，确定 |
| `lyria-3.5` | 同上 | 要 WAV 就给 WAV：48 kHz 16 位立体声，已是规范格式 | 85.5 秒（分段只写到 48 秒，模型没照着收尾） | $0.08，确定 |
| `lyria-3-pro-preview` | 同上 | WAV 同上（文档说只出 MP3，实测可出 WAV） | 92.4 秒 | $0.08，确定 |
| `gemini-3.8-flash-tts` | 同上 | 裸 L16 由适配器包成 WAV：24 kHz 单声道，小端假设成立 | 1.8 秒（一句话） | $0.000414，按 token |

- Lyria 返回的文本是结构标记（如 `[[A0]] [[B1]]`，纯器乐的 Clip 为 `<instrumental>`），不是歌词正文。
- 时长靠提示词控制得不准：要短乐就截取（`trim`），不要指望分段结构。
- 3.5 与 Pro 的最长时长仍未知；字典的 180 秒上限覆盖了这两次实测。
- 原件留在本地调研目录，不进仓库。

## 测试

- `test/unit`：能力字典受理即拒、价格生效日期与 TTS `PENDING`、Gemini 适配器经 msw（请求体快照、请求头、503 只发一个请求、无音频块 `AUDIO_NO_OUTPUT`、L16 包 WAV）、台账与发送。
- `test/http`：V1–V4 的形状、`ETag`、`428` / `412` / `422`。
- `test/integration`：真实引擎 + 假供应商：受理与冻结、空对、`model?` 覆盖、图片参考授予与缺失、`audio.custom`、歌词文本、只买一次与崩溃恢复、截止门、熔断、证据清理。
