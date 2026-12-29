# Pixel Bus

Pixel Bus 在 ERP4 中维护创作、素材审核、关卡生产和册交付。游戏端只消费已交付的内容。

## 选择生产方式

在「新建生产」选择产品和方式，左侧可以切换方式，右侧填写配置。单次和批量共用一个入口，各自保存参数与草稿。批量适合用同一种方式处理多条输入。「成组试制音效」按设计合同试制多个声音，单独列出。草稿遇到合同变化时，先核对槽位，再确认使用当前合同。

- 原格成品选「导入关卡画作」。母版、画作或已有的关卡画作需要取景时选「拼豆取景」，可在[拼豆工作台](#拼豆工作台)预览。
- 模型转界面图、游戏美术图时，先选模型，再选正式渲染图。更换模型需重新选图。预览和烘焙记录不参与选择。
- CLI 用 `listJobTypes` 读取 `production_method` 和各任务的参数声明，用 `listProducts` 查看文件导入能力。新增生产方式在游戏模块注册公开任务，批量任务用 `entry_type` 指向单次任务。多产物任务还需在 `module.ts` 声明主产品。

「新建生产 → 生产能力」按尺寸比较画作工艺。规格来自 `src/shared/artwork/sizes.ts`，更改支持尺寸时核对参数枚举并运行 `test/unit/production-capabilities.test.ts`。在「查看编排」切换示例场景或登记调用关系，查看示例不会发起生成。查看某次实际执行时，从「生产记录 → 详情 → 查看执行图」打开子任务，完整步骤见「过程」。接入规则见 [ADR-0048](../../docs/adr/0048-production-flow.md)。

## 出画与选片

### 原图进入库存

已有母版可导入为画作。需要生成新图或收录历史原图时，使用[画作生产](src/server/source-artwork/README.md)。原图和关卡画作各自审核。已完成的标准格阵可以直接校验导入关卡画作。

### 按库存件预检出关

在 ERP4 根执行下列命令。传入已采用的关卡画作 ID，固定种子后先校验 Job，再按同一 ID 下载原件进行准入预检。命令不出关，不调用付费服务。仅在检查通过且核对用途后提交返回的 `submission`。预检不证明关卡可解。

~~~sh
mkdir -p var/scratch
jq -n --arg id "$ARTWORK_ID" '{artwork:$id,spec:"starter",seed:17}' >var/scratch/level.json
node --env-file=.env games/pixel-bus/scripts/level-preflight.ts var/scratch/level.json >var/scratch/preflight.json
jq .check var/scratch/preflight.json
~~~

### 拼豆工作台

在 ERP4 根执行 `pnpm studios:build --studio=pixel-bus/bead`，在「Pixel Bus → 生产 → 拼豆工作台」直接打开，也可以从游戏工作台汇总页进入。仅本机开发环境使用。工作台只调用现有 API，不依赖创作工具的仓库或服务。

~~~text
① 导入原料                 ② 预裁剪                     ③ 取景
本地单张 JPG / WebP / PNG → 整图或选区，可选等比缩小 ───┐
多图 / 母版 ZIP ────────→ 默认整图 ──────────────────┼→ 工作图 → 选画幅、拖框
已采用的画作 / 关卡画作 ──→ 默认整图，只允许原格预裁 ──┘    ↑          ↓
                            重新预裁剪从原件另开工作图 ────┘   候选、修整、准入
                                                                      ↓
                                                       提交 Job → 新件待审核
~~~

1. 对 bead-pixgen 图册选择「完整母版」或执行 `./bead-pixgen pack examples --master`。把 ZIP 拖到中间，左侧逐张选图。也可打开单个 PNG。ZIP 由 ERP4 工具解包，单图预览、拖框和候选计算在浏览器完成。刷新后清空临时列表。本地图片直接取景只供实验，需注明来源与授权。正式制作先选母版用途并点「将工作图登记为待审画作」，采用后从左侧画作库重新选它，后续派生件才能通过原料 ID 回查母版。
2. 右侧选画幅。工作图左上角为 (0,0)，拖框、按方向键或输入 X/Y。缩放只影响查看。48×62 母版取 38×52 时居中为 (5,5)，两轴各可移动 0–10。已裁成 38×52 的原件再取同尺寸只有一个位置。要移动同尺寸镜头，回到母版。
3. 像素画默认原格原色。开启「采样取景」才按每格整数像素边长取中心、以 Lab 距离匹配游戏色卡，透明度低于 128 留空。已有关卡画作禁用采样，继承原用途。开启「自动合色」才应用当前画幅色数上限和近色判据。展开成图下方的读数核对合色与准入。通过只说明可以生产，不判断主体是否完整。
4. 点击「候选取景」比较最多三个位置。候选从横纵方向的起点、中心和终点组合选出，优先准入，再按边缘颜色跳变和到中心的距离排序。可自行拖到任意合法位置。点「复制参数」得到完整的 submitJob 请求体，请按含图片内容的文件保管。点「生成待审核件」后通过生产记录查看结果。每个框单独生成，不覆盖原件。
5. 本地工作 PNG 最长边 4096 px、最多 16 MiB。库存画作也支持单边 4096 px，文件大小沿用素材库规则。单张关卡成品及 ZIP 仍限制 512 KiB。带 BeadTrace 的成品请走下节的导入核验。工作台不会自动扩图、绘制缺失区域或启动付费模型。

**选图与预览**　画作和关卡画作可以按名称、审核状态和用途筛选，后者可筛画幅。待审核件可预览，采用后才能生产，「本地」可按名称和类型筛选。点「预览」只查看，点「使用此图」再切换。画布上的「对照」默认将同一取景范围的原图和成图叠在一起，左右拖分界线检查采样、合色和修整效果。要看取景以外的内容可切到并排查看完整原图。

**图片类型**　单图支持 JPG、WebP、PNG（每张至多 20 MiB）。直接拖入时，PNG 默认按像素画处理，JPG、WebP 按普通图片处理，均可在预览中切换。像素画缩小时用最近邻，取景默认保留原色。普通图片缩小时用平滑采样，取景默认开启色卡映射和合色。图片类型与导入分辨率分别设置，导入时不合色。

**导入分辨率**　默认保留选区的像素尺寸。选择「等比缩小」后，可指定最长边 256、320、512、1024 px 或自定义 1–4096 px。短边按比例取整，尺寸不足时不放大。预览显示工作图尺寸、缩放比例和实际 PNG 大小。超过单边或体积限制时可继续裁剪或点击建议值，确定前会再次检查。多图按原尺寸批量导入，超限图片需单独打开。登记保存当前工作 PNG。需要长期保留完整母版时应先整图登记。

**裁剪、取景和缩放**

- 点击「＋ 导入」选单张图片或直接拖入单图都会先打开「导入预览 · 预裁剪」。点「整图导入」保留全图，或手动画框后点「裁剪并导入」。取消不会增加原料或切换工作图。可自由框选，或选择原图比例、常用横竖比例、五档关卡比例、自定义宽高比。点「重置为全图」可重新选区。拖框移动，拖右下角改变大小，也能输入像素坐标和宽高。裁剪发生在普通图片缩小之前，只有选中的区域进入工作 PNG。点画布上方「重新预裁剪」可回到原文件，重新选区后另开工作图，旧稿保留。多图、ZIP、库存打开时默认整图，也能重新预裁剪。库存原件只可选区，不能改分辨率。
- 导入后选目标画幅，决定最终有多少格。在工作 PNG 上拖动固定大小的框，或用滑杆、整数输入改变每格覆盖的像素边长。可反复取不同位置。导入时的比例不指定成图格数。
- 滚轮、抓手、空格或中键拖动只改变视图。取景或抓手模式双击复位。

**画布**　标尺显示工作 PNG 坐标，悬停可查看框内格号并联动底部色板和用色表。实线表示画笔色，悬停不改变画笔。放大后可显示色号。

- 同时只有一个工具接收拖动。V 取景、M 平移、B 画笔、I 取色后回画笔、E 擦为空格。G 填充只改变上下左右连通的同色格，空格也能填。T 替换所有同色格，即使彼此不相连。R 框选限制修改范围，Esc 或切回取景可解除选区。Ctrl 或 ⌘ 加 Z 撤销，加 Shift 重做。
- 切换工具或切换主体和场景保留修改。实际移动取景框、切换画幅或更改采样与合色参数时，有修改的旧稿留在本机草稿，新框从工作 PNG 重新计算。修改不会跟随新坐标移动。缓存失败时先保留当前修改，不能直接换框。

**读数与准入**　同图色差比较成图中两两不同色号，数值越小越接近。显示未达标的色对，全部通过时只列最近的一对。空格检查由主体或场景决定，能出珠检查是否有珠子能从底部离开。悬停色对、用色条或逐行色条可在画布反查位置。点击用色条可选色。用色统计按非空格计占比，逐行色条按数量排列，最大单色占比按整行计算。38×52 满幅图的橙线指出单色占比过高或成片颜色偏少的行。逐行提示和形状与色块的成图读数只供观察，不增加准入条件。

**定位和修整**　在「形状与色块」里勾选标出孤立格，黄框只标记上下左右都没有同色邻居的色格。眼睛和高光可以保留。未通过色差检查时，在对应色对下选择替换方向。默认替换整幅的源色，有选区时只改选区。一次替换可一步撤销。

**取景方案**　点「暂存此框」，调整坐标、画幅或修整后再次暂存。打开「对比取景方案」并排看成图、坐标和暂存时的准入情况。点击「使用副本」会从原料重新计算并复核修整。暂存方案与自动草稿分别管理，都只保存在当前浏览器，清除站点数据后无法找回。暂存不会提交生产。

**本机草稿**　确认单图预裁剪或调整取景、表单、修整后自动保存至当前浏览器的 IndexedDB。一份草稿保留原文件、预裁剪区域、工作 PNG、参数和相对取景的修改。顶部「本机草稿」可恢复或删除。切图前留意「已存本机」提示。恢复会重新核对原料和取景结果。未编辑的本地文件列表、撤销栈、视图和预览缓存只保留在当前页面。清除站点数据会失去本机草稿。

**生产参数**　工作台提交和复制参数都带 `expected_rows`，Job 会重算并逐格比对。库存用 `painting` 或 `parent`，由服务端从原件按 `area` 偏移取景。外部工作 PNG 不超过 512 KiB 时用 `image`，更大时用 `samples` 传工作图宽高和框内映射前的 RGBA8 采样（逐行 Base64），两者都须填写来源授权。外部图的 `area` 只记录原文件上的预裁剪区域。采样可复算成图，不能还原框外内容。需要服务端独立核对取样时先登记画作并通过审核。

**Agent 与 CLI**　`art_crop_candidates` 直接预览不超过 512 KiB 的 PNG。大图可从工作台复制参数交给 `submitJob`。合色时可传 `limit` 作为合色上限。选定位置后移除 `suggest`，通过 `edits` 提交最终逐格差异，如 `[{"x":0,"y":1,"color":"f"}]`。坐标从成图左上角零起，色号取游戏色卡，点号表示空格。每格仅一次，先采样、合色，再修整、准入。预览和生产使用相同参数。

从母版包第一张得到候选，检查后再选择坐标。下例用 48×62 图的居中框做预检。先在 ERP4 根下把 `master.zip` 换成实际路径。

~~~sh
mkdir -p var/scratch
jq -n --rawfile archive <(base64 < master.zip | tr -d '\n') '{input:{archive:$archive}}' > var/scratch/unpack.json
pnpm --silent erp4 api callTool --param game_id=pixel-bus --param tool_name=art_unpack --json --body @var/scratch/unpack.json > var/scratch/masters.json
jq '{input:{image:.output.entries[0].image,size:"s38x52",x:5,y:5,suggest:true}}' var/scratch/masters.json > var/scratch/frame.json
pnpm --silent erp4 api callTool --param game_id=pixel-bus --param tool_name=art_crop_candidates --json --body @var/scratch/frame.json > var/scratch/preview.json
jq '.output | {problems,colors,checks,candidates:[.candidates[]|del(.rows)]}' var/scratch/preview.json
jq '{type:"pixel_bus.art_process",params:(.input | del(.suggest) | . + {title:"取景试作",source:"自绘母版",usage:"experiment"})}' var/scratch/frame.json > var/scratch/crop.json
pnpm --silent erp4 api submitJob --param game_id=pixel-bus --param validate_only=true --json --body @var/scratch/crop.json
~~~

- 调整 `x/y` 后重新预览。工具只读取 PNG 字节，返回 `rows` 和 `candidates[].rows` 供 Agent 检查。正式提交去掉 `validate_only=true`。多框使用 `pixel_bus.art_process_batch`，`params.entries` 放 1–50 组单张参数，并受 HTTP 请求体大小限制。
- 库存预览通过 `getItemContent` 获取原件。提交时只用 `painting`（画作 ID）或 `parent`（关卡画作 ID）代替 `image` 和 `source`。传 `parent` 时省略 `usage`。预检校验参数和原料资格，引用原件的像素判定由 Job 读取原件时执行。
- 本机 Chrome 回归用 `node games/pixel-bus/studios/bead/check.mjs`，末尾可加 48×62 母版 ZIP 路径。脚本把提交转为预检，不生产库存件。

### 导入外部成品

已画好的成品可直接交接，导入只核对格式，不改动任何一格。

1. 在外部工具导出一格一像素的 PNG。不要用海报、放大预览或聊天软件重编码的图片。
2. 「新建生产 → 关卡画作 → 导入关卡画作」选单次或批量，填写用途与来源。批量可以直接上传 bead-pixgen 图册导出的 ZIP，或逐张添加 PNG。每批至多 50 张，支持混合尺寸。ZIP 使用文件名取名，且包和解包内容各不超过 512 KiB。17×18 默认允许留空，其余画幅默认铺满，留空的大画幅请逐张添加并选择主体。
3. 图片不合格时直接提示原因，批量会指出是第几张，整批不提交。回外部改好后重新导入。
4. 在「素材库 → 关卡画作」查看原格与报告，决定采用或淘汰。

Agent 在 ERP4 根目录按参数提交，先用 `validate_only=true` 核对，去掉后才正式导入。

~~~sh
jq -n --rawfile image <(base64 < final.png | tr -d '\n') \
  '{type:"pixel_bus.art_import",params:{title:"柴犬放鸢",source:"外部自绘",image:$image}}' > var/scratch/import.json
pnpm --silent erp4 api submitJob --param game_id=pixel-bus --param validate_only=true --json --body @var/scratch/import.json
~~~

导入图册 ZIP 同样先预检。命令在仓库根执行，`art.zip` 换成下载的文件路径。

~~~sh
mkdir -p var/scratch
jq -n --rawfile archive <(base64 < art.zip | tr -d '\n') \
  '{type:"pixel_bus.art_import_batch",params:{archive:$archive,source:"bead-pixgen 自绘"}}' > var/scratch/import-pack.json
pnpm --silent erp4 api submitJob --param game_id=pixel-bus --param validate_only=true --json --body @var/scratch/import-pack.json
~~~

文件规则见 [B2-0020](docs/adr/0020-painting-handoff.md)。下表适用于「素材库 → 关卡画作」。
机器分数、推荐和人工决定分开，任何生产方式都不能自动采用。

| 状态 | 可出关 | 后续操作 |
| --- | --- | --- |
| 待审核 | 否 | 看原格、来源和生产报告，单张或批量决定 |
| 已淘汰 | 否 | 可改判为采用，改画后另出新件 |
| 已采用 | 是 | 可改判为淘汰，已有的关卡和册不移除，引用它的草稿册须换件才能发布 |

审核状态只说这张画行不行，拿来干什么看「用途」。用途在导入时选，默认正式制作，之后不能改。程序画固定是实验。

| 画作用途 | 出的关卡 | 能否进册发布 |
| --- | --- | --- |
| 正式制作 | 正式制作，可改选实验 | 只有正式制作的关能 |
| 实验 | 实验 | 否 |
| 竞品对照 | 竞品对照 | 否 |

素材库在确认采用或淘汰时可勾选对应原因并添加备注。标签由[画作产品](src/server/products/artwork.ts)维护。

新建生产选择「关卡画作」。正式画作用「导入关卡画作」或「拼豆取景」。CLI 的查询与人工决定见[命令指南](../../docs/guides/commands.md)。

CLI 用 `pnpm --silent erp4 api listJobTypes --param game_id=pixel-bus --param page_size=100 --json` 读取名称和参数。按 `production_method.entry_type` 找单张任务，用 `batch_type` 找批量任务，按实际任务的 `params_schema` 提交。下文的工艺名省略 `pixel_bus.` 前缀。

### 创意卡：给外部作画出题

在「新建生产 → 创意卡 → 创意卡策划」选单次或批量。主体可随机、限定类别或直接填英文。默认按方向引导策划，也可自由创作或加一到两个灵感词做碰撞。必含短语与排除内容优先。每张调用一次文字模型，成功后在素材库查看中文摘要、原件与生产依据。

创意卡不绑定画幅，也不会自动变成画。把中文摘要和英文创意带到外部工具作画，画好后按上文导入。

下列命令保留 `validate_only=true`，不会购买服务，真实策划时按授权预算去掉。批量用 `pixel_bus.creative_card_make_batch` 并给出种子与数量 `n`。

```sh
pnpm --silent erp4 api submitJob --param game_id=pixel-bus --param validate_only=true --json \
  --body '{"type":"pixel_bus.creative_card_make","params":{"seed":47,"brief":{"subject":"sandwich","direction":"personify","required":["fork"]}}}'
pnpm --filter @erp4/game-pixel-bus creative:report --seed 0 --count 100 --out ../../var/scratch/games/pixel-bus/concept/index.html
```

报告免费，对比同一主体的三种策划输入。追加 `--item ITEM_ID` 展示指定库存卡，可多次指定。种子只复现同版本同约束下的原料。词库来源、许可和更新方式见[离线开源词库](src/server/data/vocabulary/README.md)。

## 如何读新建生产的编排图

| 产品 | 整次重做的单节点 | 需要检查点、子任务或批次的流程 |
| --- | --- | --- |
| 创意卡、关卡画作 | 导入关卡画作、拼豆取景 | 创意卡策划调用文字模型，批量策划、批量导入按条目展开 |
| 关卡 | 重测关卡难度 | 单次出关按需构造和精测候选，批量按画作展开 |
| 画风、插画、组图 | 画风定版、首页取景、组图切分 | AI 参考图、游戏美术图、首页插画、界面图、组图，以及生成后分路切分 |
| 模型、外观、动效 | 标题制作、渲染图转图、已有外观组合、程序动效 | 车辆和乘客整套制作先烘焙再组合 |
| 音频 | 本地合成、已有音频规整 | AI 生成、成组试制、成组生成与批量规整 |

「三维模型」目录关联车辆、乘客和首页标题，选择后在实际产物下配置。专用画框按下文的画框流程制作。示例中的原料标识只说明输入结构，生产时从素材库选择实际原件。图中同类子任务可以合并展示，次数和结果查生产记录。

## 从画作到关卡

先在关卡册里设定要选的内容。允许尺寸、最终色数、派车步数、机制数量及测量模型与版本都是硬条件。只写已确定的要求。预览分配不占用库存，已选位置保留。相同画作的多个排法和重测件只能贡献一个画作来源。可填数以整册匹配为准，不能相加各位置的候选总数。先用旧件，证据过期就重测，缺少排法才出关，缺图才作画。

1. 新建生产选择画作。外部导入可选 PNG，工艺支持范围由 `production_capabilities` 给出。生产尺寸、颜色上下限、默认列数和座位上限统一读 `src/shared/sizes.ts`。外部导入可沿用建议构图或明确选择主体留空、场景铺满。游戏屏幕缩放不参与生产。
2. 在素材库审核画作并确认采用。在「关卡 → 从画作出关」选择单次或批量，选画作并指定生产规格。启蒙是显式目标。预检与正式生产共用 `admitLevel`，对照原件、规格、机制和种子。预检只报告必要条件，双车会改变步数，生成后再判实际值。无法合色就改目标或换图。求解无解、缺测、合法但未命中分别处理。
3. 生产报告查看每个候选的复核和命中，批量按条目汇集所有保留件。成功不承诺命中或入册。重试失败子任务复用已成功步骤。关卡详情选择「重测关卡难度」，自动携带原画作与原关卡，保留原件字节、原生产命中和旧报告，新增可选证据。按模型胜率筛选须有实测胜局和总局。自动分配先取同一正文、模型、版本的最新记录，再按条件筛选。手动选历史件按该件证据复核。
4. 预览后应用分配。换难度或排序只改草稿，换证据要明确选入新件。发布按审核摘要锁定。游戏验收只读取新发布，查历史可沿册位、关卡、重测前的关卡和原画作追溯。

在 ERP4 根目录，以下两次调用都不提交生产任务。第二次以已有画作的原始 PNG 为输入，正式生产用同一画作件 ID 和相同种子。

```sh
pnpm erp4 api callTool --param game_id=pixel-bus --param tool_name=production_capabilities --body '{"input":{}}'
png=$(base64 < artwork.png | tr -d '\n')
pnpm erp4 api callTool --param game_id=pixel-bus --param tool_name=level_preflight --body "{\"input\":{\"png_base64\":\"$png\",\"spec\":\"starter\",\"seed\":7}}"
```

批量出关逐行调用同一个 `level_preflight`。保留该行的 PNG、规格与机制，传入 `"batch":{"seed":6789,"index":0}` 表示批次种子和从零开始的行号。行内指定种子时另传顶层 `seed`，包括 0。返回的 `resolved_seed` 与正式计划共用派生逻辑。调换顺序后，应按新行号重做预检。

### 用画框验证另一条产品线

素材册的 `art.border` 先查已登记游戏美术图。缺图时按专用画框制作流程烘焙，登记原图、几何与来源。普通渲染转图不产生专用凭据。成图能复用就不重烘焙。光照问题重渲染，几何问题回到模型，短屏裁切回到游戏布局。素材册和关卡册分别发布。两条线共用输入引用、任务、件、报告和册的生命周期，画框无需求解或模拟胜率。

验收在 ERP4 运行 `TEST_WORKERS=1 pnpm exec vitest run --project integration apps/server/test/integration/{pixel-bus-levels,pixel-bus-models,albums-selection-specs}.test.ts`，游戏仓运行 `npm run delivery:verify` 复验两类发布及重复导入。

## 向 Pixel Bus 交付关卡

将关卡按游玩顺序放进同一本册，确认后在 ERP4 发布。提供册 ID 即可。游戏开发机在 Pixel Bus 工程执行 `npm run levels:sync -- <册ID>`，同一本册再次发布后执行 `npm run levels:sync`。同步只读取已发布内容和创建导出任务，不改册位或发布状态。

游戏接收[客户端关卡包](docs/adr/0013-export-and-handoff.md)，正式格式为 `pixel-bus.client`，包合同为 `pixel-bus-pack@4`。在游戏仓运行 `npm run levels:import -- client.zip` 离线导入，或按册在线同步。ERP4 发布前复核尺寸、原件合法性与获胜见证，生成一个客户端 ZIP。测量只保存在件记录中，册位需要时才筛选。修改交付合同后，两端同步更新并重新发布，用[导出合同测试](test/unit/levels-export.test.ts)验证清单、正文与字节确定性。

## 三维模型出图与交付

车辆与乘客从「新建生产」的车辆外观或乘客外观发起。乘客在[乘客工作台](studios/passengers/README.md)验收造型和动作，比例试制依赖 `passenger_gloss@3`。标题和画框按下文制作。

模型详情的「用作游戏图片」将正式渲染图登记为单帧图片。普通界面图按零边距登记，游戏美术图支持分层和锚点。预览只供挑选。专用烘焙已有原图件时直接复用，避免重复登记。

标题和画框各有原图件。烘焙输出记录保存模型、原件、摘要与标题可见范围或画框几何。换件时按选中的原图取得凭据。册位只管用途和规格，未发布的生产结果可以直接选入草稿。

### 成套制作

已有角色图时选「外观组合」，对照各角色、播放单件帧动画、检查分层或查看原图。组合预览不模拟游戏内多件叠加。新建生产选「建模并制作整套外观」。CLI 提交 `pixel_bus.fleet_make` 或 `pixel_bus.passengers_make`，参数如 `{"style":"tour","name":"旅行巴士"}` 或 `{"style":"kitten","name":"猫耳乘客"}`。用 `model_bake_plan` 查看款式对应的成图、尺寸与交付位。内部制作任务从同一个模型按角色出图，成功后调用外观组合任务。组合失败可在素材库用已有图重新组合。没有自动入册或替换。原生画框按下文签样。

从仓库根目录部署本机执行器。先组装乘客快照，组装内容来自项目受审源码，忽略生成副本。修改任一源文件后重新组装和封存，核对 `src/server/skin/series.ts` 中声明的源码摘要与操作。用封存命令输出的 dir 分别构建镜像。

```sh
python3 games/pixel-bus/builders/passengers-v1/entry.py --assemble
node tooling/blender/seal.mjs games/pixel-bus/builders/passengers-v1 --snapshot
node tooling/blender/seal.mjs games/pixel-bus/builders/fleet-v1 --snapshot
node tooling/blender/build-image.mjs <dir>
```

在本机 `.env` 的 `ERP4_PRODUCTION_BUILDER_IMAGES` 登记两组 `源码摘要=sha256:完整镜像摘要`，用英文逗号分隔。根据 ADR-0046 排空在途任务并重新加载。指定同格式的 `ERP4_TEST_BUILDER_IMAGES` 运行 `pixel-bus-models.test.ts` 可在测试库验证真实生产。

## 向 Pixel Bus 交付首页标题

### 工作台生产

在「Pixel Bus → 新建生产 → 界面图 → 三维标题制作」输入名称。默认选中「棉花糖粗边」和造型原色，画布为 768 × 320。可单独选择造型、薄荷柠檬配色和画布尺寸。点击立即生产后，在生产记录查看进度和原图。打开 `home.title` 的来源可查看三维模型及烘焙记录。改名可点「以此参数再生产」。每次生产生成新件，已有素材、册和游戏首页保持不变。

在线任务成功后，直接在草稿的 `home.title` 槽选择原图。需要复查时，从 ERP4 根目录运行下列命令，核对任务、模型和原图，不创建册。

```sh
node games/pixel-bus/builders/title-register.mjs --job <生产记录ID>
```

**部署**　先按下文准备字体及授权文件，按 [Blender 操作手册](../../tooling/blender/README.md) 准备 ARM64 基础镜像。在 ERP4 根目录运行 `node games/pixel-bus/builders/title-image.mjs`。脚本从显式本地快照构建，核对输出的源码摘要与 `src/server/title-release.ts`。审查后将完整镜像 ID 配给 `ERP4_PRODUCTION_BAKE_IMAGE`，排空在途任务后运行 `./run.sh up`。容器使用 Blender 4.3.2 和保留透明通道的双边滤波，Mac 原生工程使用 Blender 5.2.2 和 OIDN。两者共享轮廓与材质，采样和降噪有差异。容器任务只保留 GLB 和原图，需要可编辑场景时使用下方离线工具。

### 本机原生工程

美术机在 ERP4 根目录使用 [标题工具](builders/title.mjs)。输入 2 至 10 个汉字，包含字体缺字时停止。默认只在本机制作，检查成图后再用发布命令登记和出册。首次使用准备 macOS Blender 5.2.2、uv 及 Python 3.12 以上版本。将 [站酷快乐体和授权文件](https://github.com/google/fonts/tree/main/ofl/zcoolkuaile) 放在下列本地目录，工具核对字体摘要，首次转轮廓时 uv 安装脚本内声明的依赖。

```sh
mkdir -p var/titles/font
curl -fL https://raw.githubusercontent.com/google/fonts/main/ofl/zcoolkuaile/ZCOOLKuaiLe-Regular.ttf -o var/titles/font/ZCOOLKuaiLe-Regular.ttf
curl -fL https://raw.githubusercontent.com/google/fonts/main/ofl/zcoolkuaile/OFL.txt -o var/titles/font/OFL.txt
```

每次使用新目录。换名时更改第一个参数和输出路径。默认用 `marshmallow` 做棉花糖字。紫色厚边沿笔画连为一体，外部透明。二至五字单行，末字为奶白色。六至十字分两行，上行蜜桃粉、下行奶白，奇数字数时上行多一字。可选 `toy` 圆角玩具字或 `candy` 膨胀糖果字，两款独立字形之间保持透明。

画布默认适配首页标题的三倍显示密度。指定 `--size 宽x高` 可独立改变输出画布，每边 64 至 2048 像素。横、方、竖画布都等比取景，空余区域透明。画布在烘焙前确定，导出时保留原件尺寸和摘要。换尺寸使用新目录，已发册不变。

```sh
tool=games/pixel-bus/builders/title.mjs
node "$tool" 拼了个车 var/titles/home
node "$tool" 拼了个车 var/titles/large --size 1536x640
node "$tool" --replay var/titles/home var/titles/home-check
```

[轮廓生成](builders/title-v1/shape.py)负责笔画增重、字距与实体网格。玩具字沿笔画边缘倒圆角，糖果字按轮廓内的压力分布计算整面起伏。[Blender 场景](builders/title-v1/entry.py)负责釉面高光、尾字强调色、灯光和透明取景。保留封存源码、网格、原生场景 `scene.blend` 和 `model.glb`。GLB 使用核心材质，最终外观以原生场景和 `art/title.png` 为准。将整个输出目录传给 Pixel Bus 的 `npm run titles:proof -- <目录> …`，先检查手机尺寸下的可读性和按钮净空。最后的重放命令核对原生场景重渲染前后的 RGBA。

**登记本机成图**　运行 `node games/pixel-bus/builders/title-register.mjs var/titles/home --register`。核对封存文件、模型和可见像素范围后，登记界面图与烘焙输出。

## 向 Pixel Bus 交付开口画框

[橘园](builders/frame-v2/orchard.py)、[海湾](builders/frame-v2/bay.py)、[雪松](builders/frame-v2/winter.py)、[月桂茶会](builders/frame-v2/tea.py)、[樱灯祭](builders/frame-v2/sakura.py)和[星梦马戏](builders/frame-v2/circus.py)共用[摄影棚](builders/frame-v2/studio.py)的画布、立柱、几何、材质、正交相机、灯光和 Cycles 配方。模型、成图和关联记录沿用[离线烘焙流程](../../docs/adr/0045-model-asset-lifecycle.md)。游戏负责底板、屏幕适配、校样和上架。

**起稿与建模**　从 ERP4 根目录执行 `node games/pixel-bus/builders/frame-template.mjs`，按 `var/frames/template.svg` 起稿。顶饰与底饰保形，直柱保持全宽直到圆头切线，挂件避开伸缩段，左上为控件留出背景，画心和出口透明。新款增加同名 Python 模块并实现 `build()`，在 [frame.json](builders/frame-v2/frame.json) 声明名称、纹样和天空取景末端，在 [builder.json](builders/frame-v2/builder.json) 登记主题 ID 和文件。[早期 SVG](docs/design/winter.svg) 只作构图参考。

**取景检查**　以月桂茶会为例，左上预留设置和关号，点心放在关号与角色之间。游戏按原比例显示顶饰，短屏自然裁掉超出窗口的部分，允许角色局部出画。验收时对照短屏、常规屏和带安全区的窗口，检查主体取景与控件遮挡。

**离线制作**　美术机固定使用 macOS、`/Applications/Blender.app` 5.2.2 LTS 和系统沙箱。只运行本仓审阅过的画框源码快照，禁网、限制写入目录并禁用场景自动脚本。服务端不执行本机脚本。每次指定新目录。旧款第三个参数为已验收 PNG，可以从素材库下载。以下示例假定这两张图已放到 `var/reference`。

```sh
builder=games/pixel-bus/builders/frame.mjs
node "$builder" orchard var/frames/orchard var/reference/orchard.png
node "$builder" bay var/frames/bay var/reference/bay.png
node "$builder" winter var/frames/winter
node "$builder" --replay var/frames/winter var/frames/winter-check
```

先渲染原生场景并保存 `scene.blend`，再导出仅使用核心 glTF 材质的 `model.glb`。清漆和高亮发光完整保存在原生工程。旧款的 `reference` 同时锁定原图文件与解码 RGBA，新渲染须逐像素一致才复用原图字节。原始重渲染留在 `art/render.png`，交付用 `art/border.png`。不要通过更新基准消除差异。新款只交付本次出图。

**归档与复验**　整目录一起备份，包括 `archive/`、工程、模型、成图、`source.json` 与 `art/receipt.json`。素材库保存 GLB、出图记录和 PNG，原生工程及封存源码留在制作目录。离线 `open_frame_macos` 收据的 `image_id` 标识本机应用环境，由系统、架构、Blender 可执行文件与签名资源清单的摘要计算。使用上面的 `--replay` 核对环境、重开工程并校验逐像素一致性。平台 Docker 的 `rebake.mjs` 仅适用于容器制作包。美术还需同尺寸对照角色体量、明暗、接缝及伸缩区。

**登记画框**　启动本机 ERP4，执行 `node games/pixel-bus/builders/frame-register.mjs var/frames/winter --register`。复用已登记的原图时在末尾追加件 UUID。脚本核对原件、模型和烘焙图，只登记生产结果。

**交付**　在册编辑器选择画框位与原图，核对预览。发布后按合同整册导出。程序绘制的默认画框归游戏维护。

## 目录

| 位置 | 内容 |
| --- | --- |
| `module.ts` | `defineGame`：产品、Job（`pixel_bus.*`）、错误码、预设、册位条件、按画作去重的分配算子、关卡导出器、试玩器声明（素材交付用平台的 `asset-pack`，映射在 `src/server/export/asset-delivery.ts`） |
| `src/shared/` | 两端共用的纯函数：结算核心 `core/rules/`（几何出豆、A1 寻路、A3 锁定与可发判定，规则只有一份）、试玩会话 `play/`（tick 循环与呈现时间线，正式道具由客户端维护）、关卡格式与属性 `level/`（`pixel-bus-level@2`，严格读取并重放见证）、求解器 `solver/`（精确 DFS + 精确转置表、三态、快测与精测读数）、车队 `fleet.ts`（Smax 平均拆车）、画作特征 `features/`、规格 `spec/`（校验、解析、N 与目标点抽取、损失）、排布策略 `layouts/`、受控加难 `harden/`、预设尺寸 `sizes.ts`、调色板 |
| `src/server/` | 画作 `art/`（`art/chains/`：成品导入与取景加工；共用评估器与选择器、「色差 × 边界惩罚」合并 `mergeToN`、准入）、创意卡 `card/`、出关编排 `make/`（准入、不可达时的说明、分波构造与精测、挑选、报告）、线程池任务 `search/`（构造 + 加难、精测）、规格合同 `spec.ts`、导出器 `export/`、词表与内容规则 `data/`、Job 合同 |
| `player/` | Vite 多入口：关卡试玩（模拟基础玩法、接 cue 事件流）、关卡预览（沿见证循环演示）、画作查看与程序动效试播；声明见 `src/server/players.ts` |
| `test/unit/` | 单元测试：D2 例表、ERP3 黄金向量、与朴素穷举对拍、确定性、编排夹具、画作夹具；`test/unit/player/` 为试玩器测试（自带 tsconfig） |
| `test/perf/` | 求解与出关性能门槛 |
| `docs/` | [游戏内 ADR](docs/README.md) 与[裁定记录](docs/requirements.md) |

集成与端到端测试在平台目录：`apps/server/test/integration/pixel-bus-levels.test.ts`、`apps/server/test/e2e/pixel-bus.test.ts`；种子在 [seed.ts](seed.ts)（素材在 `seed-assets/`，只用 `@erp4/sdk/seed`；`./run.sh seed` 经 CLI 清单调用）。

## 产品与 Job

| 产品 | 原件 | 来源 |
| --- | --- | --- |
| `creative_card` 创意卡 | JSON，中文摘要、英文创意与抽取依据 | 无 |
| `artwork` 关卡画作 | PNG（调色板像素，一像素一珠，透明为空格） | 现行画作没有来源件，旧画作可能指向创意卡、角色、背景或参考图 |
| `sprite` 画作角色、`backdrop` 画作背景 | 旧分层画作的透明层与背景 PNG，已停止生产，只供追溯 | 无 |
| `source_artwork` 画作 | 外部导入的高清 PNG，独立审核，不直接用于出关 | 可选创意卡、画风、参考图 |
| `audio` 音频 | 规范音频与用途、声道、响度和循环声明 | 外部导入和 AI 生成保留完整原声，规整件通过 `derived_from` 回查原声。也可本地合成 |
| `vehicle_skin` 车辆外观 | 声明成套交付角色的 JSON 选件原件 | 引用 `skin_image` 的 drive、portrait |
| `passenger_skin` 乘客外观 | 声明成套交付角色的 JSON 选件原件 | 引用 `skin_image` 的 drive、portrait、shine |
| `level` 关卡 | JSON `pixel-bus-level@2`（含获胜见证） | `artwork` |
| `model_asset` 三维模型 | 自包含 GLB 2.0，记录来源和许可 | 独立原稿，不进游戏素材包 |
| 模型渲染与转游戏美术图 | 模型详情管理渲染记录和共享预设 | 平台任务 `production.render_model` 生成记录，`pixel_bus.model_skin` 将指定正式图登记为 `skin_image`，保留模型来源并沿用槽校验 |
| `reference_image` 参考图 | PNG（宽高由服务端量出；可在素材库导入） | `style` 可选（生成时带的画风） |
| `style` 画风 | JSON `application/vnd.erp4.style+json`（描述、禁止事项、提示词前缀；抽屉按字段显示） | `references` → `reference_image` 1–8 张（恢复必需、随件并入原料） |
| `procedural_motion` 程序动效 | 参数 JSON，按用途、模板、版本与源码摘要校验。见[加载过场](#加载过场)。 | 可选 `derived_from_motion` |
| `skin_image` 游戏美术图 | PNG 单图或等宽帧横条（GIVEN 目标槽、帧数、帧宽、可选状态通道与状态名，以及可选的层名 `layers`、锚点 `anchors`、零件套 `assembly`；宽、高、透明由服务端量出；入库核对宽 = 帧宽 × 帧数、高能按层数等分；抽屉显示帧 / 播放 / 原图，分层件显示分层 / 原图） | `style`（直接生成可选，零件套必选，切出的块不带）；`sliced_from` → `asset_sheet`；`derived_from_skin`、`derived_from_reference` 均可选（指定参考随请求送入模型，并记录为来源） |
| `ui_image` 界面图 | 单图或状态帧横条，带九宫格边距上右下左（GIVEN，入库核对放得进一帧） | 直接生成必选 `style`，可加 `derived_from_ui` 和 `derived_from_reference`；切出的块通过 `sliced_from` 追溯组图 |
| `asset_sheet` 组图 | 透明底 PNG 大图；GIVEN 名称、行、列、格 `cells`（`产品:目标槽`，先行后列）、可选锚点（`槽:名字@x,y`）、键色、零件套；宽、高、透明由服务端量出 | `style` 必填 |

关卡属性用于比较、分配、导出与原件校验。关卡报告先给结论与「规格要求、成品精测、判定」，再按出关链路逐步写准入、底稿、摆机制、加难、精测、挑选与出件，关键步配图。目标点、搜索损失、压力估计和随机胜率在报告中查看。[关卡属性](docs/adr/0003-level-format-and-witness.md#4-关卡属性件上册位筛选使用) · [出关报告](docs/adr/0010-production-orchestration.md#5-报告reportdocument)

| Job | 说明 |
| --- | --- |
| `pixel_bus.creative_card_make`、`pixel_bus.creative_card_make_batch` | 创意卡策划（付费文字调用），每张一次，批量由种子推出每条的种子 |
| `pixel_bus.art_import`、`pixel_bus.art_import_batch` | 导入外部成品，选定用途，逐格保留，不改图 |
| `pixel_bus.level_make` | 编排根：准入（取 N、合并、目标点）→ 每波至多 8 个 `level_build` → `level_measure` 精测 → 挑选 → 落件与报告。常用参数为画作、规格、种子、候选数、产出数；规格接受已登记的起步、普通难度和机制教学预设，或内联规格，未命中保留最近候选。可选的出关配置 `config` 只调停止规则（每候选评估上限、换起点耐心）与快测局数，留空取难度模型的默认；排布、加难与挑选是骨架的固定做法，规格里的难度模型同时决定搜索与验收，见 [B2-0010](docs/adr/0010-production-orchestration.md) §2–§4 |
| `pixel_bus.level_build` / `level_measure` | INTERNAL 叶子，队列 `jobs.compute`；一候选一个 |
| `pixel_bus.levels_make` | 批量出关（`select: ALL`，plan 显式写种子，可混合画作与规格） |
| `pixel_bus.style_finalize` | 画风定版（免费叶子）：选参考图、写描述、禁止事项与提示词前缀，落成一件画风；件 id 即版本（ERP4 ADR-0042 §3） |
| `pixel_bus.skin_image_generate` | 游戏美术图生成（付费）：可只写画面，也可选画风、指定参考或两者同用。指定参考在前，画风参考经 `style.references` 追加；按帧宽高比在三档画布里挑网格（可指定 `grid`），一张图画 N 帧，再网格转横条（`@erp4/sdk/png` `gridToStrip`：透明底按内容框共同缩放、底边居中留白；不透明铺满裁切）；该有内容的格为空即 `PIXEL_BUS_GRID_UNMET`；可选 `key`（键色模式：提示词要求把指定部分画成纯键色，出图后拆成 shade / detail / highlight 按行叠放）、`anchors`（按内容框给）、`assembly`；报告：结论 → 生成 → 网格转横条 → 规整（→ 拆层 → 锚点）（ERP4 ADR-0042 §4、§12） |
| `pixel_bus.home_image_generate` | 首页图生成（付费）。只填主题即可，按主题创作完整竖版插画。画风和参考图可选。与自由生图共用游戏美术图产品、来源和交付规则。 |
| `pixel_bus.home_image_focus` | 首页插画取景（免费）。从一张首页插画派生带主体框的新件，原始 PNG 字节不变。 |
| `pixel_bus.sheet_compose` | 一键生成并切分。原图独立产件，按实际内容编排游戏美术图和界面图切分。切分失败时在失败详情查看原件号，使用对应切分任务免费重切，重新提交生成会再次购买。 |
| `pixel_bus.asset_sheet_generate` | 组图生成（付费）：带画风在一张透明底大图里按网格画 1–16 格（每格目标为游戏美术图或界面图），提示词按分节模板拼（参考的作用、格内容、统一视角与光照、背景、禁止项、键色），上限 2500 字；试切一遍写进报告（件数不符只记录） |
| `pixel_bus.asset_sheet_slice` | 组图切分到游戏美术图（免费叶子）：按连通域归格（`sliceSheet`），件数不符即 `PIXEL_BUS_SHEET_UNMET`；`scale` 整张一个系数，或 `frame` 统一帧尺寸（`item_frames` 让个别件用自己的尺寸）；组图的格可跨多个位（`span`）；组图带键色时拆层；锚点换算成帧坐标；带套名 |
| `pixel_bus.asset_sheet_slice_ui` | 组图切分到界面图（免费叶子）：`targets` 给每个界面图槽的交付尺寸与九宫格边距（缺一个或多给都失败） |
| `pixel_bus.ui_image_generate` | 界面图生成（付费）：同上，提示词要求九宫格友好；每帧按交付尺寸与边距九宫格规整（`nineSliceFit`）后拼横条，状态名逐帧写进提示词与属性；报告：结论 → 生成 → 九宫格规整 → 横条 |
| `pixel_bus.reference_image_generate` | 参考图生成（付费）：按画面买一张图；给了画风就把它的参考图（随附输入 `style.references`）作 `references` 交给 `images.generate`，前缀与禁止事项并入提示词；报告记生效提示词、模型、画风与参考摘要、出图（ERP4 ADR-0042 §6） |

**指定参考**（ERP4 ADR-0042 §6）：游戏美术图、界面图、组图、参考图的生成 Job 可以带 `derived_from_reference` / `derived_from_skin`（界面图为 `derived_from_ui`）。各角色合计 1–2 件，排在画风参考之前交给生图，并记为新件的来源。分层的游戏美术图不能作参考。多件对应同一份图片内容时只发送一次。报告按实际送图顺序列出各件号和用途。

**零件与派生怎么选**：
- **已付费原图复用**　使用 `asset_sheet_generate`，成套零件填写 `assembly` 和每格目标。试切结果在原件报告中。按产品提交 `asset_sheet_slice` 或 `asset_sheet_slice_ui`，`sliced_from` 填原件 ID。默认按轮廓识别。同一格有多个独立部件时，核对边界后选择「按格切分」即 `mode=grid`，越界会被裁开。不透明底须铺满网格。游戏美术图可在统一尺寸基础上用 `item_frames` 覆盖尺寸、对齐和锚点，`item_classifications` 设置分类与主题。重复切分不调用模型。
- **成套零件与组图**：一张图里一起画几样东西，画风与比例一致，但各件之间不保证精确对位。适合小人的多个姿态、一关里的一组车或道具。
- **派生**：先出整图（如整车的参考图，或未分层的游戏美术图），再分别生成各零件（车身不带门、左门、右门），每次都把整图作指定参考，锚点按各零件的内容框给。适合车门这类要和主体严丝合缝的零件。试样里，车身和门在一张图里一起画对不上：门大了约两倍，角度也不对。

### 游戏美术图的分类与主题

制作游戏美术图、界面图、参考图、画风、组图、音频、动效或两类成套外观时，明确指定 `production_usage`（`production` 正式制作、`experiment` 实验、`benchmark` 竞品对照）。只有正式制作可交付。实验和竞品对照来源各自继承，不能混合或转为正式件。画作、关卡画作与关卡使用 `usage` 记录相同的三种用途。美术图的自由文本 `usage` 仅用于分类，与 `production_usage` 分开。成品库允许暂不标明用途的原件入库，仅供查阅，不能作为生产原料或交付。`target_slot` 指明交付位置，首页主体框工具只接收 `home.illustration`。

在 Pixel Bus 工作台的「新建生产」中，以下两种任务都将成图存入「游戏美术图」。

| 创作意图 | 选择任务 | 输入 |
| --- | --- | --- |
| 已经有具体构图，需要控制输出尺寸、透明底或帧数 | 游戏美术图生成 | 必填 `prompt`、`target_slot`、`frame_width`、`frame_height`。可填分类、主题，主题不会改写画面。 |
| 想让游戏根据旅行地点或节日创作完整首页 | 首页图生成 | 只必填 `theme`。可填 `artwork` 指定窗口中的像素画，`direction` 补充构图要求。 |

**怎样给首页图提创意**

先只填 `theme`。模型要让玩家一眼认出嵌在当地景物里的像素画和接送乘客的小巴。所有主题共用一个模板，地点、季节、节日都能自由组合。主题名不会触发指定车型或画框。想指定某个细节时，可补充画作内容或场景创意。

「新建生产」的三个创意输入框都有填写示例。悬停、聚焦或点按字段旁的帮助图标可查看说明。三个字段独立填写，选择主题不会联动填入画作和场景。只想试主题时，另外两个框留空即可。

| 想控制什么 | 示例输入 | 留给模型的选择 |
| --- | --- | --- |
| 只定旅行主题 | `{"theme":"樱花季夜航"}` | 画窗用什么承载、画里画什么、乘客坐什么车 |
| 另定画中内容 | `{"theme":"晴日公路","artwork":"小奶牛举着向日葵迎风走"}` | 公路环境、画窗载体、车辆和旅伴 |
| 指定场景造型 | `{"theme":"深海奇遇","direction":"黄铜圆舷窗，金黄色潜艇巴士，一只海豹趴在车窗边"}` | 窗内像素画和其余场景细节 |

`artwork` 和 `direction` 可以合用。前者只写画中主角和动作，后者写这一次特有的环境、材质、车辆或互动。默认的微缩质感、简洁远景、画窗与小巴的前后关系由 [首页模板](src/server/skin/home.ts) 统一维护。指定 `style` 后，色彩、材质和光影采用所选画风。使用旧图引导构图时可填 `derived_from_skin`，生成会重画整幅插画，不能保证只替换画窗内容。

审图时先缩到手机大小，检查像素画和车能否一眼认出。[构图基准](src/server/skin/home-composition.ts) 同时供提示词与取景预览使用。目标是让画窗、车和角色集中在画面宽约 70%、高约 46% 的范围内，四周用可裁切的环境延展。初始保护框比这个范围每边多留两个百分点。生成模型可能把车画得更大，必须逐图量框。按钮、图标与文字由游戏另外叠加。

再按原尺寸检查车窗内的方块乘客。沿头部棱线逐个看，转头时也只能在一个面上出现一套五官。侧面重复出现眼睛或笑脸的图不宜作下一张的参考，可改用文字描述构图，或换用已检查过的参考图。

首页图任务一次生成一张原生 1024 × 2048 不透明插画。分类固定为「首页插画」，主题随件保存，在素材库按两者筛选。默认目标槽 `home.illustration`，可用 `target_slot` 改为项目所需的槽。入库不会自动发布素材册或切换游戏首页。两种任务均可设置 `quality`、`style` 和上方的指定参考，详情报告可核对生效提示词与图片来源。共用生产流程见 [skin/index.ts](src/server/skin/index.ts)。

**从取景到交付**

1. 在「游戏美术图」打开一件首页插画，点「取景预览」。金色虚线标出推荐构图范围，可以关闭。绿色实线标出实际要求保留的区域。没有标注时先显示初始保护框，不能据此判定成图合格。拖动绿框或输入原图像素，把画窗、角色、车头、车尾、车轮和突出的配件都包进去。
2. 看按当前框计算的 22 组屏幕统计，再核对短屏、标准屏、长屏和平板四个预览。暗区表示主体应避让的区域，斜纹表示原图未能铺满。样本取自游戏舞台、安全区和出发键位置，游戏布局改动后需重新核对。预览不模拟游戏的镜像补边或操作控件，最终在游戏中验收。
3. 车头还在框外时，即使显示全部铺满，也要先扩大绿框。若扩大后长屏需要补边，可点「重新生成」回到新建生产，沿取景来源带入原任务的主题、画风和参考图，调整后提交才会生图。导入图没有对应生成任务时不显示此入口。
4. 「保存为新件」只写入两个归一化锚点。新件用 `derived_from_skin` 追溯来源。再次打开新件会还原标注，修改后可以另存。源件、已发布册和游戏不会随之变化。
5. 用新件填单帧不透明槽 `home.illustration`，规格为 `{"frame_width":1024,"frame_height":2048,"frames":1,"alpha":false,"anchors":["focus_min","focus_max"]}`。检查选件后按册发布、导出。旧图若另做过延展，原件框坐标不能直接套在延展图上。

Agent 也可在 ERP4 根目录用 CLI 预检。把 `ITEM_ID` 换成当前游戏的原件 ID，并按实际成图改四条边。确认保存时去掉 `--param validate_only=true`，加上本次请求独有的 `--param Idempotency-Key=...`。同一请求重试保留同一个键。

```sh
pnpm --silent erp4 api submitJob --param game_id=pixel-bus --param validate_only=true --json \
  --body '{"type":"pixel_bus.home_image_focus","params":{"derived_from_skin":["ITEM_ID"],"left":134,"top":350,"right":890,"bottom":1374}}'
```


自由生图的分类与主题各自可选，均为 1–80 字符的文本，不改变槽校验与导出。导入或单张生产、模型渲染转图时直接填写。生成零件套时填写在各个 `parts[]` 内。组图切分时用 `item_classifications` 指定目标槽及其分类。未提供的字段留空，旧件不会自动获得分类。自定义生图任务只保留原图证据，选定后再导入素材库。

## 加载过场

「小猫扑像素」用 [纯 TypeScript 模板](src/shared/motion/cat-v1.ts) 计算运动、绘制轮廓。ERP4 的 Canvas 与 Pixel Bus 的 Cocos Graphics 各自适配画笔。模板由 Git 维护。改变运动或画法时另发版本，保留已交付源码与[版本摘要](src/shared/motion/manifest.ts)，同步更新读取、播放、交付与游戏侧验收。详见 [B2-0019](docs/adr/0019-procedural-motion.md)。

| 模板键 | 画法 | 当前用途 |
| --- | --- | --- |
| `cat_pixel` | [小猫扑像素](src/shared/motion/cat-v1.ts) | 游戏已内置，独立册选用 |
| `line_bus` | [白线小巴](src/shared/motion/bus-v1.ts) | 素材库候选 |
| `puppy_bus` | [小狗追小巴](src/shared/motion/puppy-v1.ts) | 素材库候选 |
| `heart_bus` | [像素心小巴](src/shared/motion/heart-v1.ts) | 素材库候选 |

三款小巴按保留画面重建为独立的首版画法。登记候选无需改册。要让游戏切换模板，先同步并接入相应画法和版本校验，再调整游戏声明的册位规格并重新交付。只改颜色可以复用同模板的现有规格。

**工作台制作**　在「Pixel Bus → 生产 → 新建生产 → 程序动效」选择模板，填写动效名称。调颜色、线条粗细、播放速度或运动幅度，停下约 250 毫秒即可看到循环效果。点击画面下方的「倍速」按钮，按 1× → 1.5× → 2× → 0.5× 的顺序循环切换，仅作用于当前播放器。表单里的「播放速度」随产物保存。预览只将模板与四个画面参数送入沙箱，不读取来源、不生成分享、不入库。来源动效只记录派生关系，不会替你复制参数。实时预览按当前合同提示是否可交付。改颜色不切换版本，三个百分比均为 100% 才使用原稿。仅储备的组合可以制作和入库，不能占用当前交付位。选「立即生产」提交，成功后在素材库查看新件，在详情里试玩淡出与重播。

**命令行与 Agent**　在 ERP4 根目录运行[生产命令](scripts/motion-produce.ts)。默认通过游戏工具 `motion_plan` 整理请求，再走 `submitJob` 的只校验模式。工具单独调用时返回 `output.job` 与 `output.delivery`，不查询来源或写库。

```sh
node games/pixel-bus/scripts/motion-produce.ts --title '小猫扑像素 · 暖黄' \
  --template cat_pixel --ink '#FFD36A' --stroke 110 --speed 90 --amplitude 105
```

确认参数后在同一命令末尾加 `--submit motion-cat-warm-01` 真正提交。重试同一次生产沿用同一幂等键，改参数或制作另一件时使用新键。派生时可加 `--source <件ID>`。预检和提交均返回 `delivery.version` 和匹配的 `delivery.slots`，空数组表示仅储备。提交响应的 `result` 是任务信息，任务成功才有新件。生产动效不调用付费模型，也不自动换册。

颜色接受六位十六进制。三个百分比的步长均为 5，范围见[参数定义](src/shared/motion/config.ts)。三项都为 100 时沿用原版画法和版本 1。更改任一项将使用[调参画法](src/shared/motion/tuned-v2.ts)和版本 2，变速只影响动作循环。预览通过不代表现有游戏能使用新版，交付前须同步对应版本和清单。新增动作轮廓仍需在游戏模块维护模板源码，禁止通过参数上传脚本。

**离线制作导入文件**　在 ERP4 根目录运行以下样例。脚本只在新目录生成原件和导入元数据，打印可复查的 CLI 导入命令。当前模板只开放线条颜色。新方案换目录和导入键，基于已有件调整时使用上方的动效生产任务。

```sh
node games/pixel-bus/scripts/motion-sample.ts --out var/motion-example-white \
  --template cat_pixel --title 小猫扑像素 --import-key motion-cat-pixel-v1-white --ink '#ffffff'
```

**验收一件**　执行打印的 `importItem` 命令后，到「Pixel Bus → 素材库 → 程序动效」查找。详情的「图」看固定代表帧，「试玩」检查暂停、缩放、重播和模拟就绪。切换倍速时沿用当前画面位置，重播沿用所选倍速。用 `getItemContent` 取回原件核对字节和摘要。回收派生件后才能回收来源，恢复时顺序相反。

**交给游戏**　将符合目标模板和版本的动效参数件选入素材册的 `departure` 槽。交付使用资产包中的原始 JSON，禁止脚本。

## 工具

平台工具机制见 ADR-0027 §8；一个工具一个文件，`src/server/tools/index.ts` 的 `TOOLS` 列出。

| 工具 | 做什么 |
| --- | --- |
| `motion_plan` 动效生产计划 | MCP 名为 `pixel-bus_motion_plan`。将模板与参数整理成可校验、提交的任务请求，见[加载过场](#加载过场)。 |
| `picture_readings` 画面读数 | 任意网格（行字符串，边长 ≤ 52）的画面读数：分支因子、低分支步占比、遮挡占比、最大区域占比、孤立像素率、每行颜色数、门控占比与缺口敏感度（B2-0006 §8.1、§8.10），结构读数区域面积变异系数、单锁最大门控占比、锁钥嵌套深度、颜色分布熵、描边覆盖率（B2-0006 §9；术语见 B2-0006 §9）；`seat_cap` 取尺寸的 smax |
| `artwork_evaluate` 评估画作 | 所有出画链路共用的评估器：预设尺寸的网格 → 准入、画面模型的读数、损失与命中、结构读数；保真分可缺项（B2-0006 §9） |
| `artwork_decode` 解码画作 | 评估前的预处理：调色板 PNG（一格一像素）→ 网格 `rows`、认出的预设尺寸、颜色数与空格数，可直接交给 `artwork_evaluate` / `picture_readings` |
| `artwork_pick` 挑选画作 | 所有出画链路共用的选择器：若干候选的评估结果与网格 → 按挑选规则 `pick_craft`（`profile` / `admitted`）挑 `count` 张，重复的跳过（B2-0006 §10） |

调用：`pnpm erp4 api callTool --param game_id=pixel-bus --param tool_name=picture_readings --body '{"input":{"rows":[...],"seat_cap":45}}'`；agent 经 `erp4 mcp`，名为 `pixel-bus_picture_readings`。

## 状态

已支持冰冻、双车、神秘和隧道机制。关卡交付见 [B2-0013](docs/adr/0013-export-and-handoff.md)，难度、画作和游戏端验证见[当前验证](docs/README.md#当前验证)。

## 游戏工作台

在 ERP4 根目录启动本机服务后，按需运行下列命令。打开「生产 → 游戏工作台」，或访问 `/games/pixel-bus/studios`。预览与正式生产分开，只有正式发布册可以交给游戏。

- `pnpm studios:build` 构建[乘客工作台](studios/passengers/README.md)。依赖本地烘焙原件和收据。用 `studio:check` 检查交互。


### 从已发布册交付

- 打开「编排 → 册 → 新建册」，选择「素材包」和游戏合同。填写名称后自动生成必需槽。也可复制已有册，在新草稿内换件。点击「设置册位」增减储备槽。每个位置选一件。单图直接选图。车辆和乘客在「新建生产 → 车辆外观 / 乘客外观」选择原件并生产成品，册内选一次即可。换展示图时复用旧关卡图，按「预演」检查来源，再替换。乘客共用的光泽须指向同一件。发布时会检查完整性、成组关系和原图凭据。发布后按合同导出整册 ZIP。
- [合同快照](src/server/export/contract.json)由游戏仓提供。合同不包含选件、UI 路径或册号。修改槽位要升版本、同步快照、重新加载游戏模块，并建立新册。其他 Cocos 游戏在自己的游戏模块注册 `defineAssetContract`，声明产品的交付映射和必要的成组校验。平台按游戏及合同摘要核对发布和导出。已停用的合同不再导出。历史册、原件和既有包按原样保留。
- 关卡只放独立关卡册，导出 `pixel-bus.client` 客户端包。程序动效以参数 JSON 参与素材册。合同 v3 同册登记背景音乐和短音。
- 原件可以跨册共用。模型交接包、预览图、单件下载仅用于生产或复查。原图被册引用时，源模型也受保护。
- 音频按混音稿保留原有相对响度时，可在槽规格声明 `mix_lufs`，沿用统一容差和规范 WAV 要求。不指定时继续使用类型目标。正式交付只导出册内选中的件。
- 音频工作台的动作行「＋」支持仅导入和导入并编辑。文件拖到某个格子时沿用所在设计方向。填好来源与使用用途后保留整份音源。已有音源从「管理候选 → 全部音源」选取，其他动作的音源通过规整派生到本动作。
- 打开「选段与规整」，滚轮缩放，拖总览移动视窗，拖空白新建选区，拖边缘微调。修改时不会发声。点击「播放选区」或按空格，循环间隔与试听音量只在本次编辑生效。「试听淡入淡出」预听包络，响度、采样率等以 Job 成品为准。试听规整结果后，加入当前格并保存候选。打开剪辑会从来源件恢复上次参数。
- CLI 单件生产依次使用 `pixel_bus.audio_generate` 和 `pixel_bus.audio_conform`。规整输入 `derived_from` 指定一个原件，`target_slot` 指定用途。精确截取例如 `"selection":{"start_ms":100,"end_ms":389,"fade_in_ms":4,"fade_out_ms":10}`，长度恰为 289 ms。选择 `loopable` 只标记循环候选，接缝由交付规则核验。自动化智能截取可用 `trim` 和 `loop`，与 `selection` 互斥，可能缩短成品。

### 用 CLI 预演换件

在本仓根目录运行。用 `listExporters` 读取当前合同，用 `getAlbum` 读取草稿的稳定位置和册位 ID，用 `getAlbumCells` 取得格 ID 和当前件。调用 `searchAlbumCandidates` 时同时传 `slot_id` 和 `product_id`。复制后重新读取副本，格 ID 与原册不同。

```sh
pnpm --silent erp4 api getAlbumCells --param game_id=pixel-bus --param album_id="$ALBUM" --json
pnpm --silent erp4 api setAlbumCells --param game_id=pixel-bus --param album_id="$ALBUM" --param validate_only=true --body @change.json --json
```

`change.json` 的 `changes` 数组每项含 `cell_id`、`expected_item_id`、`item_id`。返回 `sources` 中的角色、来源序号及前后件 ID。确认后以原请求去掉 `validate_only` 写草稿，过期选择会报冲突。预演会检查预计整册中的共享原件。若需要换光泽，在同一请求里修改所有消费者，或先移出冲突的选件再依次放入。发布时还会核对完整性与交付规格。发布和导出分别使用 `publishAlbum`、`exportAlbum`。仅在接口支持幂等键时用原键重放，已拿到任务号就继续等待原任务。

车辆组合的 `submitJob` 类型为 `pixel_bus.vehicle_skin_compose`，参数为 `name`、`drive`、`portrait`。乘客使用 `pixel_bus.passenger_skin_compose` 并增加 `shine`。图片参数均传对应原件 ID。组合使用现有图片，不触发重新烘焙。

### 按设计方向成组生产

三种任务都冻结合同激活值、方向标识、共同风格和逐项设计。结果按用途、轮次和子任务追溯。新建生产和 CLI 可提交，工作台可从生产记录恢复并关联候选。关联不改变选型和已发布的册。

- `audio_batch` 本地合成短音。共同风格和设计是制作备注，音色、预设、轮次和时长决定实际配方。
- `audio_generate_batch` 按设计和轮次展开实际提示词，先核对整组模型能力，再逐项购买，失败即停止。供应商时长是请求长度，成品仍按用途截取。真实生成可能计费。中途失败时，从生产记录打开成功子任务，按音频件 ID 手动关联已有候选，避免重复购买。
- `audio_conform_batch` 接收已入库的音频件 ID。每项从指定起点或开头截取一次，配乐交叉淡化，保留来源。外部文件先通过音频导入登记授权和原件。

### 更换一个声音

正式位置由 [合同](src/server/export/contract.json) 声明。换件先复制当前合同的素材册，保留其他位置。三种来源都进入同一个音频产品。

- 外部素材在产品页导入或使用 [CLI 的 importItem](../../apps/cli/README.md)。可先留空目标用途。原件不合规格时，用 `pixel_bus.audio_conform` 从原件生成新件，保留来源。
- 合成短音选择 `pixel_bus.audio_synthesize`，填配方或预设。模型生产选择 `pixel_bus.audio_generate`，先核对供应商、模型与预算。模型给出的候选件可保留并再次规整。
- 已符合规格的 WAV 可以直接入册。正式件须明确填写 `target_slot` 和 `loopable`，单发填 `false`。背景乐做整段循环并检查接缝。更换一个音的用途时，从同一母带另做一件，使用新目标的响度和声道。

以下命令预演从外部原件生成单发翻纸声。把 `SOURCE` 设为导入返回的件号。确认参数后移除预演参数提交，再按上节预演换件。生产成功仅代表有候选件，仍要审听、通过册位校验并发布整册。

```sh
pnpm --silent erp4 api submitJob --param game_id=pixel-bus --param validate_only=true --json \
  --body "$(jq -cn --arg source "$SOURCE" '{type:"pixel_bus.audio_conform",params:{type:"SFX",derived_from:[$source],target_slot:"sfx.ui.paper"}}')"
```

### 注册工作台和子页

各游戏维护自己的 `games/<game>/studios/<id>/build.mjs`。在 [src/server/studios.ts](src/server/studios.ts) 声明 id、title、description 和 pages（`module.ts` 的 `studios`），每页一个唯一的 id 和 title。使用小写字母、数字、短横线或下划线，首字符为字母或数字，装配时校验。构建脚本的路径、游戏 id 与页面清单都从声明和 `GAME_ID` 推出，输出到 `apps/web/studios/<game>/<id>/`，含 index.html 和每个子页的 `<id>.html`。根目录 `pnpm studios:build` 按 host 的游戏声明逐个构建，生成清单 `apps/web/studios/index.json` 并删除声明之外的目录，开发服务只读这份清单。额外参数（如 `--bodies`）原样交给每个构建脚本。无需新增产品、Job、菜单或数据库表。仅限本仓受信代码，生成物不提交、不进入发布包。

车辆与乘客的 drive 和 portrait 分别占用一个稳定交付键，乘客可共用单独登记的 shine。drive 槽指向 car.body 或 bead.body，变体号唯一。商品身份由游戏维护。
