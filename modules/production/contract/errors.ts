// Error codes of the production module: failures of production Jobs (ADR-0025 §1).
import { defineErrors } from "@erp4/platform";

export const PRODUCTION_ERRORS = defineErrors([
  {
    code: "PRODUCTION_BUILDER_UNAVAILABLE",
    status: null,
    title: "建模环境暂不可用",
    hint: "恢复 Docker 后重试，任务会重新检查冻结的镜像，不会改用其他镜像",
    retryable: true,
  },
  {
    code: "PRODUCTION_RENDER_FAILED",
    status: null,
    title: "三维出图失败",
    hint: "核对任务绑定的模型、配方和本机镜像，确认 Docker 可用后重新生产",
    retryable: false,
  },
  {
    code: "PRODUCTION_OUTPUT_INVALID",
    status: null,
    title: "产出不合产品声明",
    hint: "件数、媒体类型或内容校验不过，属于游戏代码问题",
    retryable: false,
  },
  {
    code: "PRODUCTION_BUILDER_IMAGE_INVALID",
    status: 422,
    title: "建模镜像与游戏声明不一致",
    hint: "用 tooling/blender/build-image.mjs 重新构建镜像，更新部署配置并重启 API 与 worker；镜像修复后以原参数重新生产",
    retryable: false,
  },
]);
