# ADR-0018：文件、对象存储与原件生命周期

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

需求：原件按 SHA-256 内容寻址；原件与报告可下载、内容不变可永久缓存；原件不再被任何件（含已软删除）引用满 30 天才删除；证据（生图原图与供应商响应）7 天过期，被未完成 Job 引用的保留；上传上限 32 MiB、原始字节（不用 base64）；DBOS 检查点不能装二进制（Kiln KILN-0003）。

## 决定

### 1. 存储布局

- 对象存储（S3 协议；本机 MinIO）一个桶，平台决定对象键：
  - 原件 `blobs/sha256/<前 2 位>/<哈希>`；
  - 报告同原件（也是内容寻址）；
  - 证据 `evidence/<game_id>/<evidence_id>`；
  - Job 临时文件（导出）`exports/<job_id>/<name>`。
- 表里只存对象引用 `{ sha256, size_bytes, media_type }`，不存二进制、不存签名地址。
- 先写对象再写引用；写对象幂等（同哈希已存在即跳过）。
- 原件台账 `items.blobs(sha256, size_bytes, media_type, unreferenced_since)`：建件事务 upsert 台账行并把 `unreferenced_since` 置空；最后一个引用消失（永久清除）时记下时刻。

### 2. 读取

- 工作台与 CLI：`GET /items/{item_id}/content`、`/report` 由 API 流式转发，带 `ETag: "<sha256>"`、`Cache-Control: immutable`、`Content-Disposition`（文件名「件-<名称>-<短码>.<扩展名>」）。
- Job 临时文件：`GET /jobs/{job_id}/files/{name}`（Job `result.files[]` 列出），过期返回 `410 JOB_FILE_EXPIRED`；下载不删除文件，刷新可重下。
- 单人本机不必暴露对象存储签名地址；对外部署时再改为签名重定向。
- Job 内读输入原件：`ctx.readInput(role, index?)`，按摘要校验，缺失 → 不可重试失败。

### 3. 写入

- 产件的产出字节在步骤内写对象存储，结果只返回引用（检查点小）。
- 导入（仅 CLI 与测试）：原始字节上传，32 MiB 上限可配置，导入键幂等。

### 4. 生命周期

| 对象 | 规则 | 执行者 |
| --- | --- | --- |
| 原件 / 报告 | `unreferenced_since` 满 30 天（可配置）删除：先条件删除台账行（`DELETE … WHERE unreferenced_since < … RETURNING`，与建件的 upsert 互斥），再删对象 | 平台级系统定时（`items`） |
| 证据 | 7 天过期；被未完成 Job 引用的保留 | 每游戏系统定时（`images`） |
| Job 临时文件（导出） | 24 小时后删除（不在下载时删） | 平台级系统定时（`jobs`） |

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 原件存数据库 | 体积大，备份与查询受拖累 |
| 本地文件系统 | 与对外部署形态不一致；MinIO 本机成本低 |
| 签名地址直出 | 单人本机无必要，多一层过期处理 |

## 后果

- 下载经 API 转发，多一跳；本机可忽略。
- 内容寻址天然去重。

## 依据

- Kiln：ADR-KILN-0003、`src/kiln/files/README.md`；ERP3：items README、image README；需求基线 §2.4、§2.10。
