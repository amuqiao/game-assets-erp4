import type { components } from "@erp4/api-types";
import { useNavigate } from "@tanstack/react-router";
import { Button, Tooltip, Typography } from "antd";
import { errorTitle } from "../../api/client.ts";
import { useItem } from "../../api/queries/items.ts";
import { useJob } from "../../api/queries/jobs.ts";

type Props = {
  gameId: string;
  item: components["schemas"]["Item"];
  generateType: string;
  focusType: string;
  sourceRole: string;
  disabled: boolean;
};

// 只沿取景任务的原图回溯。生成任务本身也可能含参考图，不能再沿参考图继续找。
export function ImageRegenerate(props: Props) {
  if (!props.item.producer_job_id) return null;
  return <OriginJob {...props} jobId={props.item.producer_job_id} seen={[props.item.id]} />;
}

function OriginJob({ jobId, seen, ...props }: Props & { jobId: string; seen: string[] }) {
  const { gameId, item, generateType, focusType, sourceRole, disabled } = props;
  const navigate = useNavigate();
  const job = useJob(gameId, jobId);
  if (job.isError) return <Typography.Text type="danger">{errorTitle(job.error)}</Typography.Text>;
  if (!job.data) return null;
  if (job.data.type === focusType) {
    const sources = item.sources.filter((s) => s.role === sourceRole);
    const source = sources[0];
    if (
      sources.length !== 1 ||
      !source ||
      source.missing ||
      !source.item ||
      source.item.purged ||
      seen.includes(source.item.id)
    )
      return <Typography.Text type="warning">无法追溯生成任务</Typography.Text>;
    return <OriginItem {...props} id={source.item.id} seen={seen} />;
  }
  if (job.data.type !== generateType) return null;
  const rerun = job.data.actions.rerun;
  return (
    <Tooltip title={rerun.allowed ? "带入原任务的主题、画风和参考图，确认提交后才会生图" : rerun.reason}>
      <Button
        disabled={disabled || !rerun.allowed}
        onClick={() =>
          void navigate({
            to: "/games/$gameId/production/new",
            params: { gameId },
            search: { type: generateType, from_job: jobId },
          })
        }
      >
        重新生成
      </Button>
    </Tooltip>
  );
}

function OriginItem({ id, seen, ...props }: Props & { id: string; seen: string[] }) {
  const original = useItem(props.gameId, id);
  if (original.isError) return <Typography.Text type="danger">{errorTitle(original.error)}</Typography.Text>;
  if (!original.data?.producer_job_id) return null;
  return <OriginJob {...props} item={original.data} jobId={original.data.producer_job_id} seen={[...seen, id]} />;
}
