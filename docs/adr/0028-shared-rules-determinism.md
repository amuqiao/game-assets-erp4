# ADR-0028：规则两端共用与确定性

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

规范要求「规则不另写：试玩器与产件、导出用同一份规则，试出来的就是交付的」。珠车的关卡解析与获胜见证、对局状态机、呈现时间线、布局、尝试规则同时用于服务端（内容校验、出关搜索、导出向量）与浏览器（试玩、预览）（需求 §5.5）。导出同一快照要得到同样字节；并行出关与串行逐字节相同。这是选全栈 TS 的决定性理由（ADR-0001）。

## 决定

### 1. 目录约束

| 目录 | 可以用 | 不可以 | 用于 |
| --- | --- | --- | --- |
| `src/shared/` | 纯 TS、本目录 | `node:*`、`src/server/`、平台包、DOM 专属 API | 服务端与浏览器 |
| `src/server/` | `src/shared/`、`@erp4/sdk`（含子路径，如 `@erp4/sdk/png`）、Node 内置 | 浏览器、其他第三方包（agent 裁决，M4） | 只服务端 |
| `player/` | `src/shared/`、`@erp4/sdk/play`、`phaser` | `src/server/` | 只浏览器 |

- dependency-cruiser 检查引用；`player/` 构建时若引入 Node 内置即失败。
- `src/shared/` 内可以有一个**零依赖子包** `core/`（自带 `package.json`，不进工作区）：放决定结局的规则，供游戏外的引擎项目直接引用；它只许引用本目录内的文件，由游戏自己的单测守住，其余约束与 `src/shared/` 相同。
- 全局靠编译与 lint 拦：`src/shared/` 有自己的 tsconfig（`lib` 不含 DOM、`types: []`，即无 Node 类型）；Biome `noRestrictedGlobals` 在 `src/shared/` 及偏好、分配算子、导出器代码中禁用 `Math.random`、`Date.now`、`Date`（无参构造）、`Buffer`、`process` 等。

### 2. 确定性

- 游戏算法、批量 `plan`、偏好、分配算子、曲线、导出器必须是纯函数：同输入同输出。
- 随机数只用游戏 `src/shared/` 自带的种子随机器（如 mulberry32；`src/shared/` 不能依赖 SDK，ADR-0003），种子来自参数或 Job id（`ctx.seed()`）（agent 裁决，M4，与现状一致）。
- 时间只用 `ctx.now()`（受理时冻结）。
- 排序必须稳定（同分保持原序）；不依赖对象键顺序以外的迭代顺序。
- 线程池并行的结果合并按确定顺序；并行搜索的「达标即停」按固定批次边界、按序号判定，不看完成先后。
- 两端共用的规则不依赖超越函数（`Math.sin`、`Math.exp` 等）的末位精度；一致性向量覆盖这一点。
- 导出 ZIP 固定条目顺序、时间戳、压缩级别与权限位。

### 3. 测试

- 单元测试只靠 SDK 的伪造上下文：规则、解析、算法、导出。
- 一致性向量：同一份规则在服务端生成的向量，由试玩器侧的测试（Vitest + jsdom 或纯函数）复算比对。
- harness 用例：经 `packages/testkit` 的游戏 harness（隔离测试库、对象存储、带 worker 的引擎）跑完整产件，归 integration 层（ADR-0037）。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 「被引用的部分不得用 Node」的文件级约定 | 无法静态检查；按目录分更清楚 |
| 试玩器单独实现规则 | 试玩与交付不一致 |

## 后果

- PNG 编解码经 `@erp4/sdk/png`，只在 `src/server/` 使用；浏览器侧用 Phaser 加载图片。

## 依据

- 需求基线 §5.5；ERP3 仓库的 `docs/guides/new-game.md` §9 与 `games/bead-bus/README.md`。
