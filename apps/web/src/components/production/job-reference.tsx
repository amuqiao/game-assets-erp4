import { CopyOutlined } from "@ant-design/icons";
import { App, Button, Typography } from "antd";
import type { JobType, Product } from "../../api/queries/games.ts";
import type { Job } from "../../api/queries/jobs.ts";
import { JOB_STATE } from "../../dicts/index.ts";

export function JobTypeKey({ type }: { readonly type: string }) {
  return (
    <Typography.Text
      type="secondary"
      code
      copyable={{ text: type, tooltips: ["复制类型键", "已复制"] }}
      style={{ fontSize: 12, overflowWrap: "anywhere", whiteSpace: "normal" }}
      onClick={(event) => event.stopPropagation()}
    >
      {type}
    </Typography.Text>
  );
}

export function StepKey({ name }: { readonly name: string }) {
  return (
    <Typography.Text code copyable={{ text: name, tooltips: ["复制检查点键", "已复制"] }}>
      {name}
    </Typography.Text>
  );
}

type Reference = {
  readonly gameId: string;
  readonly products: readonly Product[];
} & (
  | { readonly definition: JobType; readonly example?: string | undefined; readonly record?: never }
  | { readonly definition: JobType | undefined; readonly record: Job; readonly example?: never }
);

// 只复制定位信息。历史任务的目标产品取受理时的记录，禁止把当前登记的产物当成历史事实。
function referenceText(ref: Reference) {
  const { gameId, products, definition, record, example } = ref;
  const ids = record ? record.basis.output_types : ref.definition.product_ids;
  const names = ids?.map((id) => {
    const product = products.find((entry) => entry.id === id);
    return product ? `${product.title}（${id}）` : id;
  });
  const lines = [`游戏：${gameId}`];
  if (names?.length) lines.push(`产品：${names.join("、")}`);
  if (definition) lines.push(`任务名称：${definition.title}`);
  lines.push(`Job Type：${record ? record.type : ref.definition.type}`);
  if (definition) lines.push(`${record ? "当前登记" : ""}执行方式：${definition.execution}`);
  if (example) lines.push(`示例场景：${example}`);
  if (record) {
    lines.push(
      `Job ID：${record.id}`,
      `Root Job ID：${record.root_job_id}`,
      `任务状态：${JOB_STATE[record.state].title}（${record.state}）`,
      `尝试次数：${record.attempt}`,
    );
    if (record.parent_job_id) lines.push(`Parent Job ID：${record.parent_job_id}`);
  }
  return lines.join("\n");
}

export function CopyJobInfo(props: Reference) {
  const { message } = App.useApp();
  async function copy() {
    try {
      await navigator.clipboard.writeText(referenceText(props));
      void message.success({ key: "copy-job-info", content: "任务信息已复制" });
    } catch {
      void message.error({ key: "copy-job-info", content: "复制失败，请检查浏览器的剪贴板权限" });
    }
  }
  return (
    <Button icon={<CopyOutlined aria-hidden="true" />} size="small" type="link" onClick={copy}>
      复制任务信息
    </Button>
  );
}
