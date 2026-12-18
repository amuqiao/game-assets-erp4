# 本机 Blender 单帧出图

[模型和配方](../../packages/sdk/README.md#三维生产原件)可以单独导入、查找和恢复。只有执行预览或正式出图任务时才会启动 Blender。当前只接受自包含 GLB 和有固定字段的 JSON 配方。执行范围见 [ADR-0046](../../docs/adr/0046-blender-execution.md)。

## 启用与换版

在 ERP4 根目录使用本机 Docker 的 Unix socket。首次构建需要联网下载基础镜像和依赖。检查 [Dockerfile](Dockerfile) 与 [固定入口](render.py) 后构建。

```sh
docker build -t erp4-blender:local tooling/blender
docker image inspect --format '{{.Id}}' erp4-blender:local
```

部署者将第二条命令返回的完整 `sha256:…` 填入本机 `.env` 的 `ERP4_PRODUCTION_BLENDER_IMAGE`，保持 API 与 worker 一致。留空禁用渲染。任务无法指定镜像、命令或宿主目录。启用、停用或换版之前停止提交任务，等待队列清空或取消在途任务，再运行 `./run.sh up`。没有在线撤销。配置错误会阻止服务启动，镜像不存在或 Docker 不可用则执行失败，运行时不拉取镜像。

保留需要复产的旧镜像，可用 `docker image save` 归档并用 `docker image load` 恢复，恢复后复核 ID。基础镜像和 Blender 版本固定，系统依赖仍可能更新，重新构建可能得到新 ID。环境不同需另建生产任务。只有确认不再需要旧环境复产并已停用后，才按完整 ID 管理本机旧镜像。删除镜像不会删除已登记的模型、配方或图片。

## 从一辆车得到两种图

按 [CLI 示例](../../apps/cli/README.md#三维原件导入)导入一次模型、两份配方。可从 [预览配方](../../packages/sdk/examples/render-recipe.json) 改出第二份，设 `purpose` 为 `render`、`projection` 为 `perspective`，使用新的导入键。用返回的件 ID 替换下方占位值。重复同一请求时沿用幂等键，变更输入时换键。

```sh
pnpm --silent erp4 api submitJob --param game_id=bead-bus2 --param Idempotency-Key=bus-preview-v1 \
  --body '{"type":"bead_bus2.model_preview","params":{"model":"模型ID","recipe":"预览配方ID","name":"小巴斜侧面"}}'
pnpm --silent erp4 api submitJob --param game_id=bead-bus2 --param Idempotency-Key=bus-render-v1 \
  --body '{"type":"bead_bus2.model_render","params":{"model":"模型ID","recipe":"正式配方ID","target_slot":"home.bus"}}'
pnpm --silent erp4 api getJob --param game_id=bead-bus2 --param job_id=任务ID
```

在工作台的生产任务中查看结果，或在素材库打开「模型预览」和「皮肤图」查看原图与来源。每张图都有模型和配方两项来源、渲染环境 ID。任务的 `basis.model_render` 还记录两份原件的摘要。预览单边最多 4096 像素，不进入交付包。正式图为单帧，单边最多 2048 像素，仍受皮肤槽的尺寸、透明度和染色规则约束。出图成功后仍需选件交付。

## 画面与执行边界

- 角度以 Blender 坐标为准。零度从 −Y 看向模型中心，水平角为正时向 +X 转，正俯仰角从上方看。镜头按网格包围盒自动取景。模型自带的灯光和相机不参与取景。
- Cycles 使用 CPU，预览 24 样本，正式图 64 样本。实测 Debian arm64 构建缺少 OpenImageDenoise，固定关闭降噪。复杂模型可能超时，图像上限不保证任何模型都能在限时内完成。
- [执行适配器](../../modules/production/infrastructure/blender.ts)向标准输入写入一行配方 JSON 和 GLB 字节。标准输出只接收 PNG。容器非特权、禁网、根目录只读，无宿主挂载，限 2 CPU、2 GiB 内存、128 个进程和 512 MiB 临时盘。容器硬截止 120 秒，附加流限时 130 秒，任务预算 160 秒。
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
