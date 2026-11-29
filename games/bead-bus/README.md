# bead-bus（珠车）

真实形态的游戏，当前跑**测试算法**（ADR-0030：快速、确定、必然可解），用来贯通整条链路：主题 → 画作（付费生图，买 2 挑 1）→ 关卡（线程池搜索）→ 按曲线分配进册 → 导出。真实玩法、格式与难度在 M1–M5 之后另行设计；下文的属性、曲线行与数值都只是示例。试玩器只做了声明，构建在 F2（`player/` 尚不存在）。

## 目录

| 位置 | 内容 |
| --- | --- |
| `module.ts` | `defineGame`：产品、Job、错误码、偏好、曲线分配算子、导出器、试玩器声明 |
| `src/shared/` | 两端共用的纯规则：调色板与像素化、画作准入、关卡格式 `bead-bus-test-level@0` 与简化规则（整数 tick）、构造式生成器、测试曲线数据、一致性向量、mulberry32 |
| `src/server/` | PNG 编解码（`@erp4/sdk/png`）、画作候选评估与内容校验、关卡内容与校验、线程池任务与搜索、偏好、曲线、导出器 |
| `test/unit/` | 单元测试，只靠 SDK 的 `testing` 伪造上下文；compute 在进程内加载真实任务文件执行 |

## 产品

| 产品 | 原件 | 来源 | 属性 |
| --- | --- | --- | --- |
| `theme` 主题 | JSON `{theme, theme_en}` | — | `theme`（标题）、`theme_en` |
| `artwork` 画作 | PNG，一像素一珠，调色板色不透明、空格全透明 | `theme`（必需） | `title`、`width`、`height`、`colors`、`beads` |
| `level` 关卡 | JSON `bead-bus-test-level@0`（含获胜见证） | `artwork`（必需） | `title`、`curve_key`、`width`、`height`、`colors`、`cars`、`columns`、`beads`、`seed`、`ticks`、`peak_dock`、`rank` |

三个产品都带 `validate_content`：内容可读、画作过准入、关卡的获胜见证经模拟器验证，且可度量属性与内容一致。

## Job

| 类型 | 说明 |
| --- | --- |
| `theme.record` | 登记主题（免费） |
| `art.generate` | 编排；并发提交两个可选的 `images.generate`（1024×1024、low），凭证据像素化与准入，留最好的一张；一张都没买到 `BEAD_BUS_NO_CANDIDATE`，都不合格 `BEAD_BUS_CANDIDATES_NOT_ADMITTED`；`paid` |
| `art.select` | 叶子；凭 1–2 份已有证据重选，免费 |
| `level.make` | 叶子；`position` 决定曲线行，画作边长须在行内（否则 `BEAD_BUS_ARTWORK_SIZE_MISMATCH`）；每 4 个种子一批经 `ctx.compute` 评估，按序号合并并在批边界「达标即停」；`search_profile`（串行 / 并行 = 同时 1 / 4 批）只影响速度，结果逐字节相同；最多 5 个达标候选，偏好 `ranked` |
| `levels.make` | 批量；每条一个 `level.make`，`select: ALL` |

## 规则与生成

- 传送带上的珠子按行优先排队，车在若干列里排队；输入是「在第 t 刻放出第 c 列最前面的车」，至多每刻一次、刻严格递增；每刻先处理输入，再恰好移动一颗珠：候场里能上车的最早一颗先上，否则传送带下一颗上车或进候场，候场超过上限即输（overflow），到 `tickLimit` 仍未清空即输（timeout）。
- 生成器与获胜见证同时构造：按各色珠数抽车，见证在「下一颗珠没有车可上」时才放出该色的车，所以无珠候场、停车位不超过颜色数；放出顺序轮流发进各列，保证每辆车在需要时都在列首。生成后再经模拟器验证。
- 曲线（`src/shared/rows.ts`）：`p1`–`p3` 固定，`c1`、`c2` 循环；每行限定边长、列数、车数范围；分配算子 `level_curve` 与导出器共用同一条曲线。
- 导出器 `bead-bus.levels`：逐格核对（是关卡、见证成立、属性与内容一致、属于对应曲线行且在范围内、不重复），问题全部返回；通过时导出 `manifest.json`、`level-NNNN.json` 与 `conformance.json`（一致性向量，试玩器侧复算）。
