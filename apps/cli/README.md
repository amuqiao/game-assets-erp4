# apps/cli

`erp4` 命令行。全部命令与退出码见 [docs/guides/commands.md](../../docs/guides/commands.md)，边界见 ADR-0038 §3。本文写 `erp4 png`、`erp4 audio` 的用法示例，以及怎样把件的原件取到本地、把本地文件导入成件。

## 取件原件到本地

`png` 只处理本地文件，不认件 id。要取件，先用 `erp4 api` 下载原件（`--out` 只用于 GET，把响应字节原样写进文件）：

```sh
pnpm --silent erp4 api getItemContent --param game_id=bead-bus2 --param item_id=<件 id> --out var/png/car.png
```

## `erp4 products`：产品变更怎么确认

代码里改了产品声明（ADR-0043）：无损的变更 api 启动时自动生效；影响旧件、改名、删除要先看计划、再确认。确认前只冻结该产品，其他产品照常。

```sh
# 看计划：每条的类别、差异、件数、不合规件样例
pnpm --silent erp4 products plan --game bead-bus2

# 确认一条（再输入一遍产品 id；新增必填属性可回填；等 Job 执行完）
pnpm --silent erp4 products apply --game bead-bus2 --product theme --confirm theme
pnpm --silent erp4 products apply --game card-lab --product card --confirm card --backfill faction=A
# 每件不同（名称、描述一类）：按件映射，须覆盖全部缺值件
pnpm --silent erp4 products apply --game card-lab --product card --confirm card --backfill-file title=@titles.json

# 函数（校验、测量）改了，计划里看不出：先重校，再 plan 与 apply
pnpm --silent erp4 products recheck --game card-lab --product card
```

有未结束的 Job、被别的产品的件派生或在已发布的册里时，apply 退出 1 并列出持有者：先处理它们再确认。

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

同样在本地运行，只处理文件、不认件 id。负数选项写成 `--lufs=-14`（单独的 `-14` 会被当成选项）。规整的目标与上限是游戏令牌（bead-bus2 在 `data/audio-conform.json`），这里只是试听前的快速试样。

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

## 导入本地文件为件

导入接口（`importItem`）是 multipart：`--body` 的各字段按顺序成文本部分（`metadata` 须在文件之前），`--file 字段=路径` 是文件部分，媒体类型按扩展名定（认不出的用 `;type=` 指明）。导入键相同且内容相同时返回已有的件：

```sh
pnpm --silent erp4 api importItem --param game_id=bead-bus2 \
  --body '{"metadata":{"product_id":"audio","attributes":{"name":"主界面音乐","type":"MUSIC","description":"温暖的尤克里里与马林巴循环曲","origin":"gaa 背景音乐@1"},"sources":[],"import_key":"gaa-bgm@1"}}' \
  --file content=var/audio/bgm.mp3
```

## 三维原件导入与渲染

可直接导入现成 GLB，也可用生产任务从已部署的建模器生成模型。查看[建模器发布与橘园首页制作](../../tooling/blender/README.md#制作橘园首页)。两种来源共用模型抽屉、预设和交接包。

在仓库根目录执行。示例用 jq 提取 JSON 字段，Agent 也可直接解析标准输出。将 `var/bus.glb`、来源、许可和导入键换成真实值。同一次写入的网络重试复用导入键或幂等键，新一轮生产换键。

```sh
erp4_api() { pnpm --silent erp4 api "$@" --param game_id=bead-bus2 --json; }
model=$(erp4_api importItem \
  --body '{"metadata":{"product_id":"model_asset","attributes":{"name":"小巴","origin":"自行建模","license":"自有版权"},"sources":[],"import_key":"bus-v1"}}' \
  --file content=var/bus.glb | jq -er .id)
recipe=$(jq '.purpose="RENDER"' packages/sdk/examples/render-recipe.json)
view=$(jq -nc --argjson recipe "$recipe" '{name:"斜侧面",recipe:$recipe}')
plan=$(jq -nc --arg m "$model" --argjson v "$view" '{input:{models:[$m],views:[$v]}}' | \
  erp4_api callTool --param tool_name=model_render_plan --body -)
echo "$plan" | jq .output.jobs
```

`erp4 mcp` 提供 `bead-bus2_model_render_plan`，参数直接传 `models` 和 `views`。模型数乘视角数最多 200。计划仅校验参数与生成请求体，不查询库存。要批量出图，逐条检查并提交 `output.jobs[]`，按模型和视角记录任务 ID 与失败原因。

共享预设可选。以下示例读取整个集合并追加一个新名称。若保存遇到版本冲突，重新读取、核对差异后编辑。保留 ETag 的双引号。

```sh
current=$(erp4_api getRenderPresets --with-etag)
echo "$current" | jq --argjson v "$view" '.body | .presets += [$v]' | \
  erp4_api saveRenderPresets --param "If-Match=$(echo "$current" | jq -er .etag)" --body -
```

下列命令显式启动一次渲染。检查任务成功后用记录 ID 下载，设封面时传 `null` 可取消。预览使用 `PREVIEW`，仅 `RENDER` 可转皮肤。

```sh
job=$(echo "$plan" | jq '.output.jobs[0]' | erp4_api submitJob --param Idempotency-Key=bus-v1-side-1 --body - | jq -er .id)
render=$(pnpm --silent erp4 job wait bead-bus2 "$job" --json | jq -er '.result.render_id')
erp4_api listModelRenders --param "item_id=$model"
erp4_api getModelRenderContent --param "item_id=$model" --param "render_id=$render" --out var/side.png
erp4_api setModelRenderCover --param "item_id=$model" --body "$(jq -nc --arg r "$render" '{render_id:$r}')"
```

按需导出只读取已有文件。交接包附原件与清单。只取所选图时用 `RENDERS`、`include_recipes: false` 和文件名 `renders.zip`。省略整个 `model_export` 仍导出原件 ZIP。

```sh
export_job=$(jq -nc --arg m "$model" --arg r "$render" \
  '{item_ids:[$m],model_export:{kind:"HANDOFF",render_ids:[$r],include_recipes:true}}' | \
  erp4_api exportItems --param Idempotency-Key=bus-v1-review-1 --body - | jq -er .id)
pnpm --silent erp4 job wait bead-bus2 "$export_job" --json
erp4_api getJobFile --param "job_id=$export_job" --param name=model-handoff.zip --out var/model-handoff.zip
```

只有确需登记为皮肤图时才执行以下操作。它复核目标槽并复用 PNG，随后仍通过册选件和发布。

```sh
jq -nc --arg m "$model" --arg r "$render" \
  '{type:"bead_bus2.model_skin",params:{model:$m,render_id:$r,target_slot:"home.bus"}}' | \
  erp4_api submitJob --param Idempotency-Key=bus-v1-skin-1 --body -
```
