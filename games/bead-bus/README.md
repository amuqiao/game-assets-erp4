# bead-bus（珠车）

真实形态的游戏，当前跑**测试算法**（ADR-0030：快速、确定、必然可解），用来贯通整条链路：主题 → 画作（付费生图，买 2 挑 1）→ 关卡（线程池搜索）→ 按曲线分配进册 → 导出。真实玩法、格式与难度在 M1–M5 之后另行设计；下文的属性、曲线行与数值都只是示例。试玩器三个，Phaser 4 + Vite（见「试玩器」）。

## 目录

| 位置 | 内容 |
| --- | --- |
| `module.ts` | `defineGame`：产品、Job、错误码、偏好、曲线分配算子、导出器、试玩器声明 |
| `src/shared/` | 两端共用的纯规则：调色板与像素化、画作准入、关卡格式 `bead-bus-test-level@0` 与简化规则（整数 tick）、构造式生成器、测试曲线数据、一致性向量、mulberry32 |
| `player/` | 三个试玩器（独立 Vite 根，多入口），只依赖 `@erp4/sdk/play`、本游戏 `src/shared`、`phaser`（类型引用 `@erp4/api-types`） |
| `src/server/` | PNG 编解码（`@erp4/sdk/png`）、画作候选评估与内容校验、关卡内容与校验、线程池任务与搜索、偏好、曲线、导出器 |
| `test/unit/` | 单元测试，只靠 SDK 的 `testing` 伪造上下文；compute 在进程内加载真实任务文件执行 |
| `test/unit/player/` | 试玩器测试：jsdom（适配层、协议、取数）、`Phaser.HEADLESS`（场景）；体积上限在 `test/integration/player-size.test.ts`（要跑 vite build，归 integration 层）；自带 tsconfig（`player/` 不许引用 Node 与测试库） |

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

## 试玩器

`pnpm players:build` 生成 `dist/player/`（与源码哈希清单）。三个入口，一个构建：

| 入口 | 试玩器 | 做什么 |
| --- | --- | --- |
| `level.html` | `level_play` | 取关卡 → Phaser canvas 试玩；发 `SIZE`、`READY`，通关/失败发 `EVENT level_won` / `level_lost` |
| `level-preview.html` | `level_preview` | 取关卡 → 静态画开局棋盘，首帧渲染后发 `PREVIEW_DONE` |
| `artwork.html` | `artwork_view` | 取画作 PNG → `<img>`（blob URL，像素风缩放），不加载 Phaser |

- **适配层与场景分开**：`player/src/` 里 `host.ts`（协议，每条消息发出前过 `isPlayMessage`）、`gateway.ts`（令牌取自 `#token=`，`Authorization: Bearer`，地址取自 `location.href`）、`load.ts`（`parseLevel` 严格解析，产品不符即报错）、`clock.ts`（整数 tick 时钟）、`session.ts`（时钟 + 输入映射，持有共享的 `RunState`）、`layout.ts`（布局与点按命中）；`scene/` 只做渲染与动画。
- **输入**：点按列（含列首停车位）= 「下一刻放出该列的列首车」；每刻至多一个输入，不成立的点按（空列、停车位满）被拒绝且不记入。第一次点按只开始计时，不算操作。
- **规则只有一份**：逐刻推进的规则在 `src/shared/level.ts`：`createRun(level)` 返回 `RunState`（纯数据，可 JSON 往返），`step(run, column | null)` 原地推进一刻并返回 `StepEvent`（供场景画动画，规则不读它），`refusal(run, column)` 判定点按能否成立；`simulate` 就是对 `step` 的循环。服务端搜索、校验与试玩器跑的是同一段代码，试玩器没有自己的规则副本。
- **确定性**：结局只由 tick 与输入序列决定，与帧率无关。`Session` 结束时不再用 `simulate` 重放核对：规则同源，那一步只剩「适配层记录的输入序列」这一个可能出错的地方，而 `run.inputs` 正是 `step` 自己记下的（它与 `simulate` 的输入序列同一份数据），重放核对是自证；改由测试保证（`test/unit/player/engine.test.ts`：适配层记录的输入经 `simulate` 重放，结局一致）。一致性向量（`buildVectors()` 的全部 run）经 `Session` 按点按与帧复算：能走完的核对结局与输入序列，`invalid` 的核对被拒绝的原因与刻（`order` 不可能由点按产生）。
- **画布**：canvas 渲染器，画布 960×1280（2 倍）、CSS 缩放到 480×640（Scale FIT），高分屏保持清晰；`autoFocus: false`、`windowEvents: false` 避免沙箱里的权限警告与 `window.top` 访问。
- **错误**：取数与解析失败发 `ERROR { code, message }`（网关的 problem `code` 原样带出，其余 `PLAYER_*`），页面内同时显示文字（手机扫码没有宿主页）。

### 体积

单个入口 = html + 入口脚本 + 它预加载的块（Phaser 单独成块 `phaser-*.js`，两个画布入口共用）。上限写在 `test/integration/player-size.test.ts`，测试用同一份 Vite 配置在临时目录里现构建：

| 入口 | 实测（raw / gzip） | 上限（raw / gzip） |
| --- | --- | --- |
| `level` | 1 385 178 B / 360 272 B | 1 450 000 / 375 000 |
| `level-preview` | 1 382 152 B / 358 867 B | 1 450 000 / 375 000 |
| `artwork` | 9 729 B / 4 814 B | 20 000 / 8 000 |

Phaser 约 1.37 MB（gzip 352 kB）占了画布入口的 99%，不做裁剪（ESM 入口整体引入）；升级 Phaser 或加依赖导致超限时，先查是谁变大，再决定调上限。
