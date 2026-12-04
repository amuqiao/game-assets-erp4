// 下载 `images.match` 的 CLIP 模型（ADR-0019 §16）：`./run.sh models [镜像地址]` 调用本脚本，参数是模型根目录（绝对路径）。
// 由 Transformers.js 自己按固定修订号下载（写临时文件再改名，可安全重跑）；已齐全则不联网。镜像地址替换
// `https://huggingface.co/`（国内网络可用镜像）。退出码：0 齐全；1 下载失败；2 用法错误。
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { env, pipeline } from "@huggingface/transformers";
import { CLIP_MODEL, clipModelDir } from "../infrastructure/clip-matcher.ts";

/** 运行时按绝对目录加载需要的文件（合并模型 + 配置 + 分词器）。 */
export const CLIP_FILES = [
  "config.json",
  "preprocessor_config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "onnx/model_quantized.onnx",
] as const;

const [root, host] = process.argv.slice(2);
if (root === undefined || !isAbsolute(root)) {
  console.error("用法：node modules/images/scripts/fetch-clip.ts <模型根目录（绝对路径）> [镜像地址]");
  process.exit(2);
}
const dir = clipModelDir(root);
const missing = () => CLIP_FILES.filter((file) => !existsSync(join(dir, file)));
if (missing().length === 0) {
  console.log(`模型已齐全：${dir}`);
  process.exit(0);
}
env.cacheDir = root;
env.allowRemoteModels = true;
env.allowLocalModels = false;
if (host !== undefined) env.remoteHost = host.endsWith("/") ? host : `${host}/`;
console.log(`下载 ${CLIP_MODEL.repo}@${CLIP_MODEL.revision.slice(0, 7)}（${CLIP_MODEL.dtype}，约 160 MB）到 ${dir} …`);
try {
  const classifier = await pipeline("zero-shot-image-classification", CLIP_MODEL.repo, {
    dtype: CLIP_MODEL.dtype,
    revision: CLIP_MODEL.revision,
  });
  await classifier.dispose();
} catch (error) {
  console.error(
    `下载失败（可直接重跑；网络不通时传镜像地址）：${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}
const left = missing();
if (left.length > 0) {
  console.error(`下载后仍缺文件：${left.join("、")}`);
  process.exit(1);
}
console.log(`模型已齐全：${dir}`);
