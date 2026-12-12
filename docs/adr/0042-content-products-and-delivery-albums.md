# ADR-0042：精品游戏内容：风格、素材与宣发产品，册即交付包

- 状态：已采纳（2026-12-12，用户「按建议」）
- 日期：2026-12-12
- 关联：ADR-0004、ADR-0012 §1、ADR-0013 §3、ADR-0014 §6、ADR-0017 §3、ADR-0018 §2–§4、ADR-0019 §1–§7、ADR-0020 §3、ADR-0023 §1–§3、ADR-0024 §1–§2、§5、ADR-0025 §1、ADR-0026 §1–§5、ADR-0027 §2、§10、ADR-0032、ADR-0034、ADR-0039 §3、ADR-0040 §1.6、§2.3–§2.5、ADR-0041 §4

## 结论

1. 出发点是「做出一款能上架的精品珠车需要哪些内容」，由 ERP4 提供对应的**产品**。一切围绕产品：素材库就是全部件的视图；产品都由游戏声明，SDK 给辅助函数，平台不写素材特例。
2. 产品平铺声明，按用途说明分三类（只是说明，不是新概念，§1）：**风格**（参考图、画风、参考音频、声音风格，不进游戏）、**游戏素材**（皮肤图、界面图、音效、音乐，进交付包）、**宣发**（宣发图，不进游戏包，上架前实现）。
3. 风格的件 id 就是版本；素材生产引用一件风格，风格的参考来源并入原料加锁，根 Job 把它们的摘要授予生成模块，生成模块按摘要从对象存储读取。
4. **一本槽位册 = 一个交付包 = 一次导出 = 游戏里一个同步单位**。册不分类型：包的种类由交付导出器决定，内容由册位绑定的产品决定。
5. 本次补齐：`audio` 生成模块；音频规范格式 48 kHz PCM WAV，供应商返回的压缩格式在生成侧解码、交付时由导出器转 MP3；产品声明的 `measure_content` 钩子由服务端量出 `MEASURED` 属性；九宫格；工作台的音频试听与边距预览。文案、多语言与字体不进 ERP4。

## 背景

- 一款能上架的小游戏要的内容：车、小人、珠子、场景、图标、特效与序列帧；按钮、面板、适龄提示图标等界面图；音效与音乐；游戏图标、分享卡片、商店截图与加载页。画风与音色要先定、再批量生产，并且能追溯、能换版本。
- ERP4 现状：
  - `images.generate` 不收参考图，`IMAGE_SIZES` 只有三档；没有音频生成。
  - 册位只有 `{ id, name, requirements: [{ product_id, count }] }`；导出器在导出时选（A17 `{ format }`），册上不记。
  - 导入接口 I11 只给 CLI 与测试（需求 C-items-07、§8 矛盾 5 的裁定「界面不提供」）；上限是全局 32 MiB。
  - `RefKind` 只有 `ITEM`、`GRADE`、`EVIDENCE`，证据只有图片；`ReportDocument` 没有音频块；`MEASURED` 属性没有由服务端量出的钩子。
- 用户裁定（2026-12-12，「按建议」，原话待登记进需求基线 §9）：ERP4 不复刻 game-asset-hub（下称 gaa）；从精品游戏需要的内容出发设计产品；一册一包，创建册时固定交付导出器；工作台只对可导入的产品开放导入；3D 先走图片，「3D 模型」产品等画风定下、在 Cocos 实测后再定；宣发图写进 ADR，上架前实现；文案与多语言不进 ERP4。游戏与 ERP4 只绑合同，素材侧合同是槽位清单，来源是游戏仓库的皮肤与槽表，ERP4 不读游戏仓库。

## 决定

### 1. 产品体系总表

| 用途（说明） | 产品 | 产出 | 来源角色 | 属性（`G` = `GIVEN`，`M` = `MEASURED`） | 内容 | 进册 |
| --- | --- | --- | --- | --- | --- | --- |
| 风格 | `reference_image` 参考图 | 生图 Job，或导入 | `style` → `style`，可选（生成时带的画风；导入的没有） | 名称 G；宽、高 M | `image/png` | 不进，只作来源 |
| 风格 | `style` 画风 | 画风定版 Job | `references` → `reference_image`，多件（恢复必需、随件并入原料） | 名称、版本标签 `label`、参考图张数 G | 描述、禁止事项、提示词前缀（`application/vnd.erp4.style+json`，按字段展示） | 不进 |
| 风格 | `reference_audio` 参考音频 | 生成音频 Job，或导入 | 无 | 名称 G；时长 M | `audio/wav` | 不进，只作来源 |
| 风格 | `sound_style` 声音风格 | 声音风格定版 Job | `references` → `reference_audio`，多件 | 名称、版本标签 `label` G | 音色与调性描述、生成目标响度（不作验收）、禁止事项、提示词前缀（`application/vnd.erp4.sound-style+json`） | 不进 |
| 素材 | `skin_image` 皮肤图 | 皮肤图生产 Job | `style` 必填；`derived_from_skin` → `skin_image`、`derived_from_reference` → `reference_image`，多件可选 | `target_slot`、帧数、帧宽、状态通道与状态名（可选） G；宽、高、透明 M | `image/png`（单图或横条） | 美术包 |
| 素材 | `ui_image` 界面图 | 界面图生产 Job | 同皮肤图（`derived_from_ui` → `ui_image`） | `target_slot`、帧数、帧宽、九宫格边距上右下左、状态通道与状态名（可选） G；宽、高、透明 M | `image/png`（单图或横条） | 界面包 |
| 素材 | `sfx` 音效 | 音效生产 Job | `sound_style` 必填；`derived_from_sfx`、`derived_from_reference_audio`，多件可选 | `target_slot` G；时长、积分响度、真峰值、首尾静音 M | `audio/wav` | 音效包 |
| 素材 | `music` 音乐 | 音乐生产 Job | `sound_style` 必填；`derived_from_music`、`derived_from_reference_audio`，多件可选 | 音效的全部属性 + 可循环 G、循环接缝 M | `audio/wav` | 音乐包 |
| 宣发 | `promo_image` 宣发图 | 宣发图生产 Job（**上架前实现**） | `style` 必填；`derived_from_skin` 多件可选 | `target_slot`、平台 G；宽、高 M | `image/png` | 宣发包 |

分层仅为说明：代码与界面里没有「层」的概念，产品平铺声明；产品之间的关系由来源角色（被谁引用）与册位绑定（进哪本册）体现，层可以由这两者推出，不另存（AGENTS §8「能推出的不存」）。

- 现有 `artwork`、`sprite`、`backdrop`、`level` 不动。皮肤图不叫 `sprite`，避免与现有「角色」产品撞名。
- 一个来源角色只绑一个产品（平台不改），所以衍生参考按产品拆角色。
- **量属性**：产品声明新增钩子 `measure_content(bytes) → MEASURED 属性`。导入（I11）与产件入库时都由服务端调用它量出并写入；客户端只传 `GIVEN` 属性，传了 `MEASURED` 属性即 422。参考图、参考音频是生成还是导入，由件上的 `producer_job_id` 推出。
- **帧数与帧宽是 `GIVEN`**：`measure_content` 只拿到字节，量不出帧数；帧数、帧宽、状态通道与状态名取自槽的规格，由 `validate_content` 按解码后的宽核对「宽 = 帧宽 × 帧数」、状态名一帧一个（M11 阶段 2a 落地时由 `M` 改为 `G`）。
- **槽属性**：产品声明可选 `slot_attribute`（这次的素材产品都声明为 `target_slot`），只用于筛选和自动分配时的优先顺序，不是册位的硬条件（§9）。

### 2. 素材库

素材库就是本游戏全部件的视图，界面按产品分页签；它不是产品，也不是新概念，关卡件同样在里面。每一件都是某个产品的产出，来路只有 Job 生产或导入两种。

### 3. 风格类产品

- **版本身份就是件 id**：画风、声音风格都不可变，改风格 = 再定版一件；`label` 只给人读，不查重。不设风格册：风格不进游戏，不是交付包。
- 禁止事项是自由文本，能写「参考里的竞品图（或竞品音频）只学风格类型，不照搬造型（或旋律）」，生产时并入提示词。
- 声音风格里的响度只是**生成目标值**（工序按它归一），不作验收；验收阈值只放在清单 `spec` 推出的册位条件和档位里（§8）。
- **按风格筛选、判档**走来源路径 `style.*`、`sound_style.*`（ADR-0023 §3）或 `items:search { source_item_id }`；换风格后按旧风格件 id 反查旧产物，重做哪些由用户决定。
- **恢复**：风格的参考来源已被永久清除时拒绝恢复。做法通用：来源角色声明加可选 `required_on_restore`，`style` 与 `sound_style` 的 `references` 角色打开它。

### 4. 游戏素材类产品

- **皮肤图**：车、小人、珠子、场景、图标、特效贴图、序列帧横条。3D 风格的素材先以「3D 渲染出的图片」走皮肤图。
  - **序列帧**：生成时按帧网格排版（如 2×2、3×3，选与 `IMAGE_SIZES` 三档最贴近的网格），一次买一张；再由「网格转横条」工序按帧切分、重排成交付横条并核对帧数与帧尺寸。所用网格布局写进报告。逐帧生成再拼是备选，验证时量一次帧间一致性与费用。
- **界面图**：按钮、面板、标签底、适龄提示图标。与皮肤图分开，因为九宫格边距只有界面图需要。
  - 九宫格边距（上、右、下、左）是 `GIVEN` 属性，取自槽的规格；册位规格与条件都包含边距。生产时按交付尺寸与边距生成，四角与边带由工序规整。
  - **状态**：沿用游戏现有皮肤合同。默认一张图，按下等效果由程序表现；设计上需要不同外观的状态（如 disabled、checked、按比例选帧）用可选的帧数与状态通道表达，交付成横条，与皮肤图的横条合同一致。
- **音效**：时长、积分响度、真峰值、首尾静音都是 `MEASURED`。游戏侧音效槽可以是「合成」或「音频文件」两种实现（§13）。
- **音乐**：在音效的属性上加「可循环」（`GIVEN`）与循环接缝读数（`MEASURED`）。

### 5. 宣发类产品（上架前实现）

- `promo_image` 用于游戏图标、分享卡片、商店截图、加载页。软著、版号材料里的截图用宣发包导出的商店截图覆盖，不另做。
- 「平台」指上架平台（微信、抖音等）；平台宣发规格清单来自游戏仓库（与 §10 同一清单格式），尺寸与比例写在槽的规格里，不写死在平台。比例超出 `IMAGE_SIZES` 三档时用「裁切或外扩」工序。其余细节上架前实现时再补。
- 宣发包由宣发导出器按平台分目录；册位可手动设，也可绑定平台宣发规格清单。

### 6. 生产与参考输入

- **原料并入**：哪些来源随件一起被消费，由来源角色的 `propagate: true` 声明（与恢复约束 `required_on_restore` 分开：后者只管恢复）。生产与批量的受理钩子对每个「顶层参数是单件件引用」的参数，把该件 `propagate` 角色的直接来源并入本 Job 的 `job_inputs`（角色 `<参数>.<来源角色>`，如 `style.references`）并同样加锁（`lockAlive`）；游戏用 `ctx.readInput("style.references", i)` 读取（按来源顺序，件的来源建好后不变，读时按来源解析）。普通与组合类型不并入（它们没有输入读取）。SDK `attachedInputRoles` 从参数 schema 与产品声明静态推出这些角色，引擎与测试夹具共用。
- **传给生成模块**：`images.generate` 与 `audio.generate` 都收 `references: [{ sha256 }]`。受理时把并入件的 `{ item_id, sha256 }` 写进依据 `image_references`（批量取全部条目的并集；子 Job 继承，只能用其中的；已有授予的根下再受理的生产只能用其子集），子 Job 的受理钩子只放行其中的摘要（否则 `IMAGE_REFERENCE_NOT_GRANTED`）。参考通道只发 PNG：并入的件不是 `image/png` 时受理即拒 `IMAGE_REFERENCE_MEDIA_TYPE`（422）；阶段 3 声音风格并入音频参考时，按媒体类型分开授予键（音频另用自己的键），不再把非图片件当图片参考拒掉。生成模块只在决定发送之后、标记发送之前按摘要（`blobKey`）从对象存储读原件并核对摘要，读不到即 `IMAGE_REFERENCE_MISSING`（不可重试，未付费）；接手已付费的发送不读参考。不另设 host 端口：授予在依据里冻结，读取只用平台对象存储，`images`、`audio` 都不依赖 `items` 包。游戏代码先 `readInput` 取摘要再提交生图。`images.custom` 不开放 `references`。
- 模型字典加能力标记：支持参考（最多张数）、原生透明、最长时长、可循环、**返回格式**。冻结的模型总是压过 `model?` 参数，所以能力在受理时判得准：生产与批量的根受理按冻结模型核对并入的参考张数（批量按最大的单个条目），`images.generate` 子 Job 受理再按自己的请求核对，`images.custom` 受理核对透明；不支持即 `IMAGE_MODEL_UNSUPPORTED`（422，不可重试），不静默降级。
- **工序**（SDK 普通函数，带身份常量写进报告，不登记成工艺，每处只有一种做法，过不了 ADR-0027 §10）：缩放与留白（出图只有 `IMAGE_SIZES` 几档）、网格转横条、九宫格规整、裁切或外扩（宣发）、音频规整（解码、重采样到 48 kHz 并转规范 WAV、响度按生成目标归一、修首尾静音）。
  - 图片工序在 `@erp4/sdk/png`（M11 阶段 2a）：面积平均缩放 `resizeRgba`（预乘 alpha）；网格挑选 `pickGrid`（放得下 N 帧、行列各不超过 4，格的宽高比与帧的对数偏差加空格代价最小）；网格转横条 `gridToStrip`（透明底：各帧按内容框共同比例缩放、底边居中留白，即脚底基线对齐；不透明：按帧宽高比居中裁切铺满；读出空格、多画的格与触边，该有内容的格为空由游戏判失败）；九宫格规整 `nineSliceFit`（按 `min(源宽 / 宽, 源高 / 高)` 量出源上的边距，四角等比、边带单向、中心双向，再把边带沿拉伸方向取平均，读出规整前的残差）。身份常量 `RESIZE_PROCESS`、`GRID_STRIP_PROCESS`、`NINE_SLICE_PROCESS`。
  - 衍生参考（`derived_from_*`）目前只作来源：授予只给 `propagate` 并入的件，直接引用的件要经参考通道交给生图需改授予规则（roadmap 待议）。
- 证据记所用参考的件 id 与摘要；报告记生效提示词、供应商与模型、工序身份、网格布局。

### 7. `audio` 模块

- 新业务模块 `audio`（schema `audio`；表 `audio.calls`、`audio.evidence`、`audio.settings`），与 `images` 平行。依赖：`audio` → `jobs`；`production` → `audio`；`items` → `audio`（导入时钉住、件永久清除时解钉），与 `items` → `images` 对称。
- 平台 Job 类型 `audio.generate`（`INTERNAL`、叶子）：参数 `{ kind: SFX | MUSIC, prompt, duration_ms, loop, references?, model? }`，结果 `{ evidence_id, model }`；一个 Job 只买一段。音效、音乐与参考音频都用它。证据存供应商原始返回，规范 WAV 由工序产出。
- 供应商：`FAKE`（免费、确定性）、音乐模型供应商、音效模型供应商；具体厂商接入前核对商用条款、价格、返回格式与模型能力，写进模型字典。每游戏设置 `/audio-settings`，根受理冻结 `{ provider, model }`（同 ADR-0019 §1–§2）。
- **只买一次与熔断**照搬 ADR-0019 §3–§4 的状态机与同根咨询锁；按次计价的静态价格表；免费供应商不记 `cost`；付费调用的授权同 ADR-0039 §3。
- **证据**：7 天过期，被报告引用即钉住、件永久清除时解钉（同 ADR-0019 §5、ADR-0018 §4）；按游戏定时清理，做法同 `images.purge_evidence`（ADR-0017 §3）。`RefKind` 加 `AUDIO_EVIDENCE`，开发期把 `EVIDENCE` 改名为 `IMAGE_EVIDENCE` 与之对称；`ReportDocument` 加 `AUDIO` 块（`{ title?, clips: [{ label, caption?, highlight?, source: { kind: "AUDIO_EVIDENCE", evidence_id } }] }`），供报告列出候选与被选中的一段。
- **体积**：内容上限改为按产品声明（产品 `media` 加 `max_bytes`，缺省沿用现行 32 MiB），音乐产品声明更大的上限。导入（I11）与产件按同一值校验：I11 的 multipart 要求 `metadata` 字段在前，服务端先读出产品再按该产品的上限收文件（文件先到即 400 `INVALID_REQUEST`、不读完），全局上限改为按产品生效；报告部分仍按缺省上限。

### 8. 音频属性的量法

- 规范格式只有一种：48 kHz PCM WAV。量法只支持这一种采样率，收到别的采样率直接报错；导入只收这一格式。
- 量法写成 SDK 普通函数（`@erp4/sdk/audio`，纯 TS、确定性）：WAV 读写、积分响度（EBU R128，K 加权与门限）、真峰值（过采样）、时长、首尾静音、循环接缝（首尾拼接处的电平跳变与波形连续性）。音频产品的 `measure_content` 调用它们。
- 读数是 `MEASURED` 属性（ADR-0023 §1）。验收阈值（响度区间、真峰值上限、静音上限、接缝上限）只放在清单 `spec` 推出的册位条件与档位条件里，不写死在量法里，也不放在声音风格里。
- 不登记成尺子：每个读数只有一种口径。出现要并存比较的多种口径（如另一种响度标准）时，才按 ADR-0027 §10 ② 登记，并写明理由。

### 9. 槽位册即交付包

**规则**：一本槽位册 = 一个交付包 = 一次导出 = 游戏里一个同步单位。包按谁消费、何时加载（首包或远程）、多久更新划分。册不分类型。

| 册（包） | 册位绑定的产品 | 交付导出器 | 册位来路 | 加载 |
| --- | --- | --- | --- | --- |
| 关卡包 | `level` | 游戏的关卡导出器 | 手动 `:set-slots` | 现在一本；以后按发布节奏拆 |
| 美术包 | `skin_image` | 皮肤导出器 | 清单（皮肤 × 包） | 首包或远程，由游戏划分 |
| 界面包 | `ui_image` | 皮肤导出器 | 清单（皮肤 × 包） | 首包 |
| 音效包 | `sfx` | 音频导出器 | 清单 | 首包 |
| 音乐包 | `music` | 音频导出器 | 清单 | 远程 |
| 宣发包 | `promo_image` | 宣发导出器（按上架平台分目录） | 手动，或绑定平台宣发规格清单 | 不进游戏 |

| 项 | 现状 | 本 ADR |
| --- | --- | --- |
| 导出器 | 导出时在 A17 选 `format`，册上不记 | **改动**：创建册时必填交付导出器 `exporter`，它决定同步单位、`:apply-manifest` 与 `pack.json`。A17 的 `format?` 改为可选：不填用册上的；填别的即同一修订号的**投影**（如 bead-bus2 的 `port`、通用 `zip`） |
| 册位字段 | `id`、`name`、`requirements` | 加交付规格 `spec`、条件 `conditions`（只看规格：宽、高、帧数、透明、边距、状态通道、时长与响度区间等；可再加 `style.*` / `sound_style.*` 来源路径条件；复用 ADR-0023 §3）、状态 `state: ACTIVE \| STALE` |
| 发布 | 至少一格且填满 | 填满，且每格满足册位条件（`ALBUM_SPEC_UNMET`），且没有失效册位（`ALBUM_SLOTS_STALE`） |
| 放件与分配 | 按产品 | `:set-cells` 不满足条件 → `CELL_SPEC_MISMATCH`；A19 候选、`recommended_first`、曲线分配的候选读取、`:apply-plan` 都按条件过滤。**分配优先**是通用参数：产品声明了 `slot_attribute` 时，平台算子优先挑「该属性值 = 册位名」的件；平台代码不认识 `target_slot`，不是硬条件（改名迁移与一图多用都成立） |
| 导出包 | 游戏导出器自定 | 带 `pack.json`（册 id、修订号、发布时间、实际导出器、清单摘要），由导出器写，SDK 提供纯函数 `packManifest(snapshot)`；`ExportSnapshot.album` 加 `exporter` 与 `manifest` |
| 导出上限 | 512 MB，按快照计 | 按导出器的**输出**计算；导出器可声明 `needs_source_bytes: false`（如只写清单、转码只读格内件），快照就不载入来源件字节。导出器可声明线程池任务 `task`（音频转码用） |

- 条件只在放件、分配、发布、导出时核对：已在格里的件因清单变更不再合规，只在重新发布或导出时拦下。
- 册上的导出器被游戏删掉时，发布与导出报 `EXPORTER_NOT_FOUND`，配置检查器告警（ADR-0013 §3）。
- **关卡包**：唯一的影响是建册时选交付导出器，其余格式照旧作为投影导出。拆主线时要给曲线分配算子与导出器加起始位置参数（曲线按册内第 k 个条目取第 k 行，ADR-0026 §4）。
- **不建发行清单**：每个包有 `pack.json`，游戏仓库提交同步结果，Git 历史就是发行记录与回滚依据。

### 10. 槽位清单与 `POST /albums:apply-manifest`

一份清单对应一个包，由游戏从皮肤与槽表导出，覆盖美术、界面、音效、音乐四类（宣发包另用平台宣发规格清单，同一格式），经 HTTP（CLI 用 `erp4 api`）上传；ERP4 不读游戏仓库。程序画、合成音的槽不进清单；游戏侧对账：每个槽要么在清单里由包交付，要么登记为程序实现。

```text
{
  format: "erp4.slot-manifest/1",
  game_id, pack,                 // 包键，如 <皮肤>.<包名>、sfx.main、promo.<平台>
  digest,                        // 本清单内容的摘要
  slots: [{
    name,                        // 槽名，包内唯一；字符集与导出文件名规则对齐（单段，无 / \ .. 与控制字符）
    renamed_from?,               // 改名迁移：沿用旧册位的 id、格与件
    product_id,
    spec: {                      // 按产品校验
      // skin_image：frame_width, frame_height, frames, alpha
      // ui_image：width, height, alpha, slice: { top, right, bottom, left }, frames?, channel?
      // sfx / music：duration_ms, loop, 响度与真峰值区间（验收阈值）
      // promo_image：width, height, platform
    }
  }]
}
```

- 一个槽对应一个册位、一格、一件；条件由 `spec` 推出。
- **绑定**：未删除的册上 `(game_id, manifest.pack)` 唯一；复制册不复制清单绑定。
- **应用**：按 `pack` 找册，没有就建草稿册，导出器取请求里给的并固定在册上。已存在的册导出器不一致 → 409 `ALBUM_EXPORTER_MISMATCH`；绑定册已删除 → 409 `ALBUM_DELETED`；已发布 → 409 `ALBUM_PUBLISHED`，先撤回。要求 `If-Match`（新建时不要）；带 `base_digest`（上次应用的摘要），不符 → 409 `ALBUM_MANIFEST_DIGEST_MISMATCH`。
- **比对**：按槽名（先按 `renamed_from` 改名）。新增建册位；规格变了更新条件，已放的件不再满足时列为冲突、不自动移出；清单里没有的槽**不删**，标为 `STALE`。成功后修订号 +1，审计 `ALBUM_APPLY_MANIFEST` 写入差异；`validate_only=true` 返回同一份差异，不写库。
- 绑定了清单的册，`:set-slots` 只允许移除 `STALE` 册位。

### 11. 解码、交付转码与新依赖

- 音频件统一存规范格式 48 kHz PCM WAV（§8）。供应商返回 MP3 或 OGG 时，生成侧由音频规整工序解码再重采样。
- 交付格式由导出器决定，推荐 MP3：微信小游戏 `InnerAudioContext` 的格式表里 iOS、Android 都支持 mp3、m4a、aac、wav，ogg 只有 Android 支持；抖音小游戏官方文档未列格式，同为 `tt.` 接口的飞书文档列 MP3、WAV、M4A。MP3 是两端都有依据的公共格式，落地前在两端真机各验一次。
- 转码由音频导出器的线程池任务 `task` 执行（ADR-0026 §5 的触发条件已到），由游戏声明，不放进平台。
- 解码器与编码器都是新运行时依赖，**待过 ADR-0004 门槛**；要求 JS 或内联 WASM 的 npm 包，不用 ffmpeg 等外部二进制。候选：

| 用途 | 候选 | 许可（准入时复核） |
| --- | --- | --- |
| MP3 解码 | `mpg123-decoder`（wasm-audio-decoders 系列，mpg123 编译成 WASM，可在 Node 运行） | 封装 MIT；mpg123 为 LGPL-2.1 |
| OGG Vorbis 解码 | `@wasm-audio-decoders/ogg-vorbis`（同系列，libvorbis） | 封装 MIT；libvorbis 为 BSD-3 |
| MP3 编码 | `@breezystack/lamejs`（lamejs 的维护分支，纯 JS）；或 `@mediabunny/mp3-encoder`（LAME 编译成 WASM） | lamejs 系 LGPL-3.0；mediabunny 封装 MPL-2.0，LAME 部分 LGPL |

- MP3 编解码的可用实现都源自 LGPL 库；它们只是本机工具的依赖，不随游戏分发，产出的音频不受其约束。

### 12. 工作台

- **导入**：产品声明加可选 `importable: true`，工作台只对这样的产品显示导入入口，这次是 `reference_image` 与 `reference_audio`。这是前端职责：I11 服务端合同不变（除按产品的上限与 `metadata` 在前），CLI 与测试照旧可导入任意产品（客户端不能传 `MEASURED` 属性，所以没声明 `measure_content` 却有必填 `MEASURED` 属性的产品只能由产件给出，导入时 422 并指出原因）；「哪个产品给导入入口」不属于 ADR-0041 §3 的硬判据，服务端已按媒体类型、`validate_content` 与 `measure_content` 把关。前端在打开导入对话框时生成一次 UUID 作 `import_key`，只保证网络重试幂等（同一个文件可以换名字、换产品再导入）；重试拿回的件（`200`）已在回收站时单独提示「该文件对应的件在回收站」，不算导入成功；上限前端提前提示，文件类型以服务端嗅探为准，`X-Client` 已覆盖 multipart。
- **JSON 原件按字段展示**：产品声明可选 `media.fields: [{ key, title }]`（只限 JSON 媒体类型），件详情的原件按这些字段与标题显示（antd `Descriptions`），不显示 JSON 原文；画风、声音风格声明它。前端不认具体产品。
- **横条原件按帧展示**：产品声明可选 `media.frames: { count, labels? }`（只限图片媒体类型）：帧数取自哪个必填 `INTEGER` 属性、各帧状态名取自哪个 `LIST`（`STRING`）属性。件详情据此显示「帧 / 播放 / 原图」，素材库「对比」据此同步并排；帧尺寸从图本身量（自然宽 ÷ 帧数）。皮肤图、界面图声明它。前端不认具体产品（M11 阶段 2a）。
- **来源图墙**：件详情的原件区把「来源产品是图片」的来源按角色、按位置排成图墙（antd `Image.PreviewGroup`，点开全屏左右切换）；画风即参考图墙，皮肤图即衍生参考。缩略图沿用 ADR-0024 §4「沿来源找最近一张图」（层级、角色声明顺序、位置），画风的缩略图因此是第一张参考图，不另写规则。
- **音频**：列表与件详情（ADR-0034）可播放；并排试听 2–4 件（同一播放条，切换时保持进度）；报告的 `AUDIO` 块可播放候选。
- **界面图**：边距预览（按几种目标尺寸拉伸显示，标出四条边距线）。
- **波形缩略图**：音频产品的 `measure_content` 量属性时顺带画一张波形 PNG，作为产件的附带图交平台存成该件的缩略图来源（列表、卡片与抽屉头部显示它）；这补上需求 C-items-04「列表与卡片有缩略图」对音频件的缺口——ADR-0024 §4 只认图片原件与图片来源，音频件没有图可找。波形图是量出来的确定结果（同内容同图），不是属性，也不进报告；具体存法（附件还是派生对象）在阶段 3 落地时定。

#### 各产品的件详情与报告

件详情按 ADR-0034 §8 的顺序（头部 → 关键属性条 → 原件 → 报告 → 全部属性 → 来源链 → 所在册位 → 操作记录）；报告按 ADR-0023 §2：结论（「要求、实测、判定」对照）常显，其余按生产链路一步一节、收起、带一句结论，内部 id 只在收起的生效配置里。关键属性 = 属性声明的 `key` 加 `summary_attributes`；报告各节由游戏在产件时组装，平台只渲染。只用现成组件（antd `Image.PreviewGroup`、`Descriptions`）；自写部件走 ADR-0032 §2 白名单与行数门禁。

| 产品 | 关键属性 | 原件预览 | 报告各节 | 缩略图 | 落地 |
| --- | --- | --- | --- | --- | --- |
| 参考图 | 宽、高 | 原图，按像素放大，点开全屏 | 生成的：结论（出图尺寸、带不带画风）→ 生成（生效提示词、模型与参数、画风版本与参考摘要、出图证据）；导入的：无报告 | 原图 | 阶段 1 |
| 画风 | 版本标签、参考图张数 | 按字段（描述、禁止事项、提示词前缀）+ 参考图墙 | 结论（参考张数）→ 定版（选中的参考、写入的说明） | 第一张参考图（沿来源） | 阶段 1 |
| 皮肤图 | 目标槽、宽、高、帧数、透明 | **横条原图**全屏、按像素放大、不平滑；**帧视图**按帧切开标 1…N，可叠网格与脚底基线；**播放**：播放、暂停、循环、单步前后、速度可调（默认 8 fps，只在预览里，不保存）；**洋葱皮**：上一帧半透明叠在当前帧下；**背景**：棋盘格 / 深 / 浅切换；**并排**：2–4 件同步播放对比；来源图墙（衍生参考） | 结论（槽的规格：尺寸、帧数、透明）→ 生成（生效提示词、模型、画风与参考摘要、网格布局、出图证据）→ 网格转横条（切分与重排、帧数与帧尺寸核对）→ 规整（缩放与留白） | 原图 | 阶段 2a |
| 界面图 | 目标槽、宽、高、九宫格边距、帧数 | 同皮肤图；状态帧按件的状态名属性 `states`（取自清单 `spec` 的状态通道）标注，不按序号；另有边距预览（几种目标尺寸拉伸，标四条边距线） | 结论（尺寸、边距、状态帧）→ 生成 → 九宫格规整 → 横条（有状态时） | 原图 | 阶段 2a（边距预览 2b） |
| 参考音频 | 时长 | 播放条 | 生成的：结论 → 生成（提示词、模型、证据）；导入的：无报告 | 波形图 | 阶段 3 |
| 声音风格 | 版本标签、参考张数 | 按字段（音色与调性、生成目标响度、禁止事项、提示词前缀）+ 参考音频列表（可播放） | 结论 → 定版 | 波形图（第一段参考） | 阶段 3 |
| 音效 | 目标槽、时长、积分响度、真峰值 | 播放条 + 波形；并排试听 2–4 件 | 结论（时长、响度、真峰值、静音，对照槽的规格）→ 生成（提示词、模型、参考、证据 `AUDIO` 块）→ 规整（解码、重采样、归一、修静音） | 波形图 | 阶段 3 |
| 音乐 | 音效的关键属性 + 可循环、循环接缝 | 同音效，另可循环播放听接缝 | 同音效，结论加循环接缝 | 波形图 | 阶段 3 |
| 宣发图 | 目标槽、平台、宽、高 | 原图，按平台尺寸框线 | 结论（平台尺寸与比例）→ 生成 → 裁切或外扩 | 原图 | 上架前 |

皮肤图与界面图的帧视图、播放、洋葱皮、并排同步只是前端预览：不新增产品与属性，播放速度不保存。新增的自写部件 `FrameView`、`FramePlayer`、`FrameCompare` 已在 ADR-0032 §2 白名单登记（M11 阶段 2a 实现，行数门禁同样生效）。

### 13. 游戏仓库要配合的合同

- 皮肤的 sprite 登记补帧宽与帧高；新增「界面图」登记，带九宫格边距，沿用 sprite 的帧数与状态通道。
- 音效槽支持「合成」或「音频文件」两种实现；新增音乐槽。
- 清单覆盖美术、界面、音效、音乐四类，按包导出；上架前补平台宣发规格清单；同步结果提交进游戏仓库。

### 14. 接口（ADR-0041 §4）

| 改动 | 类别 | 准入 |
| --- | --- | --- |
| `POST /albums:apply-manifest` | **新增** | ① 给 A2、A6 加参数不行：按槽名比对、改名、失效与冲突是业务判定；② 让 CLI 逐条调 A6 会在客户端复刻判定。`JUDGE`、`SAME` |
| `GET /audio-evidence`、`GET /audio-evidence/{evidence_id}/content`、`GET /audio-settings`、`PUT /audio-settings` | **新增**（与 M1–M4 同形） | 新模块的资源本身；① 给 `/image-evidence` 加媒体参数会让 `images` 拥有音频数据，违反模块归属。`STATE`、`BYTES`、`SERVER` |
| A2 加必填 `exporter`；A17 `format` 改可选；`Album` 加 `exporter`、`manifest`；册位加 `spec`、`conditions`、`state`；新原因与码 `ALBUM_SPEC_UNMET`、`ALBUM_SLOTS_STALE`、`CELL_SPEC_MISMATCH`、`ALBUM_EXPORTER_MISMATCH`、`ALBUM_MANIFEST_DIGEST_MISMATCH`；音频设置码 `AUDIO_MODEL_UNKNOWN`、`AUDIO_PROVIDER_NOT_CONFIGURED`（同生图） | 现有接口改字段 | §18 |
| I11：multipart 要求 `metadata` 在前、上限按产品；传 `MEASURED` 属性即 422 | 现有接口改校验 | §18 |
| `Product` 加 `importable`、`media.max_bytes`、`media.fields`、`media.frames`、`slot_attribute`、`measure_content`；来源角色加 `required_on_restore`；导出器声明加 `task`、`needs_source_bytes` | 注册数据字段 | §18 |
| `images.generate` 加 `references`；新类型 `audio.generate` | Job 参数 | 不是 HTTP 端点 |
| 枚举：`RefKind` 的 `EVIDENCE` 改名 `IMAGE_EVIDENCE`、加 `AUDIO_EVIDENCE`；`ReportBlockKind` 加 `AUDIO`（同时补上已有的 `IMAGES`）；`ObjectKind` 加 `AUDIO_SETTINGS`；`AuditAction` 加 `ALBUM_APPLY_MANIFEST`、`AUDIO_SETTINGS_UPDATE`；新 `AudioProvider` | 平台枚举 | §18 |

### 15. 不做

- **文案与多语言**：不进 ERP4，留在游戏仓库的数据文件里，包括健康游戏忠告、隐私政策、用户协议。理由：文案是用户反复手改的数据，不是「生成 → 挑选 → 交付」的产物；翻译与校对跟着游戏版本走，放进 ERP4 只会多一道同步；游戏仓库已有数据文件与自动检查。
- **字体**：不做成产品。用系统字体，或游戏仓库里一份已授权的字体文件。理由：字体是选用与授权问题，不是生成产物，一款游戏只有一两份、几乎不变，没有挑选与判档。
- 软著、版号材料的截图：用宣发包的商店截图覆盖（§5）。
- 来自 gaa 的：项目、版本、审核、CLI、Godot 导出、图集、设计稿工作空间。

### 16. 按触发条件延后

| 能力 | 触发条件 |
| --- | --- |
| 宣传视频、录屏素材（产品 `promo_video`） | 上架准备阶段 |
| 去背景 | 接入不支持原生透明的图像供应商 |
| 色板 | 画风加色板字段且有档位或册位条件引用 |
| 看图提炼风格 | 手写风格说明成为瓶颈（前置：`texts.generate` 收图片输入） |
| 导入 JPEG、WebP 与非 WAV 音频 | 需要导入这些格式的参考（音频解码在生成侧已经需要，§11；图片解码依赖另过 ADR-0004） |
| 3D 模型产品 | 画风定下来、在 Cocos 实测 3D 方案后（另起 ADR） |
| 动画产品（骨骼动画、带逐帧时长或锚点的帧动画） | 精品版要用骨骼动画（Spine 等）交付、或帧动画需要逐帧时长与锚点；在此之前帧动画就是 `frames > 1` 的皮肤图（由已定的静态皮肤图经 `derived_from_skin` 衍生，播放速度与循环是游戏皮肤登记里的表现参数，不进 ERP4）；3D 动画并入 3D 模型产品 |
| 帧抖动检查 | 第一批真实序列帧出现帧间漂移 |
| 检测尺子（音频属性以外） | 读数有了消费方（档位或分配），按 ADR-0027 §10 登记 |

### 17. 来自 gaa 的经验值（令牌初值与注意事项）

- 出图接口拒绝过小的方图：小图按合法尺寸生成再缩放。
- 不支持原生透明的模型被要求画「透明」会画出假棋盘格：只能出纯色底再去背景。
- 视觉模型看不到 alpha：给模型看的预览先合成到已知底色，并附程序算出的透明读数。
- 音频响度目标、真峰值上限、首尾静音是可调令牌（gaa 用过的初值：音效约 −14 LUFS、音乐约 −16 LUFS、真峰值不高于 −1 dBTP）；音乐模型不擅长写实短音效；音乐与音效的最终验收由人试听。

### 18. 受影响的现有决定

| 决定 | 改什么 |
| --- | --- |
| ADR-0004 | MP3、OGG 解码器与 MP3 编码器（新运行时依赖，待准入，§11） |
| ADR-0012 §1 | 新模块 `audio` 与表；依赖 `production` → `audio`、`items` → `audio` |
| ADR-0013 §3 | 配置检查器加「册上导出器已不存在」「音频供应商未设置」 |
| ADR-0014 §6、ADR-0018 §2–§4 | 产件受理把风格的直接来源并入 `job_inputs`；根 Job 在依据里授予参考摘要，生成模块按摘要读对象存储；音频证据的过期与钉住 |
| ADR-0017 §3 | 音频证据按游戏定时清理，同 `images.purge_evidence` |
| ADR-0018 §3、ADR-0024 §1、§5 | 界面可导入 `importable` 产品；`MEASURED` 属性由服务端 `measure_content` 量出写入；内容上限按产品；`items:import` 的 multipart 要求 `metadata` 在前，全局上限改为按产品生效 |
| ADR-0019 §1–§7 | `images.generate` 加 `references`；音频生成照搬只买一次、熔断、证据与费用；证据记参考摘要；模型字典加返回格式 |
| ADR-0020 §3 | 来源角色声明了 `required_on_restore` 时，来源已被永久清除即拒绝恢复 |
| ADR-0023 §1–§2 | 产品声明加 `importable?`、`media.max_bytes?`、`media.fields?`、`media.frames?`、`slot_attribute?`、`measure_content`；来源角色加 `required_on_restore?`、`propagate?`；`ReportDocument` 加 `AUDIO` 块 |
| ADR-0026 §1–§5 | 册固定交付导出器、导出可投影；册位 `spec`、`conditions`、`state` 与清单绑定；发布、放件、候选、分配、应用方案按条件把关；按 `slot_attribute` 的通用分配优先；`:apply-manifest`；`pack.json`；§5 导出上限按输出计、`needs_source_bytes`、音频导出器的转码 `task` |
| ADR-0027 §2 | SDK：各产品辅助、`measure_content` 钩子、`packManifest`、`@erp4/sdk/audio`、`ExporterDeclaration.task` 与 `needs_source_bytes`、`ExportSnapshot.album` 加 `exporter` 与 `manifest`、`readInput("<参数>.<来源角色>", i)`、`attachedInputRoles`、`media.fields` |
| ADR-0032、ADR-0034、ADR-0036 | 产品页导入入口；件详情按字段展示 JSON 原件、来源图墙；音频播放、并排试听、界面图边距预览；白名单登记 `FrameView`、`FramePlayer`、`FrameCompare`（§12） |
| ADR-0039 §3 | 音频付费调用的授权与预算同生图 |
| ADR-0040 §1.6、§2.3–§2.5 | 新端点（`apply-manifest`、音频四个）；A2、A17、I11、`Album`、册位、`Product` 的字段；`RefKind.EVIDENCE` 改名 `IMAGE_EVIDENCE`；新原因与码、枚举、审计动作 |
| 需求 C-items-07、§2.4（导入）、§8 矛盾 5 与对应裁定 | 「界面不导入」改为「只对声明可导入的产品开放界面导入」 |
| 需求 C-albums-01、C-exports-02；新增能力编号 | 建册选交付导出器；导出器可作投影；`:apply-manifest` 与 `audio` 的能力登记 |
| 工作台页面 | 建册对话框（选交付导出器）、导出对话框（默认交付导出器，可选投影）、产品页导入入口、音频播放条 |
| 测试与种子 | 建册种子与测试带 `exporter`；导出测试覆盖默认与投影；`audio` 的只买一次与崩溃测试照 `images`；`measure_content` 的导入与产件路径 |
| B2-0013（bead-bus2 导出与交付） | 只有「建册时选交付导出器」 |
| 游戏仓库的皮肤与槽表合同 | §13 |

## 理由

- 产品是 ERP4 唯一的扩展单位：每类内容各有属性、来源与档位，挑选、反查、追溯、交付全用现有机制。
- 风格做成产品、件 id 即版本：锁定、追溯、按旧版本反查都不需要新机制；画风与声音风格同一做法。
- 参考并入原料：锁定、存活与来源链由受理钩子保证；端口只放行本根 Job 的原料，生成模块读不到无关的件。
- 册固定交付导出器：一本册就是一个包，与游戏里的同步单位一一对应；其他格式只是投影。
- 量属性由服务端钩子量出：读数可信，阈值进档位与册位条件，运行时可改、可试算，不必为单一口径登记尺子。
- 规范格式只有一种（48 kHz WAV）：量法与工序只需一条路径，压缩格式的差异收在解码与转码两端。

## 备选与放弃理由

| 方案 | 放弃理由 |
| --- | --- |
| 从现有代码能力出发、只做皮肤图 | 上架还要界面、音频与宣发，后补会反复改册与清单合同 |
| 按 gaa 的能力目录搬进来 / 调 gaa 的接口 | 大部分能力没有需求；调接口则 gaa 无法退役、费用跨两套台账 |
| 风格册 + 发布成版本 | 风格不进游戏，违反一册一包；册没有版本（ADR-0026） |
| 界面图并入皮肤图 | 九宫格边距只有界面图需要，并入后皮肤图的属性与条件多出空值 |
| 界面状态各拆成独立槽 | 游戏现有皮肤合同已用帧数与状态通道表达，拆槽会多一套命名约定 |
| 直接生成整条横条 | 横条比例超出 `IMAGE_SIZES` 三档，按网格生成再重排才能用满画幅 |
| 扩展 `images` 为通用生成模块 | 同 ADR-0019 §8 的取舍：证据、台账、清理按产物分支，回归面大 |
| 交付格式用 OGG | 微信小游戏 iOS 不支持 |
| ffmpeg 二进制编解码 | 要求本机安装外部程序，版本与输出难以确定 |
| 量法支持多种采样率 | 多一条重采样口径；规整工序已统一到 48 kHz |
| 客户端上报 `MEASURED` 属性 | 读数不可信，导入与产件两条路径会不一致 |
| 平台算子直接认 `target_slot` | 平台出现素材特例；改成产品声明的通用槽属性 |
| 把响度等量法登记成尺子 | 每个读数只有一种口径，过不了 ADR-0027 §10 |
| `target_slot` 作册位硬条件 | 改名迁移与一图多用会被挡 |
| 文案、多语言、字体进 ERP4 | 见 §15 |
| 建发行清单资源 | `pack.json` 加游戏仓库的 Git 历史已够回滚与对账 |

## 后果与风险

- 新增：九个游戏产品（宣发图上架前实现）、`audio` 模块与五个端点、`measure_content` 钩子、`@erp4/sdk/audio`、音频编解码依赖；A2 加必填字段、`RefKind.EVIDENCE` 改名，开发期按「不留兼容层」直接改并同步调用方。
- 供应商差异（参考张数、尺寸、透明、时长、循环、返回格式）靠模型字典受理即拒；音效专用模型的商用条款与价格接入前核对。
- 网格生成再重排可能帧数或间距不准，核对不过即重买或改走备选。
- 抖音小游戏的音频格式没有官方列表，MP3 须真机验证。
- 音乐的规范 WAV 体积大：按产品放宽内容上限；导出上限按导出器输出计。
- **验证**：bead-bus2 定版一件画风与一件声音风格 → 四类清单 `:apply-manifest` → 生产皮肤图（网格重排，量帧间一致性与费用）、界面图、音效、音乐（供应商返回压缩格式时解码）→ 放件 → 发布 → 导出（音频转 MP3）→ 游戏同步，对账零缺口；**同步结果必须提交进游戏仓库**；按旧风格件反查能列出全部旧产物。
- **gaa 停用**：ERP4 覆盖 bead-bus2 的素材生产后停用 gaa；历史数据只导入已通过的版本，这一步先问用户。

## 依据

- 实现：`modules/images/interface/jobs.ts`（`images.generate` 参数、`IMAGE_SIZES`）、`modules/albums`（A17 请求体 `{ format }`，册表无导出器列）、`packages/sdk/src/operators.ts`（`ExportSnapshot`、分配输入只有 `slot_id`）、`games/bead-bus2/module.ts`（现有产品与导出器）。
- 微信小游戏 `InnerAudioContext` 支持格式表：https://developers.weixin.qq.com/minigame/dev/api/media/audio/InnerAudioContext.html ；飞书 `tt.createInnerAudioContext`：https://open.feishu.cn/document/client-docs/gadget/-web-app-api/media/audio/createinneraudiocontext.md 。
- 解码器：wasm-audio-decoders（`mpg123-decoder`、`@wasm-audio-decoders/ogg-vorbis`）https://github.com/eshaz/wasm-audio-decoders 。编码器：lamejs（LGPL-3.0）https://github.com/zhuker/lamejs ；`@breezystack/lamejs`；`@mediabunny/mp3-encoder`。
- 需求基线 C-items-07、C-albums-01、C-exports-02、§8 矛盾 5。
- 用户裁定（2026-12-12，「按建议」）：见背景，原话待登记进需求基线 §9。
