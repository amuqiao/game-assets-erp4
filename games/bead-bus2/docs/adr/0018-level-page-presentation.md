# B2-0018：关卡页表现合同

- 状态：已采纳（2026-12-09，用户授权无人值守自裁；经一轮对抗审查）
- 日期：2026-12-09

## 结论

把关卡页的**行为、状态、时序和反馈槽**写成一份可以移植的合同，而不只是做出一个画面。

在现有的 `rules → session → presenter → game` 之上新增一层 **cues（呈现事件流）**。它在每一步产生带类型的事件，纯数据、确定，在状态变更的地方同步产生。另外新增两份可注入的数据：**时长方案 `TimingPlan`** 和**舞台版面 `StageLayout`**。cue 映射到哪个动画槽、哪个音效槽，写在各试玩器的视图适配层里；主题只提供槽参数和界面颜色。

- **规则与机制不变。** 三个试玩器跑同一份 `src/shared`，结局只由被接受的动作序列决定（D2-47）。唯一的规则改动是任选的扣次时机：从「进入时扣」改为「发出时扣」，同时新增取消输入，规则写在 [B2-0002](0002-rules.md) 和 [B2-0012](0012-player.md)。
- **时长与几何可注入。** `presenter.ts` 的 `TIMING` 和 `stage.ts` 的常量，分别变成默认的 `TimingPlan` 和默认的 `StageLayout`，取现值。同一个被接受的动作序列，在任何方案下结局都相同，这一点写成测试。
- **三个试玩器**，都是 PLAY，都只读 W1–W3（ADR-0029 §1）：
  - `level_play`「关卡试玩」：默认，即现状；
  - `level_learn`「学习版」：灰盒画面，量化竞品的节奏与反馈，作为二创的行为参考；
  - `level_workshop`「二创」：拼豆工坊主题。
- **学习版只学行为、状态、时序和反馈槽。** 不复刻竞品的外观、图标、角色、文案和音频（§10）。音效是 WebAudio 合成的占位音，本 ADR 给出槽清单，移植方按槽换素材。
- **移植面**：`rules / session / presenter / game / cues`、两份方案和令牌读取器，是给 Cocos 和 Unity 的合同。Cocos 直接复用这些 TS；Unity 移植成 C#，用规则核对向量和 cue 金样本对拍。Phaser 场景、WebAudio 合成和主题的绘制代码不属于移植面。

## 背景

用户（2026-12-09）：

- 「复刻竞品作为试玩器 2，二创作为试玩器 3，录屏里没有的机制你需要补齐。」
- 「高仿是希望你模拟起机制作为学习版，方便试玩器 3 做参考，毕竟不可能每次重新分析视频。」
- 「不仅仅是实现游戏画面，还需要把所有机制，状态机，音效，动画相关槽位梳理清楚，方便后续移植 cocos 和 unity。」

现状：

- 会话：`Phase`、`CarView`、`RejectReason`、`Tool`、`ItemResult`。
- 呈现时间线：整数 tick，60 tps，由 `TIMING` 控制。
- 关卡状态机：`GameState`、`GameInput`、`Feedback`、`GameEvent`。
- 舞台：390×844 参考舞台。

场景直接读这些对象来画图。节奏用的是 ERP3 自定的默认值，没有量化依据。也没有一个统一出口说明「哪个动作触发哪个动画或音效」，移植时只能读场景代码去反推。

竞品录屏的观察结果（30 fps，1 帧 = 2 tick）只用来定**学习版的时长与版面初值**（§6），以及节奏层级的结论：满载最强、点击最轻，计数在点击的同一节拍内完成。录屏里没有胜利、速度升级、×2、随机排、第六车位，也没有四种机制中的任何一种。这些按竞品的设计语言补齐，标为「补齐」，不是量测值。

## 决定

### 1. 分层与移植面

```text
rules ─ session ─ presenter ─ game ─ cues     ← 移植合同（纯数据 / 纯函数）
                    ↑ TimingPlan、StageLayout（注入）
view = 视图适配（cue → 槽表、读快照画位置）+ 主题（槽参数、颜色）  ← 每个试玩器一份
```

| 层 | 职责 | 位置 | 移植 |
| --- | --- | --- | --- |
| rules | 结算、机制门槛、合法性 | `src/shared/rules/` | Cocos 复用；Unity 移植，用规则核对向量（B2-0013）对拍 |
| session | 阶段、车位占用、输入判定、可见性 | `src/shared/play/session.ts` | 同上，再加 cue 金样本 |
| presenter | 整数 tick 时间线、归还、路程；读入 `TimingPlan` 与 `StageLayout` | `src/shared/play/presenter.ts`、`timing.ts`（新增）、`stage.ts` | 同上 |
| game | 关卡状态机、输入队列、宿主事件 | `src/shared/play/game.ts` | 同上 |
| cues | 每一步的呈现事件流（§3） | `src/shared/play/cues.ts`（新增） | 同上；Unity 用金样本对拍 |
| 令牌 | 方案、版面、槽参数、界面颜色的类型，以及严格读取器（手写，做法同 `src/shared/level/format.ts`，`src/shared` 不引入 zod） | `src/shared/play/tokens.ts`（新增）；学习版、二创的数据放在 `src/shared/play/themes/{learn,workshop}.ts` | Cocos 直接 import；Unity 读导出的 JSON。JSON Schema 由测试从读取器的样例导出，供 C# 端校验 |
| 视图适配 | cue → 槽表、读快照画位置、命中区、发声 | `player/src/<试玩器>/`、`player/src/audio/`（新增） | 重写 |

约定：

1. **位置一律读快照；cue 只说「发生了什么」。** 视图只读两样东西：一是当前快照，即车和珠子的位置（由 presenter 按方案与版面算出）以及 `CarView`；二是本步的 cue 列表。视图不比较前后快照去猜事件，也不读 `Session` 的内部字段去推断动作。动画槽只负责**装饰**（抬起、尾迹、弹跳、闪光），不负责位移，所以槽里没有「行驶多久」这类与方案重复的时长。
2. **cue 在状态变更处同步产生**，不靠差分反推。变更处包括：会话的 `dispatch / arrive / depart / shuffle / claimSixth / revive / settleColumn`、时间线的 `startRun / board`、关卡状态机的状态切换。由多个状态共同决定的谓词（`pair.armed / disarmed`、`tunnel.revealed`、`dock.free`、`freeze.thawed.atFront`），由 `cues.ts` 在本步第 ③ 段结束时**对比上一步的谓词值**，做一次边沿检测。这是共享模块里的确定性计算，不是视图做快照差分。
3. **cue 的标准顺序**（不依赖 `Map` 等容器的迭代次序）：
   - 先按步内段落排：① 呈现与归还 → ② 输入（按到达先后）→ ③ 判定，再接谓词边沿 → ④ 时钟。
   - ① 段内，先按 §3 表中的**行序**（kind 序），再按对象键升序。对象键依次是：车的开局序号（`s.carIds()` 中的下标）、列号、车位号、珠子 `seq`。
   - 时间线的待生效归还（pending）是稳定的 FIFO：到期时刻相同时，按计划先后执行。
4. **信封**：`{ attempt, step, tick, kind, …字段 }`。
   - `attempt` 是第几次尝试（从 0 开始，重新开始时 +1）。
   - `step` 是 `Game` 生命周期内的全局步数，只增不减。
   - `tick` 是本次尝试内的 tick。
   - 字段只含整数、字符串、布尔值，以及它们组成的数组和扁平对象；不含坐标、颜色、毫秒。
5. **cue 只携带这一刻 `display()` 对玩家可见的信息。** 不出现剪影车和被遮车的 id；冰冻计数只对可见的冰冻车发；双车拒绝时只带可见的同伴。
6. **确定性**：同一关卡、`TimingPlan`、`StageLayout`、输入记录 → 同一 cue 序列（D2-85 的扩展）。
   - 输入记录是 `{ step, input }[]`，输入在第 `step` 步的 ② 段生效。如果某步的 ② 段里有 `restart`，同一步内排在它后面的输入作用于新的一次尝试。
   - cue 不影响规则：视图丢弃或延迟消费 cue，结局不变。
7. **时长的归属**：
   - **归还时序**放在 `TimingPlan`，由 presenter 读。它决定会话阶段何时切换：车到位、前移停稳、珠子起身与速度、满载到车位释放、第六车位开放。
   - **位移的表现时长**（离场出屏）也放在 `TimingPlan`，因为 presenter 要据此给出位置。但它不切换任何会话阶段：`isWin` 只看阶段。
   - **装饰时长**放在主题的槽参数里，presenter 和会话都不读，所以改它从结构上就不会改变结局。
8. **×2** = 视图每帧多调用一次 `game.step()`，cue 的 tick 不变。装饰动画按 tick 播放；音效限流按墙钟计时。×2 同时会把反应时间的墙钟长度减半（3 s → 1.5 s），这是预期行为。「速度升级」如果以后要做，只是换一份 `TimingPlan`。
9. **宿主事件 `GameEvent` 是 cue 的投影**，二者同一步发出：`level.started` → `level_started`，`tap.accepted` → `car_dispatched`，以此类推。`Game.feedback` 删除，原先依赖它的提示改由视图读 `tap.rejected` 和 `tool.refused`。

### 2. 状态机

「时刻」列的含义：**R** 是规则时刻，会话或状态机的状态在这一步切换；**P** 是呈现时刻，只由视图推进。

#### 2.1 关卡（`GameState`）

| 从 → 到 | 触发 | 时刻 | cue |
| --- | --- | --- | --- |
| （开局）→ `playing` | 构造 / 重新开始 | R | `level.started` |
| `playing` / `reaction` → `pick` | `tool: pick`，并且 `enterPickAny()` = done（只检查次数 > 0，不扣） | R | `pick.entered` |
| `pick` → `playing` | 点了可选的后排车，发出（这时扣一次任选） | R | `tap.accepted {via: "pick"}`、`pick.exited {reason: "chosen"}` |
| `pick` → `playing` | 点了队首车，按普通发车受理，不扣 | R | `tap.accepted {via: "column"}`、`pick.exited {reason: "front"}` |
| `pick` → 进入前的状态 | `leavePickIfEmpty()` 判定没有可选的车，不扣 | R | `pick.exited {reason: "empty"}` |
| `pick` → 进入前的状态 | 输入 `cancelPick`，不扣 | R | `pick.exited {reason: "cancel"}` |
| `playing` → `reaction` | 画面播完，并且卡住，并且（有出路或能复活） | R | `reaction.started` |
| `reaction` → `playing` | 出现可发的车 | R | `reaction.ended {to: "playing"}` |
| `reaction` → `revive` | 反应时间 180 tick 用尽，并且能复活 | R | `reaction.ended {to: "revive"}`、`revive.offered` |
| `playing` / `reaction` → `failed` | 用尽且不能复活；或卡住、无出路、无复活 | R | （在 reaction 中时先发 `reaction.ended {to: "failed"}`）`level.failed` |
| `revive` → `playing` | `revive` 输入，并且 `revive()` 成功 | R | `revive.applied` |
| `revive` → `failed` | `giveUp` | R | `revive.declined`、`level.failed` |
| `playing` / `reaction` → `won` | `isWin()` | R | `level.won` |
| 任意 → 新的一次尝试 | `restart`，任何状态下都受理 | R | `level.restarted`、`level.started`（`attempt + 1`，`tick` 归零） |

- 「进入前的状态」：从 `reaction` 进入任选，取消或无可选时回到 `reaction`，`reactionLeft` 保持原值；从 `playing` 进入，就回到 `playing`。
- 任选期间 `reactionLeft` 不走。
- 任选状态下的 `tool` 输入被丢弃，与现状相同。
- 到了 `won`，呈现继续推进：最后一辆车离场，播通关演出。通关演出何时播完、何时出现「重新开始」按钮，属于视图内部状态，不发 cue。

#### 2.2 车

| 状态（`Phase` + 呈现子态） | 进入 | 时刻 | cue | 离开 |
| --- | --- | --- | --- | --- |
| 队中隐藏（位置 ≥ 2，剪影） | 开局 / 前移 | R | — | 进入位置 ≤ 1 |
| `moving`（前移中，不可点） | 前车发出、重排、任选 | R | —（位置读快照） | 本列都到位后执行 `settleColumn` |
| `column`（可点的队首） | `settleColumn` | R | — | 点击受理 → `driving`；点击被拒 → 原地拒绝反馈 |
| 拒绝反馈（叠加态，不改 `Phase`） | 判定不通过 | R | `tap.rejected` | 视图播完 |
| `driving` | `dispatch` | R | `tap.accepted`，同一步还有 `mystery.revealed`、`freeze.ticked`、`tunnel.ticked`、`pair.disarmed`、`dock.free` | `arrive` |
| `docked` 接客 | `arrive` | R | `car.arrived` | 最后一颗上车 |
| 满载保持 | 最后一颗到车 | R | `car.full` | 过 `doorTicks` 后执行 `depart` |
| `departed` | `depart`，**车位在这一刻释放** | R | `dock.released`、`dock.free` | 驶出屏幕（快照里位置变为 null） |

关门动画由视图在收到 `car.full` 时自行安排：从 `plan.doorTicks − 槽参数 leadTicks` 开始。不另发 cue。

#### 2.3 车位

| 状态 | 进入 | 时刻 | cue | 说明 |
| --- | --- | --- | --- | --- |
| 空 | 开局 / `depart` | R | `dock.released` | 虚线框；残留对勾是装饰，不挡新车 |
| 已预约 | `dispatch` 选中这个车位 | R | `tap.accepted {docks}` | 车在路上 |
| 占用 | `arrive` | R | `car.arrived` | — |
| 第六车位·锁定 → 开放中 → 开放 | `claimSixth` / `completeSixth` | R | `sixth.claimed` / `sixth.opened` | 开放后计入开放车位 |

**空位警告是视图的判断。** 只要开放空车位数变化，`cues.ts` 就发 `dock.free {free, open}`。视图拿 `free` 和主题阈值 `warnFreeMax` 比较，决定车位框是否变红。阈值不进合同，所以换主题不改变 cue 流。

#### 2.4 珠子

| 状态 | 进入 | 时刻 | cue |
| --- | --- | --- | --- |
| 在画中 | 开局 | — | — |
| 已锁定（规则上那一格已空，画面上仍在） | A3 锁定 | R | —（锁定集合由会话给，不发 cue） |
| 起身 | `startRun`：`canDepart` 成立，再等 `beadStartDelayTicks` | P | `bead.lifted {carId, seqs[]}`（同一步、同一辆车合并为一条） |
| 走路线 | — | P | —（位置读快照） |
| 到车 | 走完路程 | R（`boarded` 变化） | `bead.boarded {carId, count, left}`（同一步、同一辆车合并） |

车上的座位数字显示 `seats − boarded`，读的是时间线的 `boarded`，不是会话的 `locked`。

#### 2.5 道具模式

| 模式 | 进入 | 退出 | 视图 |
| --- | --- | --- | --- |
| 任选 | `pick.entered` | `pick.exited {reason}` | 压暗、棋盘上移、露出 4 排、给可选车打标记、显示取消入口 |
| 重排 | `shuffle.done`（换位的车进入 `moving`，位置读快照） | 换位车全部到位 | 演出期间反应时间停走（`itemAnimationUntil`） |
| 第六车位 | `sixth.claimed` | `sixth.opened` | 开放演出 |
| 复活 | `revive.offered` | `revive.applied` / `revive.declined` | 弹窗；生效后最前面 3 辆停靠车的珠子锁满，走常规满载流程 |

### 3. cue 表

字段里的 `carId` 是 `Session` 的车 id，`dock` 是车位序号 0–5。行序就是同一段内的 kind 序（§1 约定 3）。优先级从高到低：6 局终与弹窗 > 5 满载 > 4 机制解除 > 3 揭晓 / 道具 > 2 计数 > 1 点击；它决定视觉层级和音效抢占。

| cue | 字段 | 产生时刻 | 优先级 |
| --- | --- | --- | --- |
| `level.restarted` | — | `restart`（R），排在同一步的 `level.started` 之前 | 6 |
| `level.started` | `cars, columns` | 构造 / 重新开始（R） | 6 |
| `column.settled` | `col` | `settleColumn`（R，①） | 1 |
| `car.arrived` | `carId, dock` | `arrive`（R，①） | 1 |
| `bead.lifted` | `carId, seqs[]` | 珠子起身（P，①） | 1 |
| `bead.boarded` | `carId, count, left` | 珠子到车（R，①） | 2 |
| `car.full` | `carId, dock` | 最后一颗到车（R，①） | 5 |
| `dock.released` | `dock, carId` | `depart`（R，①） | 2 |
| `sixth.opened` | — | `completeSixth`（R，①） | 2 |
| `tap.accepted` | `carIds[], docks[], via: "column"｜"pick", dispatched` | 受理点击（R，②）；双车合为一条，id 按列号升序 | 1 |
| `tap.rejected` | `carId?, reason: RejectReason｜"hidden", left?, partnerId?` | 判定不通过（R，②）。`frozen` 带 `left`；`partnerNotFront` / `noDock` 在同伴可见时带 `partnerId`；点剪影车（`hidden`）或被遮的车只给原因、不带 `carId` | 1 |
| `mystery.revealed` | `carId, color, seats` | 神秘车被发出（R，②；**发车当刻揭晓**） | 3 |
| `freeze.ticked` | `carId, left, by` | 每次发车，对每辆**可见**且仍冻结的车各发一条（R，②；`by` 普通车为 1，双车为 2） | 2 |
| `freeze.thawed` | `carId, atFront` | 可见的冰冻车剩余数归零（R，②） | 4 |
| `tunnel.ticked` | `col, left` | 本列第一排发走一辆（含任选），遮罩仍在（R，②） | 2 |
| `tunnel.opened` | `col` | 遮罩数字归零（R，②） | 4 |
| `pick.entered` | `left`（剩余次数） | 进入任选（R，②） | 3 |
| `pick.exited` | `reason: "chosen"｜"front"｜"empty"｜"cancel"` | 退出任选（R，② 或 ③） | 3 |
| `shuffle.done` | `moved`（换位的车数） | `shuffle()` = done（R，②） | 3 |
| `tool.refused` | `tool, reason: "noTarget"｜"used"` | 道具不可用（R，②） | 1 |
| `sixth.claimed` | — | `claimSixth`（R，②） | 3 |
| `revive.applied` | `carIds[]` | `revive()` 成功（R，②） | 4 |
| `revive.declined` | — | `giveUp`（R，②） | 6 |
| `dock.free` | `free, open` | 开放空车位数或开放车位数变化（R，③ 边沿） | 2 |
| `pair.armed` | `carIds[]` | 双车两辆都在队首且停稳（R，③ 边沿） | 1 |
| `pair.disarmed` | `carIds[]` | 上述条件不再成立（R，③ 边沿） | 1 |
| `tunnel.revealed` | `col, carId` | 被遮的车进入第一排（R，③ 边沿） | 3 |
| `reaction.started` | — | 进入反应时间（R，③） | 0 |
| `level.won` | `dispatched, ticks, revives` | `isWin()`（R，③） | 6 |
| `reaction.ended` | `to: "playing"｜"revive"｜"failed"` | 反应时间结束（R，③ / ④） | 0 |
| `revive.offered` | `progress, cause` | 进入 `revive`（R，④） | 6 |
| `level.failed` | `dispatched, ticks, revives, progress` | 进入 `failed`（R，③ / ④ / ②） | 6 |

规则：

- **同拍**：一次点击引起的所有计数变化，都和 `tap.accepted` 在同一步产生。视图只能用装饰延迟把它们错开 2–6 tick，不得把计数推迟到车到位之后。
- **`freeze.thawed.atFront`**：解冻那一刻，这辆车是否在位置 0。
- **`progress`**：`floor(100 × 已发辆数 / 总辆数)`。
- **`revive.offered.cause`**：由卡住时各列可见队首的拒绝原因汇总得出，优先级为 `noDock` > `frozen` > `partnerNotFront`；没有可见队首时为 `"stuck"`。它不取最近一次点击的原因，所以同一局面总是给出同一个原因。
- **口径细则**：`pick.entered.left` 是进入时的剩余次数（进入不扣）；`level.restarted` 带旧尝试的 `attempt / tick`，随后的 `level.started` 才是新尝试的 0 tick；构造时的 `level.started` 在 `step` 0；`reaction.ended` 只有表中三种去向；谓词边沿每步只比一次，同一步内的中间态（如被遮的车进第一排又在同一步被发走）不发 cue；从反应时间进入任选再取消，取消那一步的 ④ 照常走一格。
- **`bead.lifted` / `bead.boarded` 合并**：同一步、同一辆车只发一条，避免一 tick 内出现几十条事件。

### 4. 动画槽

槽只负责装饰，位移都读快照（§1 约定 1）。视图适配层把 cue 映射到槽，写成代码表 `Record<CueKind, …>`，编译器会检查是否覆盖了全部 cue；没有动画的 cue 显式写 `[]`。主题只给槽参数：时长 `durTicks`、延迟 `delayTicks`、缓动，以及槽自己的参数。

缓动只用以下标准曲线名：`linear`、`ease-out`（cubic-out）、`ease-in`（cubic-in）、`ease-in-out`（sine-in-out）、`back-out`、`bounce-out`、`sine`。延迟从触发它的 cue 所在 tick 算起。下表中学习版的时长是自拟的初值；二创只换形象。

| 槽 | 触发 cue | 语义 | 学习版初值 | 二创（工坊） |
| --- | --- | --- | --- | --- |
| `car.lift` | `tap.accepted` | 车身抬起并朝目标偏转 | 6，ease-out | 小人举起托盘 |
| `car.trail` | `tap.accepted`、`dock.released` | 行驶 / 离场尾迹 | 每 5 tick 一个点，20 tick 淡出 | 珠屑 |
| `car.doors` | `car.arrived`（开）、`car.full`（在 `doorTicks − leadTicks` 时关） | 门开 / 关 | 开 4 / 关 10，`leadTicks` 14 | 托盘开盖 / 合盖 |
| `car.full` | `car.full` | 对勾替换数字 + 光柱 | 延迟 6，对勾弹出 8（back-out），光柱 24（ease-out） | 盖上盖子 + 勾、暖光 |
| `dock.tick_linger` | `dock.released` | 车位上残留对勾 | 90，最后 20 淡出 | 一粒小珠印 |
| `dock.warn` | `dock.free`（由视图对比阈值） | 车位框全红 / 恢复 | 首帧亮红，30 ease-out 到柔红保持；恢复当 tick 变白 | 工作台边缘亮灯 |
| `car.reject` | `tap.rejected` | 拒绝反馈 | 20，放大缩小两次（sine）；`frozen` 时冰壳一起震，`partnerNotFront` 时链子一起抖 | 小人摇身体 |
| `badge.bump {target}` | `bead.boarded`（seat）、`freeze.ticked`（freeze）、`tunnel.ticked`（tunnel） | 计数变化 | seat 直接跳变；其余 12，back-out | 数字牌弹一下 |
| `freeze.crack` | `freeze.ticked` | 裂纹档位，按剩余比例分 3 档 | 瞬时 | 蜡封裂纹 |
| `freeze.shatter` | `freeze.thawed` | 碎壳；`atFront` 时再弹一下提示可点 | 22，碎片外扩、线性淡出 | 蜡封崩落 |
| `pair.link {state}` | `pair.armed`（lit）、`pair.disarmed`（dim） | 链子亮 / 灭 | 12 | 连接扣扣紧 / 松开 |
| `reveal` | `mystery.revealed`、`tunnel.revealed` | 翻牌揭晓：问号缩小、颜色铺开、数字弹出 | 6，包含在 `car.lift` 内 | 卡片绕竖轴翻转 |
| `tunnel.open` | `tunnel.opened` | 遮罩收起 | 20，ease-in | 布帘拉开 |
| `bead.pop` | `bead.lifted` | 珠子弹起离格 | 8，ease-out | 镊子夹起 |
| `pick.mode {state}` | `pick.entered` / `pick.exited` | 压暗、棋盘上移、露出 4 排、横幅、取消条、可选标记 | 进 32 / 出 24，ease-out | 工作台灯暗，镊子出现 |
| `tool.deny` | `tool.refused` | 道具按钮抖动 | 12，sine | 同 |
| `sixth.open` | `sixth.claimed` | 第六车位开放 | 时长取 `plan.sixthTicks`，ease-out | 增开一块托盘位 |
| `popup {kind, state}` | `revive.offered`、`revive.applied` / `revive.declined`、`level.failed` | 复活 / 失败弹窗开、关 | 开 8（back-out）/ 关 6；失败标题 20（bounce-out） | 同 |
| `level.win` | `level.won` | 通关演出：全部车位对勾闪一轮 → 标题弹出 → 重新开始按钮 | 24 + 16 | 熨烫 → 装框 |
| `level.transition {state}` | `level.started` / `level.restarted` | 开局入场 / 重来清场 | 直接切换 | 拼豆板铺上、珠子落板 |

`column.settled`、`car.arrived`（门以外的部分）、`shuffle.done`、`reaction.*`、`revive.applied`（锁满后走常规满载）这几个 cue，没有额外的槽，或只用到上表中已有的槽。

### 5. 音效槽

全部用 WebAudio 合成占位，没有素材文件，不提取也不复用竞品音频。层级沿用 §3 的优先级：满载最响，点击最轻。

发声规则：
- 每个槽有「并发」上限，超出时丢掉最旧的一路。
- 全局并发上限 16，满了就按优先级丢掉最低的一路。
- `sfx.tap` 保留 1 路，不会被抢占。
- 限流按墙钟计时。

| 槽 | 触发 cue | 性质（自拟占位） | 时长 | 优先级 | 并发 |
| --- | --- | --- | --- | --- | --- |
| `sfx.tap` | `tap.accepted` | 明亮、极短的噪声「嗒」 | ≤ 100 ms | 1（保留） | 2 |
| `sfx.drive` | `tap.accepted`，持续到最后一辆在途车 `car.arrived` | 轻微的颗粒行驶声；所有车共用一路 | 随行驶 | 1 | 1 |
| `sfx.board` | `bead.boarded` | 清脆的短「叮」，音高小幅随机（种子固定）；每 60 ms 最多一声 | 60 ms | 2 | 4 |
| `sfx.full` | `car.full` | 明亮的多音和弦，比点击明显更响，快起慢衰 | 约 0.5 s | 5 | 2 |
| `sfx.depart` | `dock.released` | 低频「呼」 | 250 ms | 2 | 2 |
| `sfx.reject` | `tap.rejected`（`notSettled` 静音）、`tool.refused` | 低沉的短「咚」 | 80 ms | 1 | 1 |
| `sfx.reveal` | `mystery.revealed`、`tunnel.revealed` | 短促上扬 | 120 ms | 3 | 2 |
| `sfx.pair_link` | `tap.accepted`（双车） | 两声连续的短「咔嗒」 | 90 ms | 1 | 1 |
| `sfx.counter {variant}` | `freeze.ticked` / `tunnel.ticked` | 轻「嗒」；冰冻和隧道音色不同 | 30 ms | 2 | 2 |
| `sfx.break {variant}` | `freeze.thawed` / `tunnel.opened` | 碎裂 / 收起；比满载低一档 | 250 ms | 4 | 1 |
| `sfx.tool {variant}` | `pick.entered`、`pick.exited {cancel}`、`shuffle.done`、`sixth.claimed` | 上行 / 下行短扫频、一串碎音、三音琶音 | 120–300 ms | 3 | 1 |
| `sfx.popup {variant}` | `revive.offered`、`revive.applied` | 上行堆叠 / 轻和弦 | 300–400 ms | 6 / 4 | 1 |
| `sfx.end {variant}` | `level.won`、`level.failed` | 上行琶音收和弦 / 下滑音型 | 约 1 s | 6 | 1 |

WebAudio 约定：
- 试玩器在不透明源的 iframe 里运行（`sandbox="allow-scripts"`），宿主的 iframe 属性不改。
- `AudioContext` 在 iframe 内**第一次 pointerdown 时**创建或 `resume()`，之前的 cue 不发声。
- 页面隐藏时 `suspend()`。
- 不用 AudioWorklet。
- iOS 静音键会让 WebAudio 无声，这是已知现象，不做处理。
- 样板阶段用 Playwright 在真浏览器的 sandbox iframe 里实测一次能否发声。
- 背景音乐推迟到有素材时再做。

### 6. 方案与令牌

读取器严格：缺字段、未知字段、非法值（负数、非整数）都报错，不补默认值。时长单位是 tick（60 tps），几何单位是参考像素（390×844），按原值存储，不经比例换算再取整。

```ts
interface TimingPlan {            // presenter 读取。归还时序决定阶段切换；depart 只影响位置
  carSpeed: number;               // du/tick
  driveBaseTicks: number;         // 驶向车位的时长 = clamp(driveBaseTicks + ceil(路程 / carSpeed), 1, driveMaxTicks ?? ∞)
  driveMaxTicks: number | null;
  shiftDelayTicks: number;        // 前车离开到后车起动的延迟；计入 Move.start，期间反应时钟停走
  beadSpeed: number;              // du/tick
  beadStartDelayTicks: number;    // canDepart 成立后再等多久起身
  endgameBoost: number;
  crowdSpread: number;
  doorTicks: number;              // 最后一颗上车 → depart（释放车位）
  departTicks: number;            // 离场出屏，只影响位置
  sixthTicks: number;
}

interface StageLayout {           // presenter 读路程几何；视图读全部
  art: Rect; hud: Rect; lane: Rect;
  docks: Rect[6];
  carSize: { w: number; h: number };
  columns: { centreX: number; pitch: number };   // n 列（1–6）：第 col 列中心 = centreX + (col − (n − 1) / 2) × pitch
  rows: { top: number; pitch: number; shown: number };
  tools: Rect[3];
  pickShift: number;              // 任选模式整体上移量（参考像素，只给视图用）
}

interface Theme {                 // 视图读；presenter 与会话不读
  slots: Record<SlotId, { delayTicks: number; durTicks: number; ease: EaseName } & Record<string, number | boolean>>;
  sfx: Record<SfxId, { enabled: boolean; gainDb: number; voices: number; priority: number }>;
  colors: UiColors;               // 界面颜色；车和珠子的颜色直接用画作的颜色
  warnFreeMax: number;            // 空位 ≤ 此值时车位框变红
}
```

- **默认方案**等于现在 `TIMING` 的值：`driveBaseTicks` 0、`driveMaxTicks` null、`shiftDelayTicks` 0、`beadStartDelayTicks` 0、`departTicks` 30，其余与现值相同。现在的 `max(1, ceil(路程 / carSpeed))` 是这条统一公式的特例。
- **默认版面**等于 `stage.ts` 的现值；`pickShift` 取 0（现有试玩器不上移）。
- 实现细节：槽自己的参数放在 `slots[id].params` 下（`ease` 是字符串，不与数值参数混在一层）；柔红不透明度是主题顶层的 `warnSoftAlpha`；`beadStartDelayTicks` 按每颗珠子自己的 `canDepart` 首次成立时刻起算，在等延迟的珠子不算「互相阻挡」。

**学习版方案初值**（tick = 竞品帧 × 2；能量化的取录屏量值，量不出的标「补齐」）：

| 令牌 | 值 | 依据 |
| --- | --- | --- |
| `carSpeed` / `driveBaseTicks` / `driveMaxTicks` | 学习版版面中车位间距 ÷ 8 / 14 / 50 | 近车位约 18–26 tick，远车位封顶 50（点击后 9–25 帧到位） |
| `shiftDelayTicks` | 4 | 后车落后 2 帧起动 |
| `beadStartDelayTicks` | 5 | 停靠后 2–3 帧珠子出发 |
| `beadSpeed` | 65 | 按参考舞台换算约 390 px/s |
| `endgameBoost` | 1 | 录屏中没有观察到收尾加速 |
| `doorTicks` | 70 | 满载后约 1.07 s 开始离场，车位同时释放 |
| `departTicks` | 50 | 出车位加出屏约 25 帧 |
| `sixthTicks` | 30 | 补齐 |
| `warnFreeMax`（主题） | 1 | 空位 ≤ 1 时车位框全红 |

**学习版版面**（参考像素）：
- 画作区 x 21–367，y 59–464；
- 6 个车位中心 x ≈ 35 / 98 / 160 / 222 / 285 / 351，y 约 553，宽 51，高 58；
- 车队前排上沿 y 646，排距 72；列距 65，居中；
- 道具栏 y 768–844；
- `pickShift` 114。

车位与列不对齐，车会走斜线。车位选择仍然按规则 A2，只影响呈现（§10 #2）。

**学习版颜色**（自拟灰盒）：
- 背景 `#20242B`，面板 `#2B3039`；
- 车位虚线 `#C9CED8`，警告亮红 `#E5484D`，柔红取 α 0.55；
- 对勾 `#3DD68C`；
- 冰壳 `#9FD8FF`，神秘车身 `#3A3F4B`，遮罩 `#2B2F3A`；
- 链子 `#8A8F9C`，点亮时 `#FFD166`。

### 7. 四种机制的呈现

学习版和二创的**节奏与层级相同**，只换形象。四种机制都是补齐的（竞品录屏里一种都没有），按竞品的设计语言推导：
- 决策需要的信息放在做决策的位置；
- 计数用整数跳变；
- 全局风险只给一个信号；
- 结算后的残留有时限；
- 输入不排队、不锁。

| 机制 | 点击前可见 | 学习版 | 二创 | 关键 cue |
| --- | --- | --- | --- | --- |
| 冰冻 | 颜色与座位照常显示，加剩余次数角标；第一排的冰冻车也点不了 | 浅蓝冰壳 + 角标；每次发车同拍 −1（双车 −2）；3 档裂纹；归零时碎壳 | 蜡封 + 数字，裂纹、崩落 | `freeze.ticked`、`freeze.thawed`、`tap.rejected{frozen}` |
| 双车 | 两车之间有连接；同伴在第三排及以后时，只显示伸向下方的连接 | 粗链，两辆都在队首且停稳时亮起；点其中一辆，两车同一 tick 抬起 | 连接扣 | `pair.armed / disarmed`、`tap.accepted`（两个 id）、`tap.rejected{partnerNotFront／noDock}` |
| 神秘 | 位置 0、1 只显示「?」 | 灰车 + 「?」；**发车当刻**在 `car.lift` 期间翻开 | 问号翻牌 | `mystery.revealed` |
| 隧道 | 遮罩停在本列第二排，遮住颜色与座位，显示剩余数；不挡发车 | 拱形遮罩 + 数字；本列第一排每发走一辆同拍 −1；被遮的车进入第一排时从遮罩里「开出来」；归零时卷起 | 布帘 + 数字牌，归零时拉开 | `tunnel.ticked`、`tunnel.revealed`、`tunnel.opened` |

- 揭晓时机与竞品不同：竞品在车前移进第一排时揭晓，我们按 B2-0002 R11 在发车时揭晓。学习版照我们的规则。
- 隧道遮挡区间内的车，在遮罩消失前不可任选（H4）。任选模式下，被遮的车仍显示遮罩，神秘车仍显示问号。
- 道具只动普通车：机制车和遮罩原位不动。

### 8. 三个试玩器

| 顺序 | id | title | entry | 内容 |
| --- | --- | --- | --- | --- |
| 1（默认） | `level_play` | 关卡试玩 | `level.html` | 现状：默认方案和版面；只接入 cue（替换 `Feedback`），画面不变 |
| 2 | `level_learn` | 学习版 | `level-learn.html` | 灰盒（圆角矩形 + 数字、方块珠子、虚线车位）；§6 学习版方案、版面与颜色；§4 的槽、§5 的合成音；道具栏：×2、任选（含取消条）、重排；第六车位点车位行第 6 格 |
| 3 | `level_workshop` | 二创 | `level-workshop.html` | 拼豆工坊：拼豆板、无五官的珠子小人推托盘（即车）、熨烫装框（通关）、§7 的机制隐喻；节奏用学习版方案；形象全部用 Graphics 程序绘制 |
| — | `level_preview`、`artwork_view` | — | — | 不变 |

- 声明顺序即默认顺序（ADR-0029 §1）：`levelPlayer` → `levelLearnPlayer` → `levelWorkshopPlayer`。
- 三个试玩器共用 Phaser 分块和 `src/shared`。`player-size.test.ts` 的 `BUDGET` 键集合等于 players 的 entry 集合；新增两项的上限 = 首次实测值 + 5%。
- 二创与学习版共用场景底座、cue → 槽表、命中与音效路由；只换主题（`WORKSHOP_THEME`）、画家、弹窗几何（通关后的「再做一幅」放在画框下方）和音色（木质「嗒」、熨斗「嘶」）。静态背景（木桌面、拼豆板钉阵、工作台边缘）烤成纹理。
- 二创的通关演出：游戏里板上的珠子都已被车拉走，所以 `level.win` 的第一段（`durTicks`）先让画作的珠子按原样落回板上（前 30%），再由熨斗扫过 3 条横带、珠子融合成平整色块；第二段（`titleTicks`）木框落下，过半出标题，落定才出现「再做一幅」（命中区同步，`winReady`）。
- 学习版和二创都是新页面，先做样板切片并自查截图（截图附在交付说明里，供用户确认），再铺开（CLAUDE §7）。

### 9. 移植约定与测试

| 项 | Cocos（TS） | Unity（C#） |
| --- | --- | --- |
| rules / session / presenter / game / cues | 直接复用（无 `node:*`、`Math.random`、`Date.now`）。`shuffleSeed` / SplitMix64 用到 `BigInt`：原生 iOS（JavaScriptCore）需 iOS 14+，微信小游戏按基础库版本确认 | 逐文件移植；整数 tick；见下方「数值」 |
| 令牌 | 直接 import | 读导出的 JSON，用导出的 JSON Schema 校验 |
| 动画 / 音效槽 | 重写：`tween`、`AudioSource` | 重写：DOTween / Animator、`AudioSource` + 混音组 |
| 命中区 | 按 `canDispatch` / `tapRefusal`，不另写判定 | 同 |

**数值**：
- 舍入统一用 `roundHalfUp(x) = floor(x + 0.5)`（`presenter.ts` 里具名），C# 用 `Math.Floor(x + 0.5)`，不能用 `MidpointRounding.AwayFromZero`，因为偏移量可能为负。它与 JS 的 `Math.round` 在本游戏的取值域内一致，由 T6 证明。
- 整数输入的 `Math.sqrt` 两端一致。
- 贝塞尔与 `cellCentre` 是浮点乘加。C# 端必须按 TS 的求值顺序逐项计算，并禁止 FMA 收缩（IL2CPP / clang 默认可能收缩）。金样本要在真机 IL2CPP 构建上对拍一次。
- 改成整数有理运算登记为后续项。

**验证**：

1. **规则核对向量**：沿用 B2-0013。
2. **cue 金样本**：放在 `test/fixtures/golden/cues/<fixture>.jsonl`，一行一个 cue，键按字典序排。
   - 由「小夹具关卡（≤ 8×8）+ 输入记录 + 测试内专用的 `GOLDEN_PLAN` + 默认版面」生成，单文件 ≤ 20 KB。
   - `GOLDEN_PLAN` 刻意取非默认值：`driveMaxTicks` 非空，`shiftDelayTicks`、`beadStartDelayTicks` > 0。
   - 夹具覆盖：每种机制各一、双车拒绝、任选（选中 / 点队首 / 无可选 / 取消，包括从反应时间进入）、重排、第六车位、复活（生效 / 放弃）、胜、败、重新开始、空位边沿。
   - 规则有合理改动时，用 `pnpm --filter @erp4/game-bead-bus2 golden:cues` 重新生成，并在提交说明里列出差异原因。
   - 学习版和默认方案不录金样本。
3. **本仓库测试**（只测行为与不变量，不断言可调值）：

| # | 测试 | 做什么 |
| --- | --- | --- |
| T1 | 方案无关性 | 夹具是**被接受的动作序列**：获胜见证，加一段脚本化的道具序列（重排、任选、取消、第六车位、复活）。驱动器在每个动作前，按条件等到它可受理（`tapRefusal` 为空、`canShuffle`、`pickUseful` 等），再执行。分别在默认方案、学习版方案、若干随机方案下跑（种子固定，每个字段在它的合法绝对区间内取值），结果须满足：结局相同、`dispatched` 相同、按 `seq` 排列的锁定序列 `{carId, r, c}` 相同 |
| T2 | cue 确定性 | 同一夹具、方案、版面、输入记录跑两次，cue 逐条相等；同一输入记录按不同帧切分（每帧 1、2、15 步）跑，cue 相等 |
| T3 | cue 与规则一致 | `tap.accepted` 投影 = `car_dispatched`；每辆车恰好有一次 `car.arrived`、`car.full`、`dock.released`；每辆车 `bead.boarded.count` 之和 = 座位数；`dock.free` 与 `freeDocks()` 一致；cue 中出现的 `carId` 当步都可见；同一段内的顺序符合 §1 约定 3 |
| T4 | 令牌读取器 | 缺字段、未知字段、非法值都报错；学习版和二创的令牌都能通过 |
| T5 | 主题完备 | 类型检查：cue → 槽表覆盖全部 `CueKind`；两个主题的 `slots` / `sfx` 键都等于 `SlotId` / `SfxId` |
| T6 | 重构基线 | 重构前，在若干夹具上录下「逐 tick 的车与珠子位置 + 阶段」；默认方案与版面下，重构后逐 tick 一致。这是一次性的特征测试，重构合入后改为注入固定方案、继续保留 |

不变量的准确表述：**同一个被接受的动作序列**在不同方案下结局相同。原始点击流不满足这一点，因为 `noDock` 是否被接受取决于车位何时释放，所以输入记录与方案绑定。

### 10. 与竞品的差异

规则差异只记录，不实现，一律按我们的规则：

| # | 竞品 | 我们 | 处理 |
| --- | --- | --- | --- |
| 1 | 神秘车进第一排时揭晓 | 发车当刻揭晓（R11） | 照我们 |
| 2 | 去最近的空车位 | A2 公式 | 照我们，只影响呈现 |
| 3 | 第六车位看视频解锁 | 道具，每次尝试 1 次 | 学习版画「解锁」占位，点击即 `claimSixth` |
| 4 | 速度升级、×2 | 无 | ×2 在学习版实现；速度升级不做 |
| 5 | 任意指、随机排有库存 | 固定次数（B2-0012 §4） | 照我们 |
| 6 | 复活看视频，弹窗带百分比与原因 | 复活 ≤ 2 次 | 照我们；弹窗显示 `progress` 与 `cause` |
| 7 | 空位 ≤ 1 时车位框全红 | 无 | 做成视图判断（`dock.free` + 主题阈值） |
| 8 | 队中显示总座位，停靠后显示剩余座位 | 未写明 | 做 |
| 9 | 满载约 1.07 s 后离场，并同时释放车位 | 车位在 `depart` 时释放 | 规则不变，`doorTicks` 对齐节奏 |
| 10 | 车在路上可继续点 | 前移停稳后才可点 | 一致；`notSettled` 拒绝时静音 |
| 11 | 任意指时棋盘上移、露出 4 排、标出可选车；可取消 | 露出 0..3；新增 `cancelPick`，发出时才扣次 | 做；标记形状自拟 |
| 12 | 卡住约 3 s 弹复活 | 反应时间 180 tick | 一致 |
| 13 | 失败页有主页、重新开始、分享 | 只有事件 | 学习版做「重新开始」+ 百分比 |
| 14 | 第三排被道具栏遮住，只露车顶 | 位置 ≥ 2 画剪影 | 学习版露出一小条车顶 |

不做：广告、库存、商店、分享、主页、背景音乐，以及竞品的任何图形、图标、角色、文案、音频。录屏里量不出的行为（任意指取消的过渡、无空车位时点车、胜利、随机排、第六车位）取推测值，做成可调令牌，不宣称是「复刻」。

### 11. 页面设计（正式版关卡页）

规格与线框见 [design/level-page/](../design/level-page/level-page.md)。用户 2026-12-09：「直接抄竞品布局概念就可以了，但是我们可以在 ui 和美术上设计不一样」「不需要进度条，会给玩家压迫感，本来画面就隐含了进度」「道具就在下方，几乎所有游戏都有底部道具栏」「部分数据可以考虑 hud 展示，可以重叠」「车必须是倒车入库，然后开走」「没必要考虑碰撞」。

- **布局沿用品类通行结构**：画作在上 → 候车区 → 车位 → 跑道 → 车队 → 底部道具栏。区分点放在 UI、美术、车的动作和新增概念（候车区、跑道、施工车位）上，不放在搬动区域位置上。
- **人车分流 + 倒车入库**：车位开口朝下，车从车队开上跑道、驶过车位后倒车入库，车尾朝上对着候车区；乘客从画作走下来只在候车区里走，从尾门上车；满载后车头朝下直接开出、沿跑道离场。两股流不交叉，上车路线最短。
- **单车道、不做碰撞**：入库按点击先后、速度相同，天然错开；离场与入库偶尔重叠直接穿过。碰撞与避让会让车停顿、拖慢节奏。
- **不要进度条**：画作被逐渐取空本身就是进度；卡住弹窗用画作缩略图（已完成部分点亮）代替百分比。
- **HUD 叠加**：关卡号、设置、提示气泡叠在画作上，不单独占顶栏；道具次数做成按钮角标。
- **对合同的影响**：规则不变。呈现时间线的车快照要从「位置」扩成「位置 + 朝向」，路线改为「出列 → 跑道驶过车位 → 倒车入库」「车头朝下开出 → 跑道出屏」；新增动画槽尾门开 / 关、倒车灯。实现前先改 §2.2、§4、§6 并补测试。
- **学习版（`level_learn`）只作内部参考**：它的版面比例与节奏取自竞品量测，整体相似度高，不对外发布；正式版关卡页按本节设计。

## 理由

- **cue 流**：移植时，「发生了什么」必须是能对拍的数据，而不是场景代码里的判断。
- **位置读快照、槽只做装饰**：时长只有一处来源（方案），槽数量减半，移植方不用纠结「该补间还是该读快照」。
- **映射写在视图代码里，主题只给参数**：映射有条件分支、一对多和延迟，用代码表达更直接，编译器还能检查完备性；纯数据 schema 写不下这些。
- **空位警告交给视图**：阈值属于主题，放进 cue 会让换主题改变合同。
- **扣次改到发出时**：取消和无可选退出都不需要退还路径，三种退出的口径一致；求解器不用道具，不受影响。
- **金样本用专门方案**：学习版的值要随录屏修订，金样本不能锁住它们。

## 备选与放弃理由

| 方案 | 放弃理由 |
| --- | --- |
| 视图比较前后快照来推断事件 | 同一 tick 的多个事件会丢掉先后顺序；每个引擎各写一遍判断，容易漂移 |
| `ThemeMap.cues` 写成数据映射 | 写不下一对多、条件和延迟；见理由 |
| 槽里也写位移时长 | 和方案重复，两处来源会漂移 |
| 进入任选时扣、取消时退还 | 要多一条退还路径；点队首、无可选两种退出还得各定口径 |
| 学习版改规则来对齐竞品 | 违反「规则不变」 |
| 用 zod 写令牌 schema | `src/shared` 只能引用自身（dependency-cruiser `shared-pure`），C# 也用不了 zod |
| 用 Howler.js / ZzFX 做音效 | Phaser 已经有 WebAudio 上下文和解锁逻辑；占位音只是十几个振荡器和噪声包络，用浏览器原生 API 直接写，移植时整体丢弃。引入新的运行时依赖要先改 ADR-0004 并经用户确认，代价大于收益。ZzFX（MIT，< 1 KB）留作二创正式音效的候选 |

## 后果与风险

- `Presenter`、场景和命中区要改成从注入的版面取几何，改动面比只换时长大；T6 是重构的保险。
- 学习版 `doorTicks` = 70，车位占用更久，`noDock` 和卡住的出现频率会变，但只改节奏，不改按序结局（T1）。
- Unity 端的浮点一致性，靠金样本加真机对拍兜底（§9）。
- 竞品行为里的推测项没有证据，所以做成可调令牌。
- 已知问题（本篇不改，登记到 roadmap 待议）：`hasWayOut()` 里的 `pickUseful()` 和 `canShuffle()` 不检查剩余次数，次数用完后仍会进入反应时间。
- 后续项：dependency-cruiser 增加规则，禁止 `session/presenter/game/cues` 引用 `themes/`；路线点改为整数有理运算。
