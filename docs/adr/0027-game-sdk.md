# ADR-0027：游戏 SDK 与声明

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

游戏是平台的使用方。用户：「通用优先……先做通用性,换个游戏,也能发现,而不是高度自定义」；不做游戏前端插件（「你考虑太复杂了」）。ERP3 的 `@gaerp/sdk` 纯声明式接入被珠车验证有效，但导出面过宽（约 80 行重导出，平台内部类型外泄）。

## 决定

### 1. 游戏是什么

`games/<游戏>/` 是一个 TS 包，只依赖 `@erp4/sdk`：

```text
games/<游戏>/
  module.ts        defineGame({...})：纯声明
  src/shared/      两端共用的纯算法（ADR-0028）
  src/server/      仅服务端的算法与适配（PNG 编解码经 @erp4/sdk/png）
  player/          Phaser 试玩器（ADR-0029）
  test/            单元测试（只靠 SDK）与 harness 集成测试
  README.md        产品、生产、册与导出、试玩器
```

- **静态注册**：host 的 `GAMES = [...]` 显式列出；不做目录扫描与动态加载。
- 游戏上线 = 代码登记；下线 = 从清单移除（定时任务随之删除、接口 404、数据保留）。
- 平台代码不出现游戏特例。

### 2. `defineGame`

```ts
export default defineGame({
  id: "bead-bus", title: "珠车", errorPrefix: "BEAD_BUS",
  products: [theme, artwork, level],          // ADR-0023
  jobs: [themeRecord, artGenerate, artSelect, levelMake, levelsMake],  // ADR-0025
  presets: [], preferences: [ranked],
  allocators: [curveAllocator(levelCurve)],                 // ADR-0026：曲线是参数，不单独登记
  exporters: [levels(levelCurve)], players: [levelPlayer, levelPreview, artworkViewer],  // ADR-0029
  errors: [ARTWORK_SIZE_MISMATCH, …], schedules: [],
});
```

声明全是值；Job 类型的执行形态字段是 `execution: LEAF | ORCHESTRATED`（ADR-0014）；产品的 `appearance` 只取平台封闭枚举、报告内容用 `ReportDocument`（ADR-0023）；参数与结果用 zod 写，平台转成 JSON Schema 2020-12 对外（`params_schema`），件引用用 SDK 的 `itemRef(product)`、档位引用用 `gradeRef(product)`，生成 `x-ref`；证据引用同样生成 `x-ref`（`kind` 取 `ITEM | GRADE | EVIDENCE`）。工作台显示游戏的词而不是键（ADR-0011、ADR-0033）：每个顶层参数带中文 `title`，枚举参数用 SDK 的 `choice({ 键: "中文" })` 写（JSON Schema 为 `{ type: "string", oneOf: [{ const, title }] }`），普通 `z.enum` 与缺标题的字面量联合在装配时报错。

队列（agent 裁决，B2）：Job 类型声明可带 `queue`，只能取 SDK 封闭枚举 `GAME_QUEUES`（目前只有 CPU 队列 `jobs.compute`，给调用 `compute` 的叶子用）；不写时按执行形态取平台默认队列（ADR-0015 §3）。

步骤标题（agent 裁决，M5）：Job 类型声明可带 `steps?: [{ key, title }]`，`key` 与执行时 `ctx.step` 的步骤名一致，`title` 是给人看的中文；经 G3 `JobType.steps` 对外，工作台在尝试时间线（J11 `steps[].name`）里按 `key` 显示标题，不在前端另写一份步骤词（ADR-0011）。装配校验 `key` 在类型内唯一、`title` 非空。

分配算子与导出器（ADR-0026，agent 裁决，M3）：
- 两者的声明带可选元数据 `curves?: CurveDeclaration[]`；用 SDK 的曲线辅助函数（如 `curveAllocator(curve)`）构造时自动带上，游戏不手写。
- 分配输入 `AllocationInput`：全部格（每格带 `target: boolean`）、`mode`、候选件（`EMPTY_ONLY` 时排除本册已放的件，`ALL` 时包含）；输出对**每个目标格恰好一条**（件或留空原因），漏格或多出非目标格即 `ALLOCATION_RESULT_INVALID`；平台随后规范化（去掉 `item_id == from_item_id`、`ALL` 下原件未被分走的 `null` 规范为保留原件、缺货留空条目保留），并按应用后的整册状态校验不重复（ADR-0026 §3，agent 裁决，M3 审查）。
- 曲线分配辅助按曲线行自动生成候选选择器 `{ product, match: Condition[], grade?, limit: T }`（`grade` 用于按档位匹配的行：条件结构只表达属性，agent 裁决，M3 第 1 步）（T = 该产品目标格数，按行条件去重），平台把条件下推到 `items` 的条件编译器后取前 T 件（先匹配后限量）；非曲线产品取该产品前 T 件；游戏不手写选择器（ADR-0026 §3，agent 裁决，M3 审查）。
- 导出快照 `ExportSnapshotItem` 除原件字节与 `sha256` 外，含 `title`、`recommended`、`sources: [{ role, position, item_id }]`（指向快照里的直接来源件）。
- 导出器输出 `{ files }` 的文件名须唯一、单段，不含 `/`、`\`、`..`、控制字符，长度 ≤ 128，扩展名与媒体类型一致；ZIP 内条目路径同样要求；平台在叶子步骤里校验，不合格 → 不可重试失败 `EXPORT_OUTPUT_INVALID`（ADR-0014 §6，agent 裁决，M3 审查）。

### 3. 装配校验

一次报全：id 与前缀唯一；产品、Job 类型、偏好、分配算子、导出器、试玩器内部引用存在；分配算子与导出器经 `curves` 元数据声明的曲线所引用的档位在 `default_grades` 中（M5 保存阶梯时的 `GRADE_REFERENCED_BY_CURVE` 用同一份元数据）；属性名 snake_case、类型合法（ADR-0023）；游戏参数不撞平台保留键 `preference`、`target_grade`（ADR-0025）；Job 类型的 `queue` 在 `GAME_QUEUES` 里；预设参数合 schema；错误码带前缀且有中文标题；参数 schema 能转成 JSON Schema。

### 4. 游戏上下文（执行时）

Job 执行时游戏代码只拿到 SDK 定义的 `GameContext`：参数、`readInput(role, index?)`、`readEvidence(id)`、`compute(task, input)`、`submitChild` / `awaitChildren`（编排）、`progress`、确定性 `now()` 与 `seed()`（来自参数或 Job id）、`fail(code, detail?)`、日志。碰不到数据库、对象存储与 HTTP。

### 5. SDK 导出面

| 子路径 | 内容 | 谁用 |
| --- | --- | --- |
| `@erp4/sdk` | 声明函数、`GameContext` 等类型、错误辅助、`itemRef` / `gradeRef`、曲线纯函数与曲线分配辅助（ADR-0026） | 游戏 `module.ts`、`src/server` |
| `@erp4/sdk/play` | 试玩器协议类型与客户端（浏览器可用） | 游戏 `player/`、工作台 |
| `@erp4/sdk/png` | PNG 解码与编码（fast-png，ADR-0004）：fast-png 没有解压上限、不检查块顺序（M4 调研），所以解码前**自写逐块预检**——IHDR 必须是第一块、宽高 1–2048、每块校验 CRC、只保留 IHDR / PLTE / tRNS / IDAT / IEND；再用 fflate `Unzlib` 按 16 KB 切片累计解压 IDAT，超过按 IHDR 算出的精确大小即中止（防 PNG 炸弹）；然后交给 `decode(..., { checkCrc: true })`，输出统一成 RGBA8（16 位、调色板、tRNS 都并入），不把 fast-png 的多种形状暴露给游戏；位深 < 8 的隔行图明确拒绝（fast-png 解不对）。编码只写 RGBA8 / RGB8、固定 `zlib.level`，结果确定（同像素同字节）（agent 裁决，M4；做法为 M4 调研结论） | 游戏 `src/server` |
| `@erp4/sdk/testing` | 单元测试辅助（伪造上下文；含 `readEvidence` 的伪造，按 id 返回给定字节，agent 裁决，M4） | 游戏测试 |

平台内部类型不经 SDK 暴露；SDK 不依赖平台实现。游戏 `module.ts` 与 `src/server` 只许依赖 `@erp4/sdk`（含子路径）、本游戏 `src/shared/` 与 Node 内置；经 `package.json` 声明的第三方包（如 phaser）也不许被它们引用（ADR-0003 §3，agent 裁决，M4 审查）。

### 6. 新游戏

脚手架命令 `erp4 dev new-game <id>`（ADR-0038 §2，M5 实现，agent 裁决，M5）复制 `example` 模板并改名（Job 类型改到以游戏 id 推出的命名空间，ADR-0038 §2，agent 裁决，B2）；接入清单写在 `docs/guides/new-game.md`。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 动态加载游戏 | 单人内部工具收益小，装配与测试变复杂 |
| 游戏直接用平台服务 | 游戏会碰到数据库，平台无法保证确定性与冻结 |

## 后果

- 新游戏 = 复制模板、写声明与算法，不改平台。

## 依据

- 需求基线 §5；ERP3 `packages/sdk/index.ts`、`docs/guides/new-game.md`、ADR-0020。
