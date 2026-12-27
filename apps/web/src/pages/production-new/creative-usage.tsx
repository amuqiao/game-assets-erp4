import type { RJSFSchema } from "@rjsf/utils";
import { Alert } from "antd";
import type { JobType } from "../../api/queries/games.ts";
import { useTextSettings } from "../../api/queries/texts.ts";
import { asSchema } from "../../components/params-form/schema-ui.ts";

/** 创意卡策划预计调用文字模型的次数，其他任务为 null。仅展示计划量，开单、重试和实际计费以服务端为准。 */
export function creativeTexts(job: JobType, params: Record<string, unknown>): number | null {
  const fields = Object.values((job.params_schema as RJSFSchema).properties ?? {});
  if (!job.paid || !fields.some((schema) => asSchema(schema)?.["x-parameter-role"] === "CREATIVE_BRIEF")) return null;
  const n = job.kind === "BATCH" ? params.n : 1;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : null;
}

export function CreativeUsage({ gameId, texts }: { gameId: string; texts: number }) {
  const text = useTextSettings(gameId);
  const count = `每次执行预计调用文字模型 ${texts} 次，生成创意卡`;
  if (text.error) return <Alert type="warning" title={count} description="无法读取供应商设置，请先核对费用。" />;
  if (text.isPending) return <Alert type="info" title={count} />;
  const writer = text.data?.settings;
  const simulated = writer?.provider === "FAKE";
  return (
    <Alert
      type={simulated ? "info" : "warning"}
      showIcon
      title={count}
      description={
        simulated
          ? "文本模拟　当前使用模拟供应商，无外部调用费用。"
          : `${writer?.default_model ?? "文本供应商未设置"}　实际费用以任务账单为准。`
      }
    />
  );
}
