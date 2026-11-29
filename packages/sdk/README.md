# @erp4/sdk

游戏 SDK（细节层，ADR-0027）：游戏唯一依赖的平台包，只有声明函数与类型，不依赖平台实现。

| 子路径 | 内容 | 谁用 |
| --- | --- | --- |
| `@erp4/sdk` | `defineGame`、`defineProduct`、`defineJob`、`definePreset` / `definePreference` / `defineAllocator` / `defineExporter` / `definePlayer` / `defineSchedule`、`defineErrors`、`GameFailure`；`itemRef` / `gradeRef` / `evidenceRef`（生成 `x-ref`）、`jsonSchemaOf`（zod → JSON Schema 2020-12）；`GameContext` 等类型；封闭枚举（属性类型、外观、`RefKind`……）；重导出 `z` | 游戏 `module.ts`、`src/server` |
| `@erp4/sdk/play` | 试玩协议 `erp4.play/1`：消息类型、`playMessage`、`isPlayMessage`（浏览器可用，无依赖） | 游戏 `player/`、工作台 |
| `@erp4/sdk/testing` | `createFakeContext`：固定输入、时间与种子，记录进度与日志，`fail` 抛 `GameFailure` | 游戏单元测试 |

- 声明的校验（重名、引用、属性类型与约束、保留参数键、错误码前缀……）在 host 装配时一次报全，见 `apps/server/host/assembly/`。
- 游戏的 Job 类型名是 `<命名空间>.<名称>`（如 `card.draw`），命名空间不能是平台模块名。
- 编排类型（`execution: "ORCHESTRATED"`）声明 `child_types`：`run` 可能提交的子类型（本游戏或平台模块的），引擎拒绝其他子类型并据此做队列死锁检查；批量类型的子类型就是 `entry_type`，不另写。
- 产件类型提交时的参数 = 游戏参数 + 平台保留参数 `preference`（声明了偏好时，取值为 `allowed`，默认 `default`）与可选的 `target_grade`（该产品的档位引用）；预设按这份参数校验。
- `awaitChildren` 返回 `{ kind: "DONE", children }`：只有可选子会以非成功结束出现在这里（失败带失败码，取消带 `JOB_CANCELED`）；必需子失败、树已关闭、超时由引擎直接结束本次尝试，之后的编排代码不再执行。
- 曲线纯函数与曲线分配辅助随 M3 加入。
