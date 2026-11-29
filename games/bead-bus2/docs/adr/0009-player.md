# B2-0009：试玩器

- 状态：草稿（2026-11-30；已按对抗审查 should-fix 5 修订；实现修订见文末，3D）
- 日期：2026-11-30

## 结论

借 ERP3 试玩器的分层（Phaser 场景只画 + 对局会话 + 规则结算核心），按 ERP4 结构重写，接平台协议 `erp4.play/1` 与只读网关。三个入口：关卡试玩、关卡预览、画作查看。规则、会话与呈现时间线都在 `src/shared/`，试玩器没有自己的规则副本；输入换成整数 tick，结局只由被接受的发车顺序决定，与帧率无关。

## 背景

- 主 agent 裁决 10：借 ERP3 试玩器结构（Phaser + 对局核心 + 规则核心），结果与帧率无关。
- ERP3 结构（`decompose/player-export.md` §1）：`player/level.ts`（读原件、建会话、接宿主协议）、`scene.ts`（Phaser 场景，参考设备 390×844，2 倍）、`targets.ts`（命中区 = 规则判定，D2-84）、`overlay.ts`（浮窗）、`clock.ts`（真实时间 → 整数 tick，单帧最长 250 ms）；`src/play/game.ts`（会话状态机）、`presenter.ts`（呈现时间线）、`src/rules/attempt.ts`（结算）。规则不另写，与出关、导出向量同一份。
- ERP4 测试版（`games/bead-bus/README.md`「试玩器」）已在平台上验证：适配层与场景分开（`host.ts`、`gateway.ts`、`load.ts`、`clock.ts`、`session.ts`、`layout.ts`）、令牌取自 `#token=`、`Phaser.HEADLESS` + jsdom 测试、体积上限测试、canvas 渲染器。

## 决定

### 1. 入口

| 入口 | 试玩器 id | 用途 | 做什么 |
| --- | --- | --- | --- |
| `level.html` | `level_play` | PLAY | 取关卡 → 读取（[B2-0003](0003-level-format-and-witness.md)）→ 会话 → Phaser 试玩 |
| `level-preview.html` | `level_preview` | PREVIEW | 取关卡 → 画开局一帧（只露前两排）→ `PREVIEW_DONE` → 沿获胜见证自动演示，通关后循环（实现修订，3D） |
| `artwork.html` | `artwork_view` | PREVIEW | 取画作 PNG → 像素放大显示，不加载 Phaser |

### 2. 分层

| 层 | 位置 | 内容 |
| --- | --- | --- |
| 结算核心 | `src/shared/rules/` | [B2-0002](0002-rules.md) §3 |
| 会话 | `src/shared/play/session.ts` | 一次尝试的状态机：输入判定表（D2:323）、时钟判定表、`onTick` 顺序「归还 → 输入 → 判定 → 时钟」、卡住与反应时间、复活与道具 |
| 呈现时间线 | `src/shared/play/presenter.ts` | 车移动、豆子路线（A1 父链）、出框曲线与人流错开、连锁起跑、归还时机；只产出可画的数据 |
| 适配层 | `player/src/` | `host.ts`（协议）、`gateway.ts`（取数）、`load.ts`（读取）、`clock.ts`（真实时间 → tick）、`targets.ts`（命中区）、`layout.ts`（参考设备 390×844 布局） |
| 场景 | `player/src/scene/` | Phaser 只画：画作、列与车、车位、豆子奔跑、浮窗 |

- 命中区就是规则判定：画面上能点的车 = `canDispatch`（D2-84）；点不可点的车给「不行」反馈与原因码（不是队首 / 看不见 / 未停稳 / 车位满 / 会超出本关车位 `waitCap`）。
- 只露前两排：位置 ≥ 2 的车画成不带颜色与座位的剪影（D2 信息表）。
- 时间：60 tps 整数 tick，单帧最多推进 250 ms；切到后台自动暂停。没有时间压力，动画速度只影响「某一刻能点什么」，不影响结局（D2-47）。

### 3. 道具

规则核心实现 D2 的复活、任选、重排、第六车位（[B2-0002](0002-rules.md)）。首版试玩器不做库存与广告：每次尝试固定给「复活 2 次、任选 2 次、重排 2 次、第六车位 1 次」，用于试手感；难度度量不计道具（D3-62）。首版露出道具（主 agent 裁决，2026-11-30）。

试玩器**执行等待上限**（agent 裁决 B2，[B2-0002](0002-rules.md) §5）：本关可用车位 `N = wait_capacity + 1`，其余开放车位画成锁定并标「本关可用车位 N」；发车会使停靠中未坐满的车超过上限时，该列不可点、给 `waitCap` 反馈。可发判定直接调规则核心的 `canDispatch`，与求解器同一条，度量口径等于玩法。锁定哪几个车位、A2 只在可用车位里选、第六车位解锁哪一个、卡住与出路怎么判，按 [B2-0002](0002-rules.md) §5。

### 4. 与平台的对接

| 对接 | 做法 |
| --- | --- |
| 声明 | `defineGame.players`：`{ id, title, products, uses, entry }`（[ADR-0029](../../../../docs/adr/0029-players-and-play-gateway.md) §1） |
| 取数 | 网关 `GET /api/play/content`（关卡原件内嵌画作，不需再取来源）；令牌在 `#token=`，以 `Authorization: Bearer` 发送；地址用 `new URL('/api/play/...', location.href)` |
| 协议 | `READY`、`SIZE { width, height }`（按参考设备宽高比）、`ERROR { code, message }`、`EVENT`、`PREVIEW_DONE`；每条消息发出前过 `isPlayMessage` |
| 事件 | `level_started { cars, columns, width, height }`、`car_dispatched { car_id, dispatched, cars }`、`level_won` / `level_failed { dispatched, ticks, revives }`、`level_restarted`（沿用 ERP3 事件名与字段，车 id 按「列号-序号」推出） |
| 错误码 | 读取失败 `PLAYER_LEVEL_INVALID`（`message` 带读取问题的第一条与总数）、渲染失败 `PLAYER_FAILED`；网关的 problem `code` 原样转报；页面内同时显示文字（手机扫码没有宿主页） |
| 构建 | 独立 Vite 根，多入口，产物 `dist/player/`；Phaser 单独成块；体积上限写成测试 |

### 5. 不做

- 按顺序试玩整册（平台推迟，[ADR-0029](../../../../docs/adr/0029-players-and-play-gateway.md) §6）。
- 美术定稿：颜色与形状是占位，几何结构按 ERP3（D5/D6 的参考版面）。
- 会话核对向量导出（引擎移植时再做，[B2-0010](0010-export-and-handoff.md)）。

### 6. 实现要点

- 任选的露出与 D2 对照实现：任选模式下露出位置 0..K−1（K = 4，D2:163-164、ERP3 `revealK`），可选的是位置 ≥ 1、停稳、满足含上限 `canDispatch` 的后排车；退出任选后恢复只露两排。实现时逐条对照 D2 输入判定表写测试。
- 锁定车位画成灰色并标「本关可用车位 N」，不画成可点。

## 理由

- ERP3 的分层已被验证，且与 ERP4 测试版的适配层一一对得上；照着分层重写，比从测试版的传送带试玩器改造更省（规则与呈现完全不同）。
- 会话与呈现时间线放 `src/shared`：导出时要用同一份会话生成核对向量（引擎移植时），试玩器测试也能在 jsdom 里复算。

## 备选方案与放弃理由

| 方案 | 放弃理由 |
| --- | --- |
| 改造测试版试玩器 | 规则、画面、交互全不同，几乎没有可复用的场景代码 |
| 试玩器内单独实现规则 | 试玩与交付不一致（[ADR-0028](../../../../docs/adr/0028-shared-rules-determinism.md) 备选方案） |
| 实时帧驱动（按帧推进物理） | 结局依赖帧率；D2 规定整数 tick |
| 试玩器做成工作台 React 组件 | 平台裁定不做游戏前端插件（[ADR-0029](../../../../docs/adr/0029-players-and-play-gateway.md)） |

## 后果与风险

- 呈现时间线（贝塞尔出框、人流错开、按曼哈顿距离计时）是 ERP3 代码自定、D2 未写（`decompose/rules.md` §9 #10）；照搬即可，但它不进规则、不进核对向量的结算字段。
- 收尾加速的生效 tick 画面层比 D2 晚 1 tick（`log.md` 11-05 待办②）：实现时按 D2 写，并写测试。
- Phaser 约 1.37 MB 占画布入口体积的 99%（测试版实测），沿用测试版的体积上限做法。

## 与平台 ADR 的关系

- 试玩器、预览、网关、令牌、CSP 与 CORS 全按 [ADR-0029](../../../../docs/adr/0029-players-and-play-gateway.md)；目录约束按 [ADR-0028](../../../../docs/adr/0028-shared-rules-determinism.md) §1（`player/` 只引用 `src/shared`、`@erp4/sdk/play`、`phaser`，`@erp4/api-types` 只许类型引用）。平台无需改动。

## 实现修订（3D，2026-11-30）

- **预览**：开局一帧画完即报 `PREVIEW_DONE`，之后沿关卡的获胜见证自动演示、通关后循环（`player/src/demo.ts`、`preview-scene`）。§1 表已按此改写。
- **新增两个共用文件**：`src/shared/play/stage.ts`（参考设备 390×844 的舞台几何：画作、6 个车位、车道、队列 4 排、道具栏，呈现时间线按它算路程，试玩器按它画与判命中）、`src/shared/play/game.ts`（一次尝试的状态机：进行中、任选、反应时间、复活浮窗、通关、失败；道具次数按 §3；点车被拒给原因）。§2 的「会话」层由 `session.ts`（结算与车位口径）与 `game.ts`（尝试状态机）共同组成。
- **呈现细节照搬 ERP3**：车走曼哈顿距离，豆子沿 A1 路线出框再走贝塞尔人流，连锁起跑，关门后离场，第六车位开放演出；收尾加速按 D2（本步开始时已进入收尾则 ×2）。手感待用户试玩校准。
- **首版不做**：暂停浮窗、速度升级、进站演出。颜色与形状仍是占位（§5）。
- **测试**：场景测试在 HEADLESS 下跑（事件、锁定车位、上限提示、道具、重来、按见证点到通关、滚轮不被拦截），D2 例 10、11 在这里测；试玩器测试单独一份 DOM tsconfig（`test/unit/player/tsconfig.json`），已列进游戏 `package.json` 的 `typecheck` 脚本。
- **体积**（测试守住）：关卡试玩 1.42 MB / gzip 370 kB，画作查看 4.7 kB。
