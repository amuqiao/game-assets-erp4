# 本机 Blender 建模与单帧出图

[三维模型](../../packages/sdk/README.md#三维生产原件)可独立导入、查找和恢复。建模和出图才启动 Blender。通用渲染接受自包含 GLB 和固定字段的 JSON 配方，建模只执行随镜像部署的受信版本。执行范围见 [ADR-0046](../../docs/adr/0046-blender-execution.md)。

## 启用与换版

在 ERP4 根目录使用本机 Docker 的 Unix socket。首次构建需要联网下载基础镜像和依赖。检查 [Dockerfile](Dockerfile) 与 [固定入口](render.py) 后构建。

```sh
docker build -t erp4-blender:local tooling/blender
docker image inspect --format '{{.Id}}' erp4-blender:local
```

部署者将第二条命令返回的完整 `sha256:…` 填入本机 `.env` 的 `ERP4_PRODUCTION_BLENDER_IMAGE`，保持 API 与 worker 一致。留空禁用渲染。任务无法指定镜像、命令或宿主目录。启用、停用或换版之前停止提交任务，等待队列清空或取消在途任务，再运行 `./run.sh up`。没有在线撤销。配置错误会阻止服务启动，镜像不存在或 Docker 不可用则执行失败，运行时不拉取镜像。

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
pnpm exec vitest run --project integration apps/server/test/integration/bead-bus2-models.test.ts
ERP4_TEST_BLENDER_IMAGE="$(docker image inspect --format '{{.Id}}' erp4-blender:local)" \
  pnpm exec vitest run --project integration apps/server/test/integration/bead-bus2-models.test.ts
```

倒数第二条检查未启用时仍能管理原件并拒绝出图。最后一条在测试库中实际运行两次 Blender，核对 PNG、来源和引用保护。测试变量只用于该次测试。

## 发布一个建模器

首个样例是[橘园小巴](../../games/bead-bus2/builders/orchard-v1/builder.json)。只启用一个随镜像封存的制作包。新造型可以在游戏下新建版本目录，原版本的归档独立保留。游戏注册[版本化生产任务](../../games/bead-bus2/src/server/model-builder.ts)，声明名称、涂装和行李参数。调用者只能选择声明中的参数。工作台仍然只管理三维模型。

1. 评审 Python、资源、许可、输入和输出。自制图的来源与使用范围随包保留。构建前校对上一节本机基础镜像的完整 ID。运行命令前确认目录内没有脚本缓存、未登记文件或链接。
2. 用[封存命令](seal.mjs)取出制作包。例中明确选择本地快照。正式发布用完整 Git 提交号替换 `--snapshot`，从提交读制作包和入口。命令只生成归档，不建镜像或启用服务。
3. 核对返回的 `source_sha256` 与[游戏登记摘要](../../games/bead-bus2/src/server/orchard-release.ts)一致。建模器换版时同步更新登记、任务类型和测试。服务实现或传递依赖改变建模语义时手动升 [codeVersion](../../modules/production/interface/game-jobs.ts) 的服务版本。重试指纹还包含版本、源码摘要和部署镜像。不要用新任务覆盖旧记录。
4. 构建、隔离验收后，按上文排空并启用完整镜像 ID。归档目录、基础与最终镜像 ID、制作源码对应的游戏服务版本均须留存。清理 `var/` 前另行备份。换版或停用不清除已产模型。移除一个建模器先检查定时和批量引用，再撤下游戏任务声明，换回纯渲染镜像或其他已核准的制作包。

```sh
release=$(node tooling/blender/seal.mjs games/bead-bus2/builders/orchard-v1 --snapshot)
archive=$(echo "$release" | jq -er .dir)
echo "$release" | jq .
docker image inspect --format '{{.Id}}' erp4-blender:local
docker build --network=none --pull=false -t erp4-blender:review "$archive"
image=$(docker image inspect --format '{{.Id}}' erp4-blender:review)
ERP4_TEST_MODEL_IMAGE="$image" pnpm exec vitest run --project integration apps/server/test/integration/bead-bus2-models.test.ts
```

测试环境的 `ERP4_TEST_BLENDER_IMAGE` 用于旧版纯渲染镜像，`ERP4_TEST_MODEL_IMAGE` 用于支持建模的镜像。后者会用真实模型验证车灯、玻璃及原件下载。

## 制作橘园首页

从 ERP4 根目录运行，先按[CLI](../../apps/cli/README.md#三维原件导入与渲染)选择游戏。原件名称须唯一，任务 ID 和模型 ID 分开记录。独立模型用普通 GLB 材质，按需预览和打包。站台从同一份 GLB 恢复程序玻璃与车漆，恢复材质不新建车体网格。图标单独出图。按下列命令从已启用的镜像制作，参数 `image`、`archive` 与上方一致。

```sh
erp4_api() { pnpm --silent erp4 api "$@" --param game_id=bead-bus2 --json; }
job=$(erp4_api submitJob --param Idempotency-Key=orchard-demo-1 --body \
  '{"type":"bead_bus2.orchard_coach_v1","params":{"name":"橘园示例车","paint":"CORAL","luggage":true}}' | jq -er .id)
model=$(pnpm --silent erp4 job wait bead-bus2 "$job" --json | jq -er '.result.items[0].item_id')
erp4_api getItemContent --param "item_id=$model" --out var/coach.glb
node modules/production/infrastructure/artwork.mjs "$image" "$archive" var/coach.glb var/orchard-review
```

制作命令要求新的输出目录，使用生产容器的同一组隔离限制。成功时目录内含 `station.png`、`icons.png` 和记有输入、环境与输出摘要的 `receipt.json`。失败的残余文件不能作为交付。只把验收后的两张透明图交给排版端。场景和图集不写入素材库或正式册，单车正式图与封面仍走模型详情抽屉。

铭牌已栅格化。需要改字时可在 macOS 用 Pillow 运行包内的 `plaque.py`，依次传入输出目录和苹方字体文件。更新图片后重新封存，无需向容器提供字体。
