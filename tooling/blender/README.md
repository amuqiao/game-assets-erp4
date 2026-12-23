# 本机 Blender 建模与单帧出图

[三维模型](../../packages/sdk/README.md#三维生产原件)可独立导入、查找和恢复。建模和出图才启动 Blender。通用渲染接受自包含 GLB 和固定字段的 JSON 配方，建模只执行随镜像部署的受信版本。执行范围见 [ADR-0046](../../docs/adr/0046-blender-execution.md)。

## 启用与换版

在 ERP4 根目录使用本机 Docker 的 Unix socket。首次构建需要联网下载基础镜像和依赖。检查 [Dockerfile](Dockerfile) 与 [固定入口](render.py) 后构建。

```sh
docker build -t erp4-blender:local tooling/blender
docker image inspect --format '{{.Id}}' erp4-blender:local
```

部署者将第二条命令返回的完整 `sha256:…` 填入本机 `.env` 的 `ERP4_PRODUCTION_BLENDER_IMAGE`，保持 API 与 worker 一致。留空禁用渲染。任务无法指定镜像、命令或宿主目录。启用、停用或换版之前停止提交任务，等待队列清空或取消在途任务，再运行 `./run.sh up`。没有在线撤销。配置格式错误会阻止服务启动。镜像不存在、Docker 不可用或标签与游戏声明不符，启动时不探测，由配置检查报告并在受理建模任务时拒绝，运行时不拉取镜像。

保留需要复产的旧镜像，可用 `docker image save` 归档并用 `docker image load` 恢复，恢复后复核 ID。基础镜像和 Blender 版本固定，系统依赖仍可能更新，重新构建可能得到新 ID。环境不同需另建生产任务。只有确认不再需要旧环境复产并已停用后，才按完整 ID 管理本机旧镜像。删除镜像不会删除已登记的模型、配方或图片。

## 从一辆车得到两种图

1. 素材库选择「三维模型」，导入 GLB 后点名称打开详情抽屉。新建渲染时选择用途、投影、视角、灯光、尺寸和透明背景。常用参数可存为本游戏的共享预设。
2. 先出预览确认构图，再提交正式图。预览单边最多 4096 像素，正式图最多 2048 像素。两次渲染分别保存参数快照和镜像 ID，均可设为封面。勾选多个模型可批量应用同一规格。
3. 可直接下载原件或 PNG，也可指定一组记录导出图片 ZIP 或交接包。正式图可通过目标槽校验登记为皮肤图，沿用册发布。执行命令见 [CLI 示例](../../apps/cli/README.md#三维原件导入与渲染)。

## 画面与执行边界

- 角度以 Blender 坐标为准。零度从 −Y 看向模型中心，水平角为正时向 +X 转，正俯仰角从上方看。镜头按网格包围盒自动取景。模型自带的灯光和相机不参与取景。
- Cycles 使用 CPU，预览 24 样本，正式图 64 样本。实测 Debian arm64 构建缺少 OpenImageDenoise，固定关闭降噪。复杂模型可能超时，图像上限不保证任何模型都能在限时内完成。
- [执行适配器](../../modules/production/infrastructure/blender.ts)向标准输入写入一行配方 JSON 和 GLB 字节。建模只传一行指令，不附带脚本或模型。标准输出按操作只接收 GLB 或 PNG。容器非特权、禁网、根目录只读，无宿主挂载，限 2 CPU、2 GiB 内存、128 个进程和 512 MiB 临时盘。容器硬截止 120 秒，附加流限时 130 秒，任务预算 160 秒。
- `BLENDER_CLEANUP_FAILED` 表示无法确认容器清理，当前 worker 会封锁后续执行。用 `docker ps -a --filter label=erp4.blender=true` 核对容器与任务。确认无运行中任务、无遗留容器、Docker 恢复后再重启 worker。不要批量清理其他容器。

## 验证

```sh
python3 -B -m unittest discover -s tooling/blender
pnpm exec vitest run modules/production/test/unit/blender.test.ts modules/production/test/unit/model-render.test.ts
pnpm exec vitest run --project integration apps/server/test/integration/pixel-bus-models.test.ts
ERP4_TEST_BLENDER_IMAGE="$(docker image inspect --format '{{.Id}}' erp4-blender:local)" \
  pnpm exec vitest run --project integration apps/server/test/integration/pixel-bus-models.test.ts
```

倒数第二条检查未启用时仍能管理原件并拒绝出图。最后一条在测试库中实际运行两次 Blender，核对 PNG、来源和引用保护。测试变量只用于该次测试。

## 发布一个建模器

首个样例是[橘园小巴](../../games/pixel-bus/builders/orchard-v1/builder.json)。只启用一个随镜像封存的制作包。新造型可以在游戏下新建版本目录，原版本的归档独立保留。游戏注册[版本化生产任务](../../games/pixel-bus/src/server/model-builder.ts)，声明名称、涂装和行李参数。调用者只能选择声明中的参数。工作台仍然只管理三维模型。

1. 评审 Python、资源、许可、输入和输出。自制图的来源与使用范围随包保留。构建前校对上一节本机基础镜像的完整 ID。运行命令前确认目录内没有脚本缓存、未登记文件或链接。
2. 用[封存命令](seal.mjs)取出制作包。例中明确选择本地快照。正式发布用完整 Git 提交号替换 `--snapshot`，从提交读制作包和入口。命令只生成归档，不建镜像或启用服务。
3. 核对返回的 `source_sha256` 与[游戏登记摘要](../../games/pixel-bus/src/server/orchard-release.ts)一致。建模器换版时同步更新登记、任务类型和测试。服务实现或传递依赖改变建模语义时手动升 [codeVersion](../../modules/production/interface/game-jobs.ts) 的服务版本。重试指纹还包含版本、源码摘要和部署镜像。不要用新任务覆盖旧记录。
4. 构建镜像用[构建命令](build-image.mjs)。它读取封存归档中的 `manifest.json` 与 `package/builder.json`，以 `--network=none --pull=false` 构建，写入 `erp4.builder=<游戏>/<建模器>@<版本>` 与 `erp4.source_sha256=<摘要>` 两个标签，只向标准输出打印完整镜像 ID。标签不进 Dockerfile，不改变封存摘要。title 烘焙镜像由 [title-image.mjs](../../games/pixel-bus/builders/title-image.mjs) 构建，写入同样的标签。工作台首页「待处理」与 `GET /config-issues` 会在镜像不存在、Docker 不可用、缺少标签或摘要与游戏声明不一致时报告；受理建模任务时做同样比对并拒绝。启动不探测镜像。
5. 构建、隔离验收后，按上文排空并启用完整镜像 ID。归档目录、基础与最终镜像 ID、制作源码对应的游戏服务版本均须留存。清理 `var/` 前另行备份。换版或停用不清除已产模型。移除一个建模器先检查定时和批量引用，再撤下游戏任务声明，换回纯渲染镜像或其他已核准的制作包。

```sh
release=$(node tooling/blender/seal.mjs games/pixel-bus/builders/orchard-v1 --snapshot)
archive=$(echo "$release" | jq -er .dir)
echo "$release" | jq .
docker image inspect --format '{{.Id}}' erp4-blender:local
image=$(node tooling/blender/build-image.mjs "$archive")
ERP4_TEST_MODEL_IMAGE="$image" pnpm exec vitest run --project integration apps/server/test/integration/pixel-bus-models.test.ts
```

测试环境的 `ERP4_TEST_BLENDER_IMAGE` 用于旧版纯渲染镜像，`ERP4_TEST_MODEL_IMAGE` 用于支持建模的镜像。后者会用真实模型验证车灯、玻璃及原件下载。

## 制作橘园首页

从 ERP4 根目录运行，先按[CLI](../../apps/cli/README.md#三维原件导入与渲染)选择游戏。原件名称须唯一，任务 ID 和模型 ID 分开记录。独立模型用普通 GLB 材质，按需预览和打包。站台从同一份 GLB 恢复程序玻璃与车漆，恢复材质不新建车体网格。图标单独出图。按下列命令从已启用的镜像制作，参数 `image`、`archive` 与上方一致。

```sh
erp4_api() { pnpm --silent erp4 api "$@" --param game_id=pixel-bus --json; }
job=$(erp4_api submitJob --param Idempotency-Key=orchard-demo-1 --body \
  '{"type":"pixel_bus.orchard_coach_v1","params":{"name":"橘园示例车","paint":"CORAL","luggage":true}}' | jq -er .id)
model=$(pnpm --silent erp4 job wait pixel-bus "$job" --json | jq -er '.result.items[0].item_id')
erp4_api getItemContent --param "item_id=$model" --out var/coach.glb
node modules/production/infrastructure/artwork.mjs "$image" "$archive" var/coach.glb var/orchard-review
```

制作命令要求新的输出目录，使用生产容器的同一组隔离限制。成功时目录内含 `station.png`、`icons.png` 和记有输入、环境与输出摘要的 `receipt.json`。失败的残余文件不能作为交付。只把验收后的两张透明图交给排版端。场景和图集不写入素材库或正式册，单车正式图与封面仍走模型详情抽屉。

铭牌已栅格化。需要改字时可在 macOS 用 Pillow 运行包内的 `plaque.py`，依次传入输出目录和苹方字体文件。更新图片后重新封存，无需向容器提供字体。

## 验证旅行小巴的双扇后门

[旅行小巴](../../games/pixel-bus/builders/travel-v1/builder.json)是独立制作包。以下命令只构建本地审图镜像，沿用已有隔离执行器。运行前准备好 `erp4-blender:local`。每次使用新的输出目录，不切换服务镜像，不注册新任务。

```sh
set -e
d=$(mktemp -d var/travel-review.XXXXXXXX)
node tooling/blender/seal.mjs games/pixel-bus/builders/travel-v1 --snapshot > "$d/archive.json"
archive=$(jq -er .dir "$d/archive.json")
image=$(node tooling/blender/build-image.mjs "$archive")
node --input-type=module - "$image" "$archive" "$d/proof.glb" <<'JS'
import {readFileSync,writeFileSync} from 'node:fs';
import {runBlender} from './modules/production/infrastructure/blender.ts';
const [image, archive, path] = process.argv.slice(2);
const {source_sha256}=JSON.parse(readFileSync(archive+'/manifest.json'));
const {game_id,builder_id,version}=JSON.parse(readFileSync(archive+'/package/builder.json'));
const command={game_id,builder_id,version,source_sha256,operation:'BUILD',params:{paint:'CORAL'}};
const result=await runBlender(image,new Uint8Array(),Buffer.from(JSON.stringify(command)),AbortSignal.timeout(120000));
writeFileSync(path,result,{flag:'wx'});
JS
node modules/production/infrastructure/artwork.mjs "$image" "$archive" "$d/proof.glb" "$d/proof"
node games/pixel-bus/builders/check-travel.mjs "$d/proof.glb" "$d/proof"
```

`CORAL` 是珊瑚红，`NEUTRAL` 用于检查车漆明暗。车身朝 Blender −Y，两扇后门各自绕车尾转轴打开，`Boarding` 标记中央门槛。`rear.png` 从背面检查关门、半开、停稳。俯视的 `doors.png` 从左到右为 0 至 8 帧，第 7 帧稳定全开，第 8 帧仅表示回弹前的最大张角。两张图与 `receipt.json` 一起留在本地。

按上文的三维原件导入流程可将 `proof.glb` 存入本机素材库，来源注明涂装和封存摘要。单帧预览用正交投影、透明背景、棚灯。商店斜侧用水平 46°、俯角 23°，关卡静帧用水平 0°、俯角 58°。静帧自动取景，动画固定取景，不能混用帧的裁切位置。后门分镜用于审图，尚未拆分运行时的车漆、固定细节和高光。

## 首发双车复产与交付

[首发车队](../../games/pixel-bus/builders/fleet-v1/builder.json)分别生成旅行小巴和飞燕小巴。两款共用车尾中心上客点和门轴方向，外形随 `style` 选择。使用前节的本地基础镜像，在仓库根目录用 Bash 运行。新目录保存快照位置、镜像标识、两件模型、烘焙图和收据。此命令不写服务。

```bash
set -euo pipefail
mkdir -p var
d=$(mktemp -d var/fleet.XXXXXXXX)
node tooling/blender/seal.mjs games/pixel-bus/builders/fleet-v1 --snapshot > "$d/archive.json"
archive=$(jq -er .dir "$d/archive.json")
image=$(node tooling/blender/build-image.mjs "$archive")
echo "$image" > "$d/image.id"
for style in tour swift; do
 node --input-type=module - "$image" "$archive" "$d/$style.glb" "$style" <<'JS'
import {readFileSync,writeFileSync} from 'node:fs';
import {runBlender} from './modules/production/infrastructure/blender.ts';
const [image,archive,path,style]=process.argv.slice(2);
const {source_sha256}=JSON.parse(readFileSync(archive+'/manifest.json'));
const {game_id,builder_id,version}=JSON.parse(readFileSync(archive+'/package/builder.json'));
const command={game_id,builder_id,version,source_sha256,operation:'BUILD',params:{style}};
const result=await runBlender(image,new Uint8Array(),Buffer.from(JSON.stringify(command)),AbortSignal.timeout(120000));
writeFileSync(path,result,{flag:'wx'});
JS
 node modules/production/infrastructure/artwork.mjs "$image" "$archive" "$d/$style.glb" "$d/$style"
 mv "$d/$style.glb" "$d/$style/model.glb"
 echo "$style ok"
done
node games/pixel-bus/builders/check-fleet.mjs "$d"
```

交付时分别登记三维模型及两张皮肤图。关卡用的两张 `drive.png` 同属 `car.body`，在同一册内必须填写同一个 `assembly`（本批为 `fleet.launch`），通过变体号区分车型。每列是一帧，三行依次为灰度车漆、固定细节与高光。商店用 `portrait.png` 单帧独立槽。发布后导出四个图槽，逐一核对收据中的图片摘要。模型保留在库内，无需交给游戏运行。

## 方块乘客复产与验收

[乘客制作包](../../games/pixel-bus/builders/passenger-v1/builder.json)沿用上一节的隔离构建流程。复制上面的 Bash 段，将 `var/fleet.XXXXXXXX` 改为 `var/passengers.XXXXXXXX`，制作包改为 `passenger-v1`，首发两款的循环改为 `for style in default pixel; do`，最后用下方的乘客检查命令替换车辆检查。复产只写本地新目录，登记和发布独立进行。

- [造型](../../games/pixel-bus/builders/passenger-v1/model.py)维护无装饰方块头、短躯干、收腕的拳套和厚底鞋。小旅客用圆角与鼓鞋头，像素小子用平切角。先看单色剪影能否认出拳面、拇指和鞋底，再调光照。两款共享动作。
- [骨架与动作](../../games/pixel-bus/builders/passenger-v1/rig.py)从第 4 版起用一副 16 骨骨架驱动 10 个网格。肘膝附近的连续表面按权重弯曲，头、拳套和鞋分别跟随单骨，关节本身不可见。Blender 以 24 fps 导入后第 1 帧站立，2–9 逐格迈步，10 与 2 闭合。看跑步只循环 2–9。导出单个动画片段，保留每帧采样，避免常量通道被压缩为阶跃。复产旧版请使用对应收据的封存包。
- [取景与烘焙](../../games/pixel-bus/builders/passenger-v1/bake.py)从同一份 GLB 输出三个视角。原色 `portrait.png` 使用第 8 帧腾空姿势，检查商店大图与货架缩略图能否分清两手两脚，`run.png` 供放大检查摆臂和蹬腿。关卡用 `drive.png`，每格 48×60，九格依次为站立与跑步八姿。站姿头部用 85°正交俯视真实渲染，跑步身体另用较低机位；九格共用同一头部渲染，保证大小、位置与倒角厚度一致。中心识色区清除光照色偏，外沿保留模型受光，边界留一圈透明。站立只露两截脚尖；手臂与脚组使用各自固定的正交机位，把八步收紧到头下九个纹素内，八个相位保持双脚轮流领先。
- [验收](../../games/pixel-bus/builders/check-passengers.mjs)核对同批源码、收据、无装饰头部、骨架层级、蒙皮权重、肘膝相对旋转、循环、图格边界、识色、倒角明暗、站立脚尖和八步轮廓。另看前排双脚、画格接缝、起步位置和浅深色识别。游戏仅需按册取用选中的贴图，原件、放大审图和 Blender 环境留在制作端。

只验收选中的原色与像素两款时，显式传入款式；省略时仍验收制作包中的全部款式。款式重复或未知会报错。

```sh
node games/pixel-bus/builders/check-passengers.mjs "$d" default pixel
```

已有原件只换取景时，先按上文封存当前制作包并构建本地隔离镜像，再把原件传给 `artwork.mjs`，输出使用新的目录；勿重新 BUILD 或覆盖历史收据。模型本身改变则从新版封存包重新 BUILD。`receipt.json` 的 `model_sha256` 应与放在同目录的 `model.glb` 一致；`source_sha256` 标识本次封存的取景脚本。只通过本地审图不会自动登记或发布。

### 默认款清漆材质

默认小旅客使用 [passenger-gloss](../../games/pixel-bus/builders/passenger-gloss/builder.json)。像素小子继续使用上面的 `passenger-v1`。新默认款沿用车队的隔离构建命令，将制作包换成 `passenger-gloss`，临时目录模板换成 `var/gloss.XXXXXXXX`，只迭代 `for style in default; do`，最后用下方命令验收。

```sh
node games/pixel-bus/builders/check-gloss.mjs "$d/default"
```

- `sculpt.py` 制作方块头和连体身体，`rig.py` 绑定十六根骨骼。第 0 帧站立，第 1 至 25 帧为首尾闭合的跑步周期。改造型或动作时重建 GLB。
- `bake.py` 的商店图采用第 22 帧和清漆灯光。关卡九帧共用头顶投影，身体单独取景，站姿和跑姿都保留完整双臂。调整头宽时需同步核对游戏中的格距与手套露出量。`glint.py` 在同一投影内生成一张白色高光遮罩，中央识色区透明。只改灯光或高光时从原 GLB 重新烘焙。
- 新版默认款素材册 `passengers.stride` 收入关卡灰度图集、商店图和单帧 `shine.png`。高光使用独立槽 `passengers.default.shine`，消费侧按每一帧的局部坐标读取透明度。模型详情关联这三件原图和仅供审图的八帧 `run.png`。

## 从已登记烘焙记录复产

模型详情中的「复制复产命令」提供下面的只读入口。在 ERP4 根目录执行，命令通过现有 CLI 分页查找该模型的记录，显示冻结配方、原件摘要和历史镜像 ID，不下载原件或启动 Blender。

```sh
node modules/production/infrastructure/rebake.mjs <game_id> <model_id> <render_id>
```

复核本地镜像和封存包后，显式追加三个参数才执行。镜像须为与记录相同的完整 `sha256:…` ID，已存在于本机且经部署者信任；封存包须保留完整 `manifest.json` 和 `package/`，内容、建模器、版本、工序和尺寸均与记录一致。缺少旧镜像或封存包时应先独立恢复并核对，命令不会拉取、构建或启用镜像。

```sh
node modules/production/infrastructure/rebake.mjs <game_id> <model_id> <render_id> \
  <trusted-image-id> <sealed-directory> <new-output-dir>
```

命令只通过 `getItemContent` 下载所属模型的 GLB，检查原件摘要和 GLB 合同，再复用生产隔离执行器重烘所选单一工序；不执行封存包中的宿主脚本。新目录保留 `model.glb`、选中工序的 PNG 和原格式的 `receipt.json`。`comparison.json` 单独记录原渲染记录、配方和图片摘要比较。摘要不同会明确提示复核，不替换原件，不自动导入或登记。失败时可能留下局部文件；缺少有效收据的目录不能作为交付，重试须使用另一新目录。原来的四参数 `artwork.mjs` 命令仍生成封存包中的全部工序；末尾可追加一个工序名，只生成该工序。
