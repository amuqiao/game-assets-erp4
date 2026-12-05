// 本机 CLIP 匹配器（ADR-0019 §16、ADR-0004「可读性依赖」）：Transformers.js 官方零样本图像分类 pipeline + 合并模型
// `onnx/model_quantized.onnx`（q8；`logits_per_image` 已乘训练所得的 logit 系数，pipeline 再做 softmax）。按绝对目录加载、
// 不联网、不读别的缓存；`env` 是进程级全局单例，只在这里设。每个进程第一次匹配时加载一次，失败不缓存。
import { isAbsolute, join } from "node:path";
import { AppError } from "@erp4/platform";
import { env, pipeline, RawImage } from "@huggingface/transformers";
import type { ImageMatcher, RgbImage } from "../application/match.ts";

/** 固定的模型与修订号（ADR-0004、ADR-0019 §16）；换模型改这里，结果里的 `model` 随之改变。 */
export const CLIP_MODEL = {
  repo: "Xenova/clip-vit-base-patch32",
  revision: "6b7c523703ae26e39be4b03774966f8571c7f523",
  dtype: "q8",
} as const;

/** 结果里的模型标识。 */
export const CLIP_MODEL_NAME = `${CLIP_MODEL.repo}@${CLIP_MODEL.revision.slice(0, 7)}/${CLIP_MODEL.dtype}`;

/** Transformers.js 按 `cacheDir` 与非 `main` 修订号下载时的目录布局：`<根>/<repo>/<修订号>/`。 */
export const clipModelDir = (root: string): string => join(root, CLIP_MODEL.repo, CLIP_MODEL.revision);

/** CLIP 文本塔的上下文长度（含首尾特殊 token）；超出即不合法，不静默截断。 */
export const CLIP_TOKENS_MAX = 77;

const TASK = "zero-shot-image-classification";
/** 单线程推理：不与 worker 的计算线程池抢核，同机结果稳定。 */
const SESSION_OPTIONS = { intraOpNumThreads: 1, interOpNumThreads: 1 };

type Classifier = Awaited<ReturnType<typeof loadClassifier>>;

function offline(): void {
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.useFSCache = false;
  env.useBrowserCache = false;
  // 绝对目录按「localModelPath + 路径」拼出，根设为「/」即原样使用。
  env.localModelPath = "/";
}

async function loadClassifier(dir: string) {
  offline();
  return pipeline(TASK, dir, { dtype: CLIP_MODEL.dtype, session_options: SESSION_OPTIONS });
}

export interface ClipMatcherOptions {
  /** 模型根目录（绝对路径，如仓库的 `var/models`）；模型文件在 `clipModelDir(root)`。 */
  readonly root: string;
}

export function createClipMatcher(options: ClipMatcherOptions): ImageMatcher {
  if (!isAbsolute(options.root)) throw new Error(`CLIP model root must be absolute: ${options.root}`);
  const dir = clipModelDir(options.root);
  let loading: Promise<Classifier> | null = null;
  const classifier = (): Promise<Classifier> => {
    loading ??= loadClassifier(dir).catch((error: unknown) => {
      loading = null;
      const message = error instanceof Error ? error.message : String(error);
      throw new AppError("IMAGE_MATCHER_UNAVAILABLE", {
        detail: `加载模型失败（${dir}）：${message}；运行 ./run.sh models 下载模型`,
      });
    });
    return loading;
  };
  return {
    model: CLIP_MODEL_NAME,
    async match(image: RgbImage, labels: readonly string[]): Promise<number[]> {
      const run = await classifier();
      for (const label of labels) {
        const tokens = run.tokenizer.encode(label).length;
        if (tokens > CLIP_TOKENS_MAX)
          throw new AppError("IMAGE_MATCH_INPUT_INVALID", {
            detail: `标签「${label.slice(0, 40)}…」${tokens} 个 token，超过 ${CLIP_TOKENS_MAX}`,
          });
      }
      const raw = new RawImage(new Uint8ClampedArray(image.data), image.width, image.height, 3);
      const output = (await run(raw, [...labels], { hypothesis_template: "{}" })) as { label: string; score: number }[];
      const score = new Map(output.map((o) => [o.label, o.score]));
      return labels.map((label) => {
        const p = score.get(label);
        if (p === undefined) throw new Error(`CLIP output has no score for label ${label}`);
        return p;
      });
    },
  };
}
