import type { RJSFSchema } from "@rjsf/utils";
import { Alert } from "antd";
import type { JobType } from "../../api/queries/games.ts";
import { useImageSettings } from "../../api/queries/images.ts";
import { useTextSettings } from "../../api/queries/texts.ts";
import { asSchema } from "../../components/params-form/schema-ui.ts";

// 仅展示计划调用量。开单、重试和实际计费以服务端为准。
export function artworkUsage(job: JobType, params: Record<string, unknown>) {
  const fields = Object.entries((job.params_schema as RJSFSchema).properties ?? {});
  const role = (key: string) => fields.find(([, schema]) => asSchema(schema)?.["x-parameter-role"] === key)?.[0];
  if (!job.paid || !role("ART_SUBJECTS")) return null;
  const has = (name: string) => {
    const key = role(name);
    return key !== undefined && params[key] != null && params[key] !== "";
  };
  if (job.kind === "BATCH") {
    const n = params.n;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1) return null;
    return { images: n, texts: n };
  }
  const theme = role("SCENE_THEME");
  const evidence = role("SCENE_EVIDENCE");
  if ((theme && params[theme] === "") || (evidence && params[evidence] === "")) return null;
  const background = theme && !has("SCENE_THEME") && !has("SCENE_EVIDENCE") ? 1 : 0;
  const images = (has("REPLAY_EVIDENCE") ? 0 : 1) + background;
  return { images, texts: images === 0 || has("ART_DESIGN") ? 0 : 1 };
}

export function ArtUsage({
  gameId,
  images,
  texts,
  quality,
}: {
  gameId: string;
  images: number;
  texts: number;
  quality: unknown;
}) {
  const image = useImageSettings(gameId);
  const text = useTextSettings(gameId);
  if (!images) return <Alert type="success" showIcon title="复用已有原图，无需生成图像或美术设计" />;
  const current = image.data?.settings;
  const writer = text.data?.settings;
  const count = `每次执行预计生成 ${images} 张图片${texts ? `，完成 ${texts} 份美术设计` : "，使用已有美术设计"}`;
  if (image.error || (texts && text.error))
    return <Alert type="warning" title={count} description="无法读取供应商设置，请先核对费用。" />;
  if (image.isPending || (texts && text.isPending)) return <Alert type="info" title={count} />;
  const labels = [current?.provider === "FAKE" ? "图像模拟" : (current?.default_model ?? "图像供应商未设置")];
  if (texts) labels.push(writer?.provider === "FAKE" ? "文本模拟" : (writer?.default_model ?? "文本供应商未设置"));
  const simulated = current?.provider === "FAKE" && (!texts || writer?.provider === "FAKE");
  // 同一模型低质量的本地抽样，不能外推到其他模型或质量。
  const estimate =
    current?.provider === "OPENAI" && current.default_model === "gpt-image-2.5-flare" && quality === "low"
      ? `低质量历史样本的图像费用约 $${(images * 0.0065).toFixed(4)}，不含文本费。以实际账单为准。`
      : simulated
        ? "当前使用模拟供应商，无外部调用费用。"
        : "实际费用以任务账单为准。";
  return (
    <Alert
      type={simulated ? "info" : "warning"}
      showIcon
      title={count}
      description={`${labels.join(" · ")}　${estimate}`}
    />
  );
}
