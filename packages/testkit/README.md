# @erp4/testkit

测试环境（细节层，ADR-0037）。

- `src/global-setup.ts`：integration 项目的 Vitest 全局准备（`vitest.config.ts` 已接入），用 Testcontainers 起一个 PostgreSQL 与一个 MinIO，镜像与 `compose.yaml` 同一摘要（单元测试守住），经 `provide` 交给测试文件。
- `testServices()`：取共享服务地址；`createTestDatabase()`：每个测试文件建自己的库（用完 `drop()`）；`uniqueBucketName()`：每个测试文件用自己的桶。
- 夹具 Job 类型与游戏 harness 随 M1 第 4 步及以后加入。
