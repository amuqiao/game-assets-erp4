# @erp4/testkit

测试环境（细节层，ADR-0037）。

- `src/global-setup.ts`：integration 项目的 Vitest 全局准备（`vitest.config.ts` 已接入），用 Testcontainers 起一个 PostgreSQL 与一个 MinIO，镜像与 `compose.yaml` 同一摘要（单元测试守住），经 `provide` 交给测试文件。
- `testServices()`：取共享服务地址；`createTestDatabase()`：每个测试文件建自己的库（用完 `drop()`）；`uniqueBucketName()`：每个测试文件用自己的桶。
- `@erp4/testkit/jobs`（只给 Job 引擎相关的测试，会加载 DBOS）：夹具 Job 类型（命名空间 `fixture`：成功、偶发失败与自动重试、长退避、等闸门、限时、线程池计算、分区队列；编排：父任务、批量、三步、参数漂移、限时父任务）与队列；`applyJobsSchema`（第 5 步迁移生成前用 DDL 建 `jobs` 与夹具表）；`createFixtureEngine`、`submit`、`readJob`、`waitForJob`、`waitUntil`、`asClient`；`createProbe`（夹具的事件表与闸门）；`startWorkerProcess`（在子进程里起 worker，可 `crash()` 模拟崩溃）。
- 游戏 harness 随 M2 加入。
