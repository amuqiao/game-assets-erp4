# ADR-0018：文件、对象存储与原件生命周期

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

需求：原件按 SHA-256 内容寻址；原件与报告可下载、内容不变可永久缓存；原件不再被任何件（含已软删除）引用满 30 天才删除；证据（生图原图与供应商响应）默认永久保留，设了保留天数才过期（用户 2026-12-13：默认永久，按模块环境变量设保留天数「证据暂时不要清理吧,这个是我个人项目,这个清理机制可以有,但是是否有必要限制 7 天」），被未完成 Job 引用的保留、被件的报告引用的不过期（用户 2026-12-06「以实际记录为准，删产品的时候级联删除」）；上传上限 32 MiB（按产品可调，ADR-0042 §7）、原始字节（不用 base64）；DBOS 检查点不能装二进制（Kiln KILN-0003）。

## 决定

### 1. 存储布局

- 对象存储（S3 协议；本机 MinIO）一个桶，平台决定对象键：
  - 原件 `blobs/sha256/<前 2 位>/<哈希>`；
  - 报告同原件（也是内容寻址）；
  - 证据 `evidence/<game_id>/<evidence_id>`（音频证据同一布局，归 `audio`，ADR-0042 §7）；
  - Job 临时文件（导出）`exports/<job_id>/<name>`；
  - 正式发布归档 `album-releases/sha256/<哈希>`，台账 `albums.archives(sha256, size_bytes, unreferenced_since)`，写入与回收顺序同原件（ADR-0026「正式发布与撤回」）。
- 表里只存对象引用 `{ sha256, size_bytes, media_type }`，不存二进制、不存签名地址。
- 原件台账 `items.blobs(sha256, size_bytes, unreferenced_since)`（媒体类型以件上的引用为准，同一字节可被不同媒体类型引用）。
- 写入顺序：① 步骤在独立小事务里先登记台账（新行 `unreferenced_since = now()`；已有行若为「无引用」则刷新为 `now()`，有引用则保持空）→ ② 登记之后再判断对象是否存在，不在就写（幂等）→ ③ 建件事务把 `unreferenced_since` 置空。没被用上的对象（校验失败、取消、崩溃重跑产出不同字节）因已登记而在期满后照常回收，不会成为孤儿。
- 最后一个引用消失（永久清除）时记下时刻：清除先 `FOR UPDATE` 锁台账行再统计引用，防止两个并发清除都以为「还有别人引用」。

### 2. 读取

- 工作台与 CLI：`GET /items/{item_id}/content`、`/report` 由 API 流式转发，带 `ETag: "<sha256>"`、`Cache-Control: immutable`、`Content-Disposition`（文件名「件-<名称>-<短码>.<扩展名>」）。
- Job 临时文件：`GET /jobs/{job_id}/files/{name}`（Job `result.files[]` 列出），按 `jobs.job_files.expires_at` 判断，过期返回 `410 JOB_FILE_EXPIRED`（物理删除之前也一样）；下载不删除文件，刷新可重下；中文文件名用 RFC 5987 的 `Content-Disposition: attachment; filename*=UTF-8''…`（agent 裁决，M3 审查）。
- 单人本机不必暴露对象存储签名地址；对外部署时再改为签名重定向。
- Job 内读输入原件：`ctx.readInput(role, index?)`，按摘要校验，缺失 → 不可重试失败。
- 生成模块读参考原件：`images.generate`、`audio.generate` 按摘要（`blobKey`）读对象存储，只放行根 Job 在依据里授予的摘要（ADR-0042 §6）。
- Job 内读证据：`ctx.readEvidence(id)`，证据行或对象缺失（已过期清理）→ 不可重试失败 `EVIDENCE_EXPIRED`；证据缺失只用这一个码（agent 裁决，M4 审查）。

### 3. 写入

- 产件的产出字节在步骤内写对象存储，结果只返回引用（检查点小）。
- Job 临时文件：叶子步骤先校验文件名（唯一、单段，不含 `/`、`\`、`..`、控制字符，长度 ≤ 128，扩展名与媒体类型一致；ZIP 条目路径同样校验；不合格 → 不可重试失败 `EXPORT_OUTPUT_INVALID`，agent 裁决，M3 审查），再写对象 `exports/<job_id>/<name>`，成功写入事务登记 `jobs.job_files`（ADR-0014 §6）；成功事务被拒时（如结果校验失败）留下的对象没有登记，由下文的过期删除按对象键前缀一并清理（agent 裁决，M3）。
- 导入：原始字节上传，导入键幂等；上限按产品声明的 `media.max_bytes`（缺省 32 MiB，可配置），multipart 要求 `metadata` 字段在前，服务端先读出产品再按它的上限收文件；工作台只对 `importable` 产品给导入入口（ADR-0042 §7、§12）。

### 4. 生命周期

| 对象 | 规则 | 执行者 |
| --- | --- | --- |
| 原件 / 报告 | `unreferenced_since` 满 30 天（可配置）删除：同一事务内 `FOR UPDATE SKIP LOCKED` 锁住过期行 → 删对象 → 删行 → 提交；登记与建件会等待该行锁，不会出现「台账在、对象已删」 | 平台级系统定时（`items`） |
| 证据 | 证据行在生图台账进入 `RECEIVED` 时建（ADR-0019 §3，agent 裁决，M4 审查）；保留期是模块设置 `evidence_retention_days`（`ERP4_IMAGES_EVIDENCE_RETENTION_DAYS`、`ERP4_AUDIO_EVIDENCE_RETENTION_DAYS`，正整数；不设 = 永久，用户 2026-12-13：默认永久，按模块环境变量设保留天数），表里不存到期时刻，清理与读取按「创建时间 + 当前设置」判断，设置一改对已有行也生效；设置了天数时创建满该天数即过期，过期后删对象与行；未设置时清理 Job 照常运行但什么都不删，读取永不因过期失败；保留条件（任一成立即不删）：被件的报告引用（`images.evidence_pins` 有行，见下）、被未结束 Job 的 `job_inputs` 引用，或所属根 Job 未结束。**报告引用 = 钉住**（用户 2026-12-06）：产件成功事务里，平台从件的报告取出引用的证据（`ReportDocument` 的 `IMAGES` 块里 `EVIDENCE` 来源，`@erp4/sdk` 的 `reportEvidenceIds`），经 `ImagesService.pinEvidence` 加 `FOR SHARE` 锁（同游戏、存在，否则不可重试失败 `EVIDENCE_EXPIRED`；锁序先件后证据）并为每件写一行钉；件永久清除（回收站清除、开发期清库）在同一事务里经 `ImagesService.unpinItems` 删它的钉。钉住的证据不进 ①（`NOT EXISTS` 钉，同模块的表），所以清理批次不会被永久保留的证据占满；最后一个钉删掉后，已过期的证据在下一次清理时删除。导入件时报告引用的证据同样钉住，不存在则 422 `ITEM_REPORT_INVALID`。没有进报告的中间数据（未被挑走的买图失败、链路中间网格）不受影响。清理分两条语句（agent 裁决，M4 审查）：① `SELECT … WHERE created_at < now() - 保留期 AND NOT EXISTS (钉) FOR UPDATE SKIP LOCKED` 锁住一批过期行；② 对这批 id 调 `engine.inputHolders(tx, EVIDENCE, ids)`，再按证据所属根 Job 的状态（经引擎已有的 `readJob`）判断是否仍被引用，不再引用的删对象与行。Job 受理锁证据用 `FOR SHARE`，与 ① 的 `FOR UPDATE` 互斥：已删的证据不会被新受理的 Job 引用，被受理锁住的证据不会被删 | M4 写成 `images` 的用例并测试；M5 有定时表后登记为每游戏系统定时（同 M3 临时文件的先例，agent 裁决，M4） |
| 音频证据与台账 | 与生图证据、生图台账同一规则（`audio.evidence_pins`、`AUDIO` 块里的 `AUDIO_EVIDENCE` 来源、`AudioService.pinEvidence` / `unpinItems`），按游戏定时清理（ADR-0017 §3、ADR-0042 §7） | `audio` 的用例与每游戏系统定时（未实现，M11） |
| 生图台账 | 保留期同证据（`created_at` + 设置，未设置不清理）；过期且「状态不是 `RECORDED`、所属 Job 已终态」的行连同对象一并删除（含 `UNKNOWN`、`IMAGE_LOST` 留下的行与已买未登记的图，ADR-0019 §3，agent 裁决，M4 审查）；所属 Job 状态同样经引擎 `readJob` 读取 | 与证据清理同一用例 |
| Job 临时文件（导出） | 24 小时后删除（不在下载时删），连同未登记的孤儿对象 | 删除写成 `jobs` 的用例并测试；M5 有定时表后登记为平台级系统定时（同原件回收的先例，agent 裁决，M3） |

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 原件存数据库 | 体积大，备份与查询受拖累 |
| 本地文件系统 | 与对外部署形态不一致；MinIO 本机成本低 |
| 签名地址直出 | 单人本机无必要，多一层过期处理 |

## 后果

- 下载经 API 转发，多一跳；本机可忽略。
- 已失败的 Job 树超过保留天数（设置了才有）再人工重试，证据可能已清理，续跑以 `EVIDENCE_EXPIRED` 不可重试失败（同一 code 兼作 Job 失败码，同 `ALBUM_DELETED` 先例）。可以接受（agent 裁决，M4）：失败树不算「未结束」，为它无限期保留证据会让清理失去意义；过期后用户改用「以此参数再生产」新开 Job（生图类会重新买图，费用另记）。
- 内容寻址天然去重。

## 依据

- Kiln：ADR-KILN-0003、`src/kiln/files/README.md`；ERP3：items README、image README；需求基线 §2.4、§2.10。
