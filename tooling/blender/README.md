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

每个制作包由 `builder.json` 声明版本、参数、输出和文件清单。车队离线制作见下一节，服务端标题任务见[游戏声明](../../games/pixel-bus/src/server/title-job.ts)。

1. 评审 Python、资源、许可、输入和输出。自制图的来源与使用范围随包保留。构建前校对上一节本机基础镜像的完整 ID。运行命令前确认目录内没有脚本缓存、未登记文件或链接。
2. 用[封存命令](seal.mjs)取出制作包。例中明确选择本地快照。正式发布用完整 Git 提交号替换 `--snapshot`，从提交读制作包和入口。命令只生成归档，不建镜像或启用服务。
3. 核对返回的 `source_sha256` 与[标题登记摘要](../../games/pixel-bus/src/server/title-release.ts)一致。建模器换版时同步更新登记、任务类型和测试。服务实现或传递依赖改变建模语义时手动升 [codeVersion](../../modules/production/interface/game-jobs.ts) 的服务版本。重试指纹还包含版本、源码摘要和部署镜像。不要用新任务覆盖旧记录。
4. 构建镜像用[构建命令](build-image.mjs)。它读取封存归档中的 `manifest.json` 与 `package/builder.json`，以 `--network=none --pull=false` 构建，写入 `erp4.builder=<游戏>/<建模器>@<版本>` 与 `erp4.source_sha256=<摘要>` 两个标签，只向标准输出打印完整镜像 ID。标签不进 Dockerfile，不改变封存摘要。title 烘焙镜像由 [title-image.mjs](../../games/pixel-bus/builders/title-image.mjs) 构建，写入同样的标签。工作台首页「待处理」与 `GET /config-issues` 会在镜像不存在、Docker 不可用、缺少标签或摘要与游戏声明不一致时报告；受理建模任务时做同样比对并拒绝。启动不探测镜像。
5. 构建、隔离验收后，按上文排空并启用完整镜像 ID。归档目录、基础与最终镜像 ID、制作源码对应的游戏服务版本均须留存。清理 `var/` 前另行备份。换版或停用不清除已产模型。移除一个建模器先检查定时和批量引用，再撤下游戏任务声明，换回纯渲染镜像或其他已核准的制作包。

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

## 乘客比例试制

[乘客工作台](../../games/pixel-bus/studios/passengers/README.md)的比例对照使用 [passenger_gloss@3](../../games/pixel-bus/builders/passenger-gloss/builder.json) 的封存镜像和基准收据。复产时使用上节的隔离构建流程，制作包选 `passenger-gloss`，只运行 `default` 款，输出目录须独立。用 `node games/pixel-bus/builders/check-gloss.mjs "$d/default"` 核对收据、模型与贴图。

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
