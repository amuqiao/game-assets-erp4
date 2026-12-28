# apps/cli

`erp4` 命令行。全部命令与退出码见 [docs/guides/commands.md](../../docs/guides/commands.md)，边界见 ADR-0038 §3。本文写 `erp4 png`、`erp4 audio` 的用法示例，以及怎样把件的原件取到本地、把本地文件导入成件。

## 取件原件到本地

`png` 只处理本地文件，不认件 id。要取件，先用 `erp4 api` 下载原件（`--out` 只用于 GET，把响应字节原样写进文件）：

```sh
pnpm --silent erp4 api getItemContent --param game_id=pixel-bus --param item_id=<件 id> --out var/png/car.png
```

## `erp4 products`：产品变更怎么确认

代码里改了产品声明（ADR-0043）：无损的变更 api 启动时自动生效；影响旧件、改名、删除要先看计划、再确认。确认前只冻结该产品，其他产品照常。

```sh
# 看计划：每条的类别、差异、件数、不合规件样例
pnpm --silent erp4 products plan --game pixel-bus

# 确认一条（再输入一遍产品 id；新增必填属性可回填；等 Job 执行完）
pnpm --silent erp4 products apply --game pixel-bus --product theme --confirm theme
pnpm --silent erp4 products apply --game card-lab --product card --confirm card --backfill faction=A
# 每件不同（名称、描述一类）：按件映射，须覆盖全部缺值件
pnpm --silent erp4 products apply --game card-lab --product card --confirm card --backfill-file title=@titles.json

# 函数（校验、测量）改了，计划里看不出：先重校，再 plan 与 apply
pnpm --silent erp4 products recheck --game card-lab --product card
```

有未结束的 Job、被别的产品的件派生或在已发布的册里时，apply 退出 1 并列出持有者：先处理它们再确认。

## `erp4 dev seed`：种子在游戏目录

种子归游戏：`games/<游戏>/seed.ts`（素材放在游戏目录，如 `games/pixel-bus/seed-assets/`），只用 `@erp4/sdk/seed` 的客户端类型与通用步骤。本目录的 [src/seed.ts](src/seed.ts) 只有 HTTP 客户端与一份清单（`GAME_SEEDS`），先把游戏的图像（与文本）供应商设为 FAKE 再依次运行；`tooling/test/unit/game-seeds.test.ts` 核对清单与 host 的 `GAMES` 一致。新增游戏的种子要在 `package.json` 依赖游戏包并登记清单（`.dependency-cruiser.cjs` 的 `CLI_SEEDS` 只放行这一个文件与它的测试）。

```bash
./run.sh seed                 # 全部游戏；等价于 pnpm erp4 dev seed
pnpm erp4 dev seed pixel-bus  # 指定游戏，可重复运行
```

## `erp4 png` 示例

都在本地运行，不需要 api 在线。用法错误退出 `2`，读写或工序失败退出 `1`，错误消息是英文的一行。`erp4 png --help` 列出全部子命令。

```sh
# 清 alpha 雾
pnpm --silent erp4 png clean raw.png --out clean.png

# 按 1 行 3 列切组图：逐块写 out/cell-0.png …，并写 out/slice.json
pnpm --silent erp4 png slice sheet.png --grid 1x3 --out out

# 键色拆层（默认 #FF00FF），再上红、黑、白三色并排预览
pnpm --silent erp4 png layers car.png --out car-layered.png
pnpm --silent erp4 png tint car-layered.png --layered --colors "#E03030,#202020,#F0F0F0" --out car-tints.png

# 带标签的对照图（棋盘格底，标签默认取文件名）
pnpm --silent erp4 png sheet out/cell-0.png out/cell-1.png out/cell-2.png --title "beads" --out beads.png

# 2 × 2 网格转 4 帧横条，每帧 192 × 256
pnpm --silent erp4 png strip grid.png --grid 2x2 --frames 4 --frame 192x256 --out strip.png

# 九宫格：先裁到内容框，再规整成 360 × 240，边距 80
pnpm --silent erp4 png nine tray.png --trim --size 360x240 --slice 80,80,80,80 --out tray-360.png --json

# 缩放（等比放进透明画布、底边居中）
pnpm --silent erp4 png resize piece.png --size 192x256 --fit contain --out piece-192.png

# 读数（JSON）：尺寸、内容框、alpha 分布、键色占比、左右对称度、去溢色残留
pnpm --silent erp4 png measure car.png out/cell-0.png
```

## `erp4 audio` 示例

`normalize`、`trim`、`loop`、`measure` 和 `synth` 在本地处理文件。负数选项写成 `--lufs=-14`（单独的 `-14` 会被当成选项）。规整的目标与上限是游戏令牌（pixel-bus 在 `data/audio-conform.json`），这里只是试听前的快速试样。

```sh
# 规整成单声道规范 WAV，目标 -14 LUFS
pnpm --silent erp4 audio normalize bgm.mp3 --channels 1 --lufs=-14 --out sfx.wav

# 从 12 秒处取约 30 秒的一段，再做 2 秒交叉淡化让首尾可接
pnpm --silent erp4 audio trim bgm.wav --start 12000 --length 30000 --out cut.wav
pnpm --silent erp4 audio loop cut.wav --crossfade 2000 --out loop.wav

# 读数（JSON）与按配方合成
pnpm --silent erp4 audio measure loop.wav
pnpm --silent erp4 audio synth recipe.json --out blip.wav
```

## 音频生产、外部导入与选用

以下命令经 HTTP 操作 ERP4，使用已登记的声音用途。方向保存共同风格，每个用途保存设计说明。先列出登记信息，再进行本地免费试制。目录内所有命令均支持 `--help`。

```sh
pnpm --silent erp4 audio matrix pixel-bus --json
# 可选，取已发布的同合同素材册作为试听参照，不改变现有选用
pnpm --silent erp4 audio reference pixel-bus <已发布素材册ID> --name '随包原声' --json
pnpm --silent erp4 audio batch pixel-bus toy --style '轻快木质玩具' \
  --entry sfx.car.start=car_roll --entry sfx.board=board --rounds 2 --dry-run --json
# 核对预检后去掉 --dry-run，使用自己的稳定幂等键
pnpm --silent erp4 audio batch pixel-bus toy --style '轻快木质玩具' \
  --entry sfx.car.start=car_roll --entry sfx.board=board --rounds 2 --request-id toy-first --json

# 本地合成可指定听感，省略 --tone 时使用本地任务的默认配置
pnpm --silent erp4 audio batch pixel-bus toy --mode local \
  --entry sfx.board=board --tone soft --request-id toy-soft --json

# 模型批量生成沿用方向风格和每个用途的设计说明，可用于音效或背景音乐
pnpm --silent erp4 audio batch pixel-bus toy --mode generate \
  --entry sfx.car.start --entry sfx.board --rounds 2 --dry-run --json
# 核对模型、计费与当前授权预算后显式确认，幂等键用于恢复同一批次
pnpm --silent erp4 audio batch pixel-bus toy --mode generate \
  --entry sfx.car.start --entry sfx.board --rounds 2 \
  --confirm generate --request-id toy-generated --json
# --model 和 --duration-ms 仅用于模型批次。时长须符合所选用途和模型能力

# 批量规整已有音频件，不购买新声音，每个用途只处理一轮
pnpm --silent erp4 audio batch pixel-bus external --mode conform \
  --style '短促玩具反馈' --entry 'sfx.car.start=<原件ID>' \
  --entry 'sfx.board=<原件ID>' --dry-run --json

# 外部 WAV、MP3、OGG 保留原件和来源，规整生成候选
pnpm --silent erp4 audio import pixel-bus external sfx.car.brake ./brake.wav \
  --style '短促玩具反馈' --production-usage production --origin '自制录音，拥有游戏使用权' --json
```

三种模式都返回同一份用途、轮次、子任务和候选清单，并把成功结果关联到原设计方向。`generate` 正式提交须给 `--confirm generate`，它确认可能产生费用，实际金额受当前模型和平台计费控制。`--dry-run` 只校验，不启动生产或更新矩阵。部分候选失败时仍关联成功项，退出码为 1，便于自动化发现不完整批次。

同一外部文件及相同描述、用途、规整参数重复执行会复用原件和规整任务。失败信息保留原件或任务 ID，先用 `erp4 job wait <游戏> <任务ID> --json` 核对结果。若任务已经失败且需要明确重做，可给导入命令一个新的 `--request-id`。批次断线时沿用原来的幂等键与参数，成功结果通过 `audio collect` 按用途关联。禁止把重试当作新一轮生产。

```sh
pnpm --silent erp4 audio collect pixel-bus toy sfx.car.start --item <候选ID> --json
pnpm --silent erp4 audio star pixel-bus <候选ID> --json
pnpm --silent erp4 audio mix pixel-bus audition --item <起步候选ID> --item <上车候选ID> --json
# 在 Pixel Bus 仓库内生成独立游戏副本并实玩，保留未选用途的现用声音
npm run audio:preview -- audition --serve
# 回 ERP4 仓库，应用到同一合同的素材册草稿
pnpm --silent erp4 audio apply pixel-bus audition <素材册草稿ID> --json
pnpm --silent erp4 audio apply pixel-bus audition <素材册草稿ID> --confirm <上次返回的plan> --json
```

收藏与选用各自保存，同一用途不能从多个收藏里暗选一件。应用先返回差异和预检摘要，再凭摘要确认。写后检查整套声音，未选配乐被其他操作修改也会报错。发布与整册导入继续使用已有册流程，应用命令只修改草稿。

## 导入本地文件为件

导入接口（`importItem`）是 multipart：`--body` 的各字段按顺序成文本部分（`metadata` 须在文件之前），`--file 字段=路径` 是文件部分，媒体类型按扩展名定（认不出的用 `;type=` 指明）。导入键相同且内容相同时返回已有的件：

```sh
pnpm --silent erp4 api importItem --param game_id=pixel-bus \
  --body '{"metadata":{"product_id":"audio","attributes":{"production_usage":"production","name":"主界面音乐","type":"MUSIC","description":"温暖的尤克里里与马林巴循环曲","origin":"gaa 背景音乐@1"},"sources":[],"import_key":"gaa-bgm@1"}}' \
  --file content=var/audio/bgm.mp3
```

## 直接生成游戏美术图

要把成图登记到 Pixel Bus 的素材库，提交 `pixel_bus.skin_image_generate`。下面仅校验请求，不购买或保存图片。

```sh
pnpm --silent erp4 api submitJob --param game_id=pixel-bus --param validate_only=true --json \
  --body '{"type":"pixel_bus.skin_image_generate","params":{"target_slot":"home.orchard.scene","usage":"首页插画","theme":"橘园公路","prompt":"A little bus on a winding country road","alpha":false,"frame_width":1024,"frame_height":1536}}'
```

纯文生图省略画风和指定参考。按需在 `params` 中加入画风件 ID `style`，或指定参考件 ID 数组 `derived_from_reference` 和游戏美术图件 ID 数组 `derived_from_skin`。两种指定参考合计最多两件，也可以和画风一起用。任务报告记录生效提示词及实际参考顺序。

Agent 可通过 `listJobTypes` 读取「首页图生成」各字段的说明和示例。下例用 `jq` 筛选当前页的结果。示例供创作参考，不要把 `examples` 当成 `default` 写入请求。

```sh
pnpm --silent erp4 api listJobTypes --param game_id=pixel-bus --param page_size=100 --json |
  jq '.items[] | select(.type == "pixel_bus.home_image_generate") | .params_schema.properties | with_entries(select(.value.examples != null))'
```

只提供旅行主题时用「首页图生成」。第一条由主题决定场景和像素画，第二条另行指定画窗内的像素画内容。两条命令都只做受理校验。

```sh
pnpm --silent erp4 api submitJob --param game_id=pixel-bus --param validate_only=true --json \
  --body '{"type":"pixel_bus.home_image_generate","params":{"theme":"雪山"}}'

pnpm --silent erp4 api submitJob --param game_id=pixel-bus --param validate_only=true --json \
  --body '{"type":"pixel_bus.home_image_generate","params":{"theme":"湖泊","artwork":"撑荷叶伞的水獭","direction":"清晨，巴士刚停靠木栈桥"}}'
```

正式提交去掉 `--param validate_only=true`。真实供应商会计费。成功后在 Pixel Bus 的「游戏美术图」按分类「首页插画」和主题筛选。画风与指定参考的参数同上，详见[游戏美术图的分类与主题](../../games/pixel-bus/README.md#游戏美术图的分类与主题)。

平台的 `erp4 image generate` 使用 `images.custom`，只接受文字提示，保留出图证据，不自动入库。这些入口都在已登记的游戏下使用，由平台管理供应商、费用和证据。

## 三维原件导入与渲染

可直接导入现成 GLB，也可用生产任务从已部署的建模器生成模型。查看[建模器发布](../../tooling/blender/README.md#发布一个建模器)。两种来源共用模型抽屉、预设和交接包。

在仓库根目录执行。示例用 jq 提取 JSON 字段，Agent 也可直接解析标准输出。将 `var/bus.glb`、来源、许可和导入键换成真实值。同一次写入的网络重试复用导入键或幂等键，新一轮生产换键。

```sh
erp4_api() { pnpm --silent erp4 api "$@" --param game_id=pixel-bus --json; }
model=$(erp4_api importItem \
  --body '{"metadata":{"product_id":"model_asset","attributes":{"name":"小巴","origin":"自行建模","license":"自有版权"},"sources":[],"import_key":"bus-v1"}}' \
  --file content=var/bus.glb | jq -er .id)
recipe=$(jq '.purpose="RENDER"' packages/sdk/examples/render-recipe.json)
view=$(jq -nc --argjson recipe "$recipe" '{name:"斜侧面",recipe:$recipe}')
plan=$(jq -nc --arg m "$model" --argjson v "$view" '{input:{models:[$m],views:[$v]}}' | \
  erp4_api callTool --param tool_name=model_render_plan --body -)
echo "$plan" | jq .output.jobs
```

`erp4 mcp` 提供 `pixel-bus_model_render_plan`，参数直接传 `models` 和 `views`。模型数乘视角数最多 200。计划仅校验参数与生成请求体，不查询库存。要批量出图，逐条检查并提交 `output.jobs[]`，按模型和视角记录任务 ID 与失败原因。

共享预设可选。以下示例读取整个集合并追加一个新名称。若保存遇到版本冲突，重新读取、核对差异后编辑。保留 ETag 的双引号。

```sh
current=$(erp4_api getRenderPresets --with-etag)
echo "$current" | jq --argjson v "$view" '.body | .presets += [$v]' | \
  erp4_api saveRenderPresets --param "If-Match=$(echo "$current" | jq -er .etag)" --body -
```

下列命令显式启动一次渲染。检查任务成功后用记录 ID 下载，设封面时传 `null` 可取消。预览使用 `PREVIEW`，仅 `RENDER` 可转游戏美术图。

```sh
job=$(echo "$plan" | jq '.output.jobs[0]' | erp4_api submitJob --param Idempotency-Key=bus-v1-side-1 --body - | jq -er .id)
render=$(pnpm --silent erp4 job wait pixel-bus "$job" --json | jq -er '.result.render_id')
erp4_api listModelRenders --param "item_id=$model"
erp4_api getModelRenderContent --param "item_id=$model" --param "render_id=$render" --out var/side.png
erp4_api setModelRenderCover --param "item_id=$model" --body "$(jq -nc --arg r "$render" '{render_id:$r}')"
```

按需导出只读取已有文件。交接包附原件与清单。只取所选图时用 `RENDERS`、`include_recipes: false` 和文件名 `renders.zip`。省略整个 `model_export` 仍导出原件 ZIP。

```sh
export_job=$(jq -nc --arg m "$model" --arg r "$render" \
  '{item_ids:[$m],model_export:{kind:"HANDOFF",render_ids:[$r],include_recipes:true}}' | \
  erp4_api exportItems --param Idempotency-Key=bus-v1-review-1 --body - | jq -er .id)
pnpm --silent erp4 job wait pixel-bus "$export_job" --json
erp4_api getJobFile --param "job_id=$export_job" --param name=model-handoff.zip --out var/model-handoff.zip
```

只有确需登记为游戏美术图时才执行以下操作。可选填用途和主题。它复核目标槽并复用 PNG，随后仍通过册选件和发布。

```sh
jq -nc --arg m "$model" --arg r "$render" \
  '{type:"pixel_bus.model_skin",params:{model:$m,render_id:$r,target_slot:"home.bus",usage:"汽车",theme:"橘园海岸"}}' | \
  erp4_api submitJob --param Idempotency-Key=bus-v1-skin-1 --body -
```

### 登记离线烘焙图

在模型入库、[隔离制作](../../tooling/blender/README.md)和审图完成后，直接使用原目录中的 `receipt.json`。每次登记一个工序。下例的 `model` 是三维模型件 ID，`dir` 是烘焙目录，`original` 仅在同一张 PNG 已作为美术件入库时填写。模型与图片均须属于选定游戏。

```sh
game=pixel-bus
op=DRIVE
name=关卡图集
body=$(jq -cn --slurpfile receipt "$dir/receipt.json" --arg name "$name" --arg op "$op" --arg item "${original:-}" \
  '{metadata: ({name:$name,operation:$op,receipt:$receipt[0]} + (if $item=="" then {} else {original_item_id:$item} end))}')
pnpm --silent erp4 api importModelBake --param "game_id=$game" --param "item_id=$model" \
  --body "$body" --file "content=$dir/drive.png" --json
pnpm --silent erp4 api listModelRenders --param "game_id=$game" --param "item_id=$model" --json
```

商店图改用 `PORTRAIT` 和 `portrait.png`，跑步审图用 `RUN` 和 `run.png`，同时换名称和对应原图件编号。相同参数重试返回原记录。名称或关联件冲突会被拒绝，请核对已登记内容。接口检查透明 RGBA PNG、游戏、模型和图片摘要，收据只能说明导入来源。登记不会启动 Blender、授予执行权限、创建美术件或改动任何册。选图导出与普通渲染相同，离线配方不进入相机预设和正式图转皮肤流程。

## Agent 的 JSON 结果与恢复

使用 `erp4 api <operationId> --json` 和 `erp4 job wait <游戏> <job_id> --json`。成功时标准输出只有一个 JSON 值，空响应为 `null`。失败时标准输出为空，标准错误只有一个 JSON 对象。用法错误退出 `2`，HTTP、传输、任务或本地写文件失败退出 `1`。

错误包含 `code`、`title`、`request_id`、`retryable`、`issues` 和 `next_action`。本地参数错误尚未产生 HTTP 请求，`request_id` 为 `null`。服务端 problem 保留原 `code`，`issues` 收集字段问题、册格冲突和引用持有者的原始条目。任务错误还包含 `job_id`，终态失败附 `state` 与完整 `job`。

`api --timeout <秒>` 限制整次调用，默认 60 秒，合同发现和实际接口共享期限。期限覆盖上传、响应和二进制下载的完整读体。`job wait --timeout <秒>` 默认 600 秒，覆盖轮询、响应读体和轮询间隔。超时不会自动重试写入。`--help` 可以查看这两个公开选项。

- `WRITE_RESULT_UNKNOWN` 的 `outcome` 为 `unknown`，`retryable` 为 `false`，`next_action` 为 `inspect_result`。服务端可能已经执行写入。保留原游戏、操作、对象、请求内容和幂等键，先核对任务或目标记录。需要重放时必须使用原键和原报文。
- `JOB_WAIT_TIMEOUT` 包含原 `job_id`，`next_action` 为 `resume_wait`。重新等待同一任务即可，不能重新提交生产或发布。
- `next_action` 为 `refresh_review` 时重新读取草稿、核对变更并审核。
- `next_action` 为 `retry_read` 时可以重试读取。`inspect_failure` 表示需要核对错误，`fix_request` 表示需要修正参数。

```sh
pnpm --silent erp4 api getAlbum --param game_id=pixel-bus --param album_id=<册 id> --with-etag --json --timeout 30
pnpm --silent erp4 job wait pixel-bus <原任务 id> --json --timeout 120
```

## 按用途新建册

用 `listExporters` 查看游戏声明。只选 `album_kind` 非空的入口，同组其他格式随正式发布一起生成。若有多页，继续按 `page` 取全。以下以 Pixel Bus 为例，两条新建命令各生成一本草稿。

```sh
game=pixel-bus
pnpm --silent erp4 api listExporters --param game_id="$game" --json > exporters.json
jq '.items[] | select(.album_kind != null) | {format,album_kind,products,contracts}' exporters.json
pnpm --silent erp4 api createAlbum --param game_id="$game" --json \
  --body '{"name":"关卡样册","exporter":"pixel-bus.client","slots":[{"name":"简单","requirements":[{"product_id":"level","count":2}]}]}'
pnpm --silent erp4 api createAlbum --param game_id="$game" --json \
  --body "$(jq -nc --arg digest "$contract_digest" '{name:"素材样册", exporter:"asset-pack", contract_digest:$digest}')"
```

素材册的 `contract_digest` 取自选定合同的 `digest`。先核对 `slots[].outputs` 的角色、输出键和规格，必需位置由服务端生成。通用册可选 `zip` 组合多种产品。

## 审核并发布正式册

先通过 `getAlbum` 确认 `release_formats`。正式册使用下列流程。通用册用册头 ETag 同步发布，不承担正式格式交付。以下命令要求设置 `game` 和 `album`。

```sh
pnpm --silent erp4 api getAlbumCells --param game_id="$game" --param album_id="$album" --json > reviewed.json
jq '{review_album,cells,problems,actions}' reviewed.json
```

检查册位、选件及校验结果后，从**这份已审文件**取摘要。重试同一次提交须复用幂等键。收到 412 应停止并重新审核。

```sh
digest=$(jq -ec 'select(.actions.publish.allowed) | .review_digest' reviewed.json)
key=$(node -p 'crypto.randomUUID()')
job=$(pnpm --silent erp4 api publishAlbum --param game_id="$game" --param album_id="$album" \
  --param if-match="$digest" --param idempotency-key="$key" --json | jq -er '.id')
pnpm --silent erp4 job wait "$game" "$job" --json
pnpm --silent erp4 api getAlbum --param game_id="$game" --param album_id="$album" --json
```

确认发布任务成功并且册头含本次修订的 `archives` 后，才能用 `exportAlbum` 和 `getJobFile` 下载。逐个格式比对修订、字节数和 SHA-256。撤回使用最新已发布册头的 ETag。旧任务、旧幂等键都不能恢复下载资格。
