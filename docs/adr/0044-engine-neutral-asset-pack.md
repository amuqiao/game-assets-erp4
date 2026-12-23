# ADR-0044：引擎无关的素材交付格式

- 状态：已采纳（2026-12-14，用户「今夜无人值守,你自己裁决,综合考虑,给出最佳方案」，agent 裁决；同日按两轮对抗审查修订）
- 日期：2026-12-14
- 关联：ADR-0026 §5、ADR-0027 §2、ADR-0040 A2、A20、ADR-0042 §9–§11、§13、§19、ADR-0043

## 结论

1. **ERP4 给游戏仓库交付源素材，不交付运行时格式。** 每个素材包是一个自描述、带版本的 ZIP：根目录一个索引 `asset-pack.json`，加上图片与音频文件。各引擎走自己的导入管线按需取用：Phaser 用构建步骤与 loader，Cocos 用 `.meta` 与 bundle，Unity 用 TextureImporter、ScriptedImporter 与 Addressables。游戏仓库的导入器核对后落盘，全有或全无，与关卡包的导入同一做法。
2. **格式 `erp4.asset-pack`，版本 `1.0`**：中立核心 + 命名空间扩展 + `extensions_required`，照 glTF 的做法。schema 只有一个出处：SDK 里的 zod 定义，生成 JSON Schema。SDK 同时提供跨运行时的读取器 `readAssetPack`；Unity（C#）用生成的 schema 与示例包。
3. **平台只有一个素材交付导出器 `asset-pack`**，由各产品声明的纯映射 `delivery` 生成条目。游戏不再写素材导出器：pixel-bus 的 `pixel-bus.skin`、`pixel-bus.audio` 删除，绑定它们的册迁到 `asset-pack`。关卡包是游戏数据、不是美术，仍用游戏的关卡导出器。
4. 交付松散的帧网格图与规范 WAV。不合图集，不生成引擎专有文件，不做运行时加载器，不上传 CDN，不转运行时编码。

## 背景

- 用户 2026-12-14：「erp4 必须能够为 phaser cocos unity 项目提供资产美术构建能力,成为游戏项目的工具」；「如何交付是很重要的基建」；「是否可以导出固定格式,游戏项目按需采用呢,该如何设计比较通用」；「今夜无人值守,你自己裁决,综合考虑,给出最佳方案」。
- 现有的 `erp4.pack/1`（ADR-0042 §10，阶段 2b 已落地）有这些问题：
  - `attributes` 直接用 ERP4 内部属性名，产品改属性名就会破坏游戏；
  - 锚点是 `名字@x,y` 字符串，另存一份 `anchor_names`；帧高由「高 ÷ 层数」推出；
  - 零件与轮换藏在槽名里，导入器要拆字符串；
  - 没有 schema，也没有兼容规则；导出器归游戏所有，第二款游戏、第二个引擎都得再写一套。
- 行业里没有三个引擎通用的 2D 运行时格式：三家都要先经自己的导入才能进运行时，远程分发也走各家自己的机制（Addressables、Cocos 远程 Asset Bundle、CDN）。glTF 用「中立核心 + 扩展 + 必需扩展清单」解决了同类问题。

## 决定

### 1. 分工

| ERP4 | 游戏仓库（每个引擎一个导入器） |
| --- | --- |
| 生产、挑选、发布；导出一个修订号的源素材包；保证文件与索引一致（SHA-256、schema） | 选取需要的条目，写文件与引擎导入设置；合图、纹理压缩、音频转码、远程分组与加载 |

### 2. 包、版本与扩展

- **ZIP**：确定性打包：条目按 key 的 UTF-8 字节序排列，修改时间固定。根目录放 `asset-pack.json`，文件按 `path` 存放。
- **索引**：规范 JSON。键排序、两空格缩进、末尾换行，所有排序都按 UTF-8 字节序。
- **完整快照**：一个包就是该包的全部内容。导入器删掉自己以前从这个包写入、而新包里已经没有的文件。

**版本** `version: "major.minor"`。
- 读者遇到不认识的 major，整包拒绝。
- minor 只能加「读者忽略了也不会出错」的成员。凡是影响正确使用的变化，要么进 `extensions_required`，要么升 major。例如逐帧锚点会改变锚点的含义，不能作为 minor 加入。
- 删除或改名成员、改变语义或坐标约定，都要升 major。
- 读者的行为：
  - 不认识的成员，忽略；
  - 不认识的 `kind`，跳过该条目并告警；
  - 认识的字段出现不认识的枚举值，拒收该条目；
  - `extensions_required` 里有不认识的扩展，整包拒绝。
- schema 里各块的 `additionalProperties` 保持开放，旧读者才能忽略新成员。

**投影与交付分开**：
- 包头的 `delivery` 为真，表示包来自册上的交付导出器，无论是哪个 major。
- `projection` 为真，表示这是同一修订号的另一种格式（如旧 major）。
- 发布册可在原 `asset-pack` 的导出任务中指定一个册位的图片格式和质量。选择编码时交付派生包，`delivery: false`、`projection: true`。单帧 PNG 以原尺寸编码为 JPEG 或 WebP，保留帧网格和锚点。成品路径、媒体类型、大小和摘要都对应成品字节。`extensions.erp4.image_export` 记录格式、质量和源件文件摘要，其他册位继续交付原件。
- 过渡期 ERP4 可以用投影导出器 `asset-pack.v1` 导出上一个 major。导出器 id 里不能有 `@`。

**扩展的命名空间**：一律用包的 `game_id`，或 `erp4`。不用产品所属游戏的 id。

### 3. 包头

| 字段 | 含义 |
| --- | --- |
| `format` | 固定 `"erp4.asset-pack"` |
| `version` | `"1.0"` |
| `generator` | `{ name: "erp4", contract }`。`contract` 是生成时 ERP4 的合同里程碑，只用于追溯，导入器不能把它当作内容的一部分 |
| `game_id`、`pack` | 游戏与包键；来自册的清单绑定，没有绑定时 `pack` 为 null |
| `album` | `{ id, name, revision, published_at }` |
| `manifest_digest` | 册上的槽位清单摘要；没有绑定清单时为 null |
| `delivery`、`projection` | 见 §2 |
| `extensions_used`、`extensions_required` | 用到的扩展命名空间；缺了就不能正确使用的扩展 |
| `entries` | 条目，按 key 排序 |

### 4. 条目

| 字段 | 含义 |
| --- | --- |
| `key` | 交付键，等于册位名，ERP4 不解析它。字符集 `^[a-z0-9][a-z0-9._-]*$`，在包内不区分大小写唯一 |
| `slot_id` | 册位 id，改名后不变；导入器靠它保留引擎里的 GUID 与 uuid |
| `target` | 这件素材给游戏里哪个对象用（游戏的 id），缺省等于 `key` |
| `part` | null，或多文件组装时的零件名；零件名同册位名，只收小写（`key` 的字符集） |
| `variant` | 轮换序号。每个 `(target, part)` 从 1 起连续编号；1.0 里零件不能有大于 1 的 `variant` |
| `group` | 同一次生成的一套零件共用的组装 id（来自件的 `assembly`），没有则为 null |
| `kind` | `image` 或 `audio` |
| `path`、`media_type`、`size_bytes`、`sha256` | 文件信息 |
| `item_id` | ERP4 件 id，只用于追溯 |
| 标准块 | 见 §5 |
| `extensions` | `{ "<命名空间>": { … } }`。三个引擎都要的字段进标准块，只有一款游戏用的才进扩展 |

`(target, part, variant)` 在包内唯一。违反唯一、连续或零件规则的，导出器一律拒绝。

### 5. 标准块

**坐标约定**（1.x 固定）：
- 图片空间原点在左上，y 向下；
- `pivot` 与锚点用帧内归一化坐标（0..1）；
- 九宫格边距用帧内像素。

各块出现就必须符合 schema。可省略的块，省略时的含义写在下表里，导入器不另猜。

| 块 | 字段 | 规则 |
| --- | --- | --- |
| `image`（必有） | `width`、`height`、`scale`、`color_space: "srgb"`、`alpha: "straight" \| "none"`、`trimmed: false` | `scale` 在 1.0 固定为 1（@2x 以后再加）；不交付预乘 alpha，不裁透明边 |
| `grid`（图片必有） | `frame_width`、`frame_height`、`columns`、`rows`、`frames`、`margin`、`spacing` | 单帧也写成 1×1；`margin`、`spacing` 在 1.0 固定为 0；帧按行优先排布；`width = columns × frame_width`，`height = rows × frame_height × 层数`（不分层时层数按 1 算），导出时核对，除不尽就失败 |
| `layers` | `[{ name, row, blend: normal \| multiply \| screen, tint }]` | `row` 是该层在图里的起始帧行；数组顺序就是自下而上的合成顺序，与行序无关；`tint` 为真的层先乘运行时颜色再按 `blend` 合成 |
| `pivot` | `{ x, y }` | 省略即 (0.5, 0.5)，这是格式的缺省值 |
| `anchors` | `[{ name, x, y }]` | 所有帧共用；锚点名由清单的 `spec` 给出（就是游戏的名字），生产按这些名字写入。名字只收小写：`^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$`（ERP4 的 `ANCHOR_PATTERN`，生产与导入都拒大写），游戏的驼峰名（如 `doorL`）由游戏改成小写（`doorl` 或 `door.l`）；读取器不校验名字字符 |
| `nine_slice` | `{ left, top, right, bottom }` | 帧内像素；`left + right < frame_width`，`top + bottom < frame_height` |
| `audio`（必有） | `type`、`codec`、`sample_rate`、`channels`、`sample_frames`、`duration_ms`、`loop`、`loudness` | 见下 |

**分层的现状**：
- 已有的皮肤图，行序是 shade、detail、highlight（SDK `SHADE_LAYERS`）；
- 合成顺序是 shade（multiply，上色）→ highlight（screen）→ detail（normal）；
- 示例包必须覆盖「行序 ≠ 合成顺序」的情况。

**音频块**：
- `type` 取 `SFX`、`MUSIC`、`VOICE`。`codec` 在 1.0 取 `wav_pcm16` 或 `mp3`，ERP4 交付 `wav_pcm16`。
- `sample_frames` 由平台读 WAV 头得到。
- **循环**来自件的 `loopable`，不来自规格。
  - `loop` 为 null，或 `{ start_sample, end_sample }`：终点不含，整段循环写 0 到 `sample_frames`。
  - 引擎重采样后，循环点按 `round(start × 目标采样率 / 源采样率)` 换算。
  - 编码器带来的延迟与补齐由引擎处理。
  - 循环点只写在索引里：引擎与小游戏的音频接口都不读 WAV 的 `smpl` 块或 OGG 的 `LOOPSTART`。
- **响度**：`{ integrated_lufs, true_peak_dbtp, sample_peak_dbfs }`。
  - `integrated_lufs` 在全静音或短于 400 ms 时为 null；
  - `true_peak_dbtp` 对非规范件为 null。

**交付帧网格，不交付图集**：
- 引擎会自己再合图（Unity Sprite Atlas、Cocos 自动图集、Phaser 构建步骤）；
- 哪些图同屏是游戏的知识，ERP4 不知道；
- 合成图集后，改一张图整页都变，增量更新失效；
- 纹理上限常是 2048，所以帧多时推荐排成网格；单行横条就是 `rows = 1`。

**待定的种类**（以后按需求以新 `kind` 或扩展加入）：字体、粒子、Spine、视频、多语言变体、@2x、平台变体。

### 6. 映射到引擎

`H` 为整图高，`fh` 为帧高，`(fx, fy)` 为帧左上角的像素坐标。

| 标准字段 | Phaser 3/4 | Cocos Creator 3.x | Unity |
| --- | --- | --- | --- |
| `grid` | `load.spritesheet` 的 `frameWidth`、`frameHeight`、`margin`、`spacing`；有分层时生成帧表 | 多帧图：导入器生成 plist，或在 `.meta` 里加 SpriteFrame 子资源；保留已有 `.meta` 的 uuid，只增改 `userData` | `spriteImportMode = Multiple`，`SetSpriteRects` 的 `rect = (fx, H − fy − fh, fw, fh)`；按 `slot_id` 保留 GUID |
| `pivot` | `setOrigin(x, y)` | `UITransform.anchorPoint = (x, 1 − y)`；SpriteFrame meta 的 pivot 字段**未核实**，要在 Pixel Bus 的 Cocos 工程加测试核对 | `SpriteRect.pivot = (x, 1 − y)`，`alignment = Custom` |
| `anchors` | 写进游戏注册表 | 写进组件属性或 JSON 资源（y 翻转） | ScriptableObject 旁挂数据（y 翻转） |
| `nine_slice` | `scale9Borders`，或 `add.nineslice` 的 l、r、t、b；只在 WebGL 下绘制，帧不能裁边 | SpriteFrame `borderLeft/Top/Right/Bottom`，Sprite 用 `SLICED` | `spriteBorder = Vector4(l, b, r, t)`，顺序是左、下、右、上 |
| `layers.blend` | `BlendModes.NORMAL / MULTIPLY / SCREEN`，上色层先 `setTint` | 自定义混合状态或材质（multiply 是 `DST_COLOR, ZERO`，screen 是 `ONE, ONE_MINUS_SRC_COLOR`） | 每层一个材质（Blend 状态同左），或一个合成 shader |
| `audio.loop` | 整段用 `loop: true`，区间用 marker | 整段用 `loop`，区间由游戏实现 | 整段用 `loop`，区间用 `timeSamples` 回跳 |
| `sha256` | 构建出的 URL 带哈希 | 同步时核对 | 同步时核对；`AssetPostprocessor.GetVersion` 驱动重导入 |

### 7. 平台实现

- **schema 只有一个出处**：
  - SDK 里的 zod 定义生成 JSON Schema（draft 2020-12，`$id` 带 major），提交为 `packages/sdk/schema/asset-pack-1.schema.json`，并有漂移测试，做法同 OpenAPI。Unity 按提交钉住这个文件。
  - 示例包 `packages/sdk/examples/asset-pack/`：
    - 正样本：单图、网格、分层（行序 ≠ 合成顺序）、九宫格、零件、轮换音效、循环音乐，锚点与边距取不对称值；
    - 负样本：未知 major、未知必需扩展、未知枚举值、摘要不符、key 重复（不区分大小写）、`variant` 不连续、零件带轮换、尺寸除不尽。
- **读取器** `@erp4/sdk/asset-pack` 的 `readAssetPack`：零依赖、跨运行时，不用 `node:crypto`，SHA-256 用纯实现或调用方注入的哈希函数。
- **平台导出器的挂载**：`exporterOf`、`hasExporter` 加第三个来源，即平台导出器。
- **快照**：`ExportSnapshot.slots[]` 加 `target`、`part`、`variant`；件加交付媒体信息（`sample_frames` 等）。这是 SDK 合同变化，合同推到 **M13**。
- **交付映射**：
  - 产品声明可选的纯函数 `delivery(item, media, slot) → { kind, group?, blocks, extensions? }`；平台补上条目的公共字段，按 schema 校验。
  - `pack_attributes`、`erp4.pack/1`、`packManifest`、`PackFileInput` 删除。
- **提早失败**：
  - 交付导出器为 `asset-pack` 的册，在 A2、`:set-slots`、A20 拒收没有 `delivery` 映射的产品；
  - 册位名要满足 key 的字符集，并且不区分大小写唯一；
  - 发布时先跑一遍映射，缺属性、尺寸除不尽、违反唯一或连续规则都列为 `problems[]`；
  - 导出时再核一次。
  - 规格要求循环、件却不可循环的，在放件与发布时报问题。
- **组装校验**：同一个 `target` 的本体与零件，`group` 要么都为 null，要么都相同（`ASSEMBLY_MIXED`）。
- **清单**：`ManifestSlot` 加可选的 `target`、`part`、`variant`。
  - 三项存进册位，在差异与计划里作为字段级「更新」；
  - 摘要计算前先省略取缺省值的项（`target = name`、`part = null`、`variant = 1`），所以显式写出缺省值不改变摘要；
  - 同名分配的匹配名：零件为 `<target>.<part>`，其余为 `target`。
- **一次性数据迁移**：
  - 册位加 `target`、`part`、`variant` 三列，对全部册回填一次，包括回收站里的册与手动 `:set-slots` 的册；
  - 回填按旧规则：去掉轮换后缀 `.n` 得到 `variant`；槽名是某个分层本体的槽名加已知零件名的，拆出 `part`。
  - 不满足交付键字符集的册位名（如带大写的 `car.body.doorL`）同一次迁移改成小写；`slot_id` 不变，所以改名不丢引擎资源 id。匹配名照旧由 `target` 与 `part` 拼出，件的 `target_slot` 不用改。
- **导出器迁移**：
  - 部署前先等进行中的导出 Job 跑完；
  - 迁移把册上的 `pixel-bus.skin`、`pixel-bus.audio` 改为 `asset-pack`，并写审计；这是对 ADR-0040 A2「建册后导出器不能改」的一次显式例外；
  - 已完成的导出照常可下载。
- **pixel-bus 的映射**：
  - `skin_image`：`image`、`grid`、`layers`（行与混合方式按 `SHADE_LAYERS` 与着色约定）、`anchors`；状态通道与状态名进扩展 `pixel-bus`。
  - `ui_image`：`image`、`grid`、`nine_slice`。
  - `audio`：只收规范件。
- **游戏侧同时切换**：游戏从 `erp4.pack/1` 切到 `erp4.asset-pack`，与 ERP4 这次交付同时进行。pixel-bus 还没有已发布的消费方，不留并存期。

### 8. 游戏导入器的责任

1. 核对格式、主版本、`extensions_required` 和逐文件摘要。通用同步入口只收 `delivery: true`、`projection: false` 的正式交付包。按槽位清单取件时，核对 `game_id`、`pack` 和 `manifest_digest`，对照调用方指定的清单。
2. 只取自己映射到的条目。多出的条目只告警；缺了的条目按游戏自己的规则处理。
3. 写文件与引擎导入设置，按 `slot_id` 保留引擎资源 id；删掉新快照里已经没有的、本导入器以前写入的文件。
4. 全有或全无：先全部校验，再落盘。

需要交付派生图片时，游戏可提供专用入口接收 §2 的图片编码投影。Pixel Bus 的首页插画入口只接受对应清单的单张 PNG 正式交付或单张 JPEG 投影。JPEG 投影须有 `extensions.erp4.image_export`，两种包均按该清单核对尺寸和锚点。入口核对包键、清单摘要和文件摘要后再取用图片。

远程交付、合图和引擎特定的纹理压缩、音频转码由游戏构建处理。ERP4 提供源素材和 §2 已定义的图片编码投影。

### 9. 不做

合图集、引擎专有文件（`.meta`、`.asset`、plist）、运行时加载器、CDN 上传、引擎特定的运行时编码。

### 10. 受影响的现有决定

| 决定 | 改什么 |
| --- | --- |
| ADR-0042 §9、§10、§13 | 交付导出器与 `pack.json` 改为本格式；清单与册位加 `target`、`part`、`variant`；同名分配改用匹配名；锚点名以清单为准 |
| ADR-0042 §11、§18、§19 | 不在 ERP4 转 MP3、不引入 MP3 编码器；3b 只剩语音包与真机核对 |
| ADR-0026 §5、ADR-0027 §2 | 平台导出器来源；产品声明加 `delivery`；快照字段；SDK 的 `asset-pack` 子路径、schema 与示例 |
| ADR-0040 | A2 的导出器不可改加一次迁移例外；A2、`:set-slots`、A20 的新校验；册位字段（A3、A20）；合同推到 M13 |
| B2-0013 | 不变：只管关卡包 |

## 理由

- **源格式交给引擎**：纹理压缩、合图、音频压缩、远程分组都依赖平台与引擎版本。这些由 ERP4 代做，只会和引擎机制重复。
- **单一平台导出器**：格式只有一份实现；产品映射把内部属性名和合同隔开，产品改名只改映射。
- **结构写成显式字段**：导入器不拆字符串；`slot_id` 让改名不丢引擎资源 id。

## 备选与放弃理由

| 方案 | 放弃理由 |
| --- | --- |
| 保留 `erp4.pack/1`，只补字段 | 合同仍是内部属性名；每个游戏仍各写导出器 |
| ERP4 按引擎各出一种格式（plist、`.meta`、Unity 资源） | 三套格式；`.meta` 与编辑器版本耦合 |
| ERP4 合图集，或出 TexturePacker JSON | 与引擎合图重复；增量更新失效；以后需要时可以加投影，不进合同 |
| ERP4 转 MP3 交付 | Unity 要 WAV 源自己压，重复压缩会掉质量；循环点的编码器延迟只有选编码的一方能处理 |
| 手写 JSON Schema 与 TS 类型各一份 | 会漂移；改为 zod 生成加漂移测试 |
| 运行时直接从 CDN 拉 ERP4 的包 | 绕过引擎导入，纹理不压缩 |

## 后果与风险

- 改动面：
  - ERP4 删两个游戏导出器，加一个平台导出器、`delivery` 映射、schema、示例与读取器；
  - 册位加三列，做一次回填与一次导出器迁移；合同推到 M13。
- 游戏要写导入器；pixel-bus 是第一个，Cocos 继续从游戏仓库同步导入结果。
- 容易出错的地方：
  - y 翻转、Unity `spriteBorder` 的顺序、分层的行序与合成顺序，每个导入器都要用示例包测；
  - Cocos 的 pivot 与 `.meta` 写法要在 Cocos 里实测。
- 音乐交付 WAV，游戏仓库的体积会变大；引擎侧转码后的循环缝要在微信与抖音真机上核对。
- 验证：pixel-bus 用 fake 图与规整音频走通「清单 → 建册 → 分配 → 发布 → `asset-pack` 导出 → 游戏导入」，零缺口；示例包在 SDK 读取器与游戏导入器里结果一致。

### 按交付目标核验原件（2026-12-15）

游戏可用产品的 `delivery_check(slot)` 选择已有的内容校验器。预检只为需要校验的格读取原件，导出时使用快照的同一份字节重验，失败给出册位和格。导入件时尚无最终册位，历史件也可能没有经过新工序，因此仅在入库时检测不足。映射和校验保持纯函数，平台不认识游戏槽、像素坐标或美术要求。通用包容器的字段、合成及坐标约定不变，新增游戏约束在游戏扩展内独立定版。

### 完整合同册

游戏通过 SDK 登记版本化合同，A2 或 A20 绑定合同摘要。合同册在索引中携带 asset_contract（id、version、digest）和每个条目的 product_id，发布和导出复用同一覆盖检查。合同指定的不透明单图按约定质量编码为 JPEG，保留原件摘要，仍为正式交付。合同册拒绝自选编码和其他格式。json 条目只允许 application/json，必须由消费端按槽验证纯数据，不能解释或执行代码。图、音、参数共用同一套索引与文件校验。

## 选择和文件的身份

2026-12-23 采纳。按产品选件的合同以稳定位置为单位。包内 selections 明列位置、选中产品、成品件和每个角色绑定的条目键及叶子件。条目的 item_id 指向实际叶子，slot_id 可以在同一选择的多个输出中重复。合同摘要覆盖完整映射。直接选图也明确声明输出。选件、绑定和实际条目须相互核对，禁止从扁平文件列表推导选择或在校验失败时退回旧合同。

### 固定发布实物（2026-12-23）

合同册在发布任务内完成编码和打包，导出读取同修订原包。消费端核对 A3 归档格式、大小、摘要及任务修订，再解析包内合同。关卡独立成册，Pixel Bus 按游戏合同发布单个客户端 ZIP。授权与撤回见 ADR-0026。
