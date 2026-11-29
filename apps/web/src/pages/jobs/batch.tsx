// The production records' batch actions (ADR-0036 §2 生产记录, ADR-0034 §3): 重试 (J8) and 取消 (J9) in one request each,
// 标记已处理 as J7 per Job at most 5 at a time (ADR-0009 §4). Each is enabled while a selected Job's `actions` allows it
// (retry, cancel, set_handled); every batch ends with the per-Job results, and only the refused Jobs stay selected.
import { CheckOutlined, RedoOutlined, StopOutlined } from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import { App, Button, Popconfirm, Tooltip } from "antd";
import { type ReactNode, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import type { JobType } from "../../api/queries/games.ts";
import { type Job, type JobBatchResult, useBatchJobs, useBatchSetHandled } from "../../api/queries/jobs.ts";
import { BatchOutcome, batchBlocked, isFailure } from "../../components/list/batch-bar.tsx";
import type { Selection } from "../../components/list/use-selection.ts";
import { shortCode } from "../../lib/format.ts";
import { jobTypeTitle } from "./parts.tsx";

type ActionState = components["schemas"]["ActionState"];

/** Most Jobs one batch takes (ADR-0009 §4). */
export const MAX_BATCH = 200;

const OUTCOME_TITLE = { retry: "重试结果", cancel: "取消结果", handled: "标记已处理结果" } as const;

function Gate({ blocked, children }: { readonly blocked: string | null; readonly children: ReactNode }) {
  if (blocked === null) return <>{children}</>;
  return (
    <Tooltip title={blocked}>
      <span>{children}</span>
    </Tooltip>
  );
}

export function JobBatchActions({
  gameId,
  selection,
  jobTypes,
}: {
  readonly gameId: string;
  readonly selection: Selection<Job>;
  readonly jobTypes: readonly JobType[];
}) {
  const { message } = App.useApp();
  const retry = useBatchJobs(gameId, "retry");
  const cancel = useBatchJobs(gameId, "cancel");
  const handled = useBatchSetHandled(gameId);
  const [outcome, setOutcome] = useState<{
    readonly action: keyof typeof OUTCOME_TITLE;
    readonly results: JobBatchResult[];
    readonly names: ReadonlyMap<string, string>;
  } | null>(null);
  const run = (action: keyof typeof OUTCOME_TITLE, mutation: typeof retry) => () => {
    const names = new Map(
      selection.rows.map((job) => [job.id, `${jobTypeTitle(jobTypes, job.type)} ${shortCode(job.id)}`]),
    );
    mutation.mutate(selection.keys, {
      onSuccess: (results) => {
        setOutcome({ action, results, names });
        selection.onChange(results.filter(isFailure).map((entry) => entry.id));
      },
      onError: (error) => void message.error(errorTitle(error)),
    });
  };
  const blocked = (pick: (job: Job) => ActionState) => batchBlocked(selection.rows.map(pick), MAX_BATCH);
  const retryBlocked = blocked((job) => job.actions.retry);
  const cancelBlocked = blocked((job) => job.actions.cancel);
  const handledBlocked = blocked((job) => job.actions.set_handled);
  return (
    <>
      <Gate blocked={retryBlocked}>
        <Button
          icon={<RedoOutlined />}
          disabled={retryBlocked !== null}
          loading={retry.isPending}
          onClick={run("retry", retry)}
        >
          重试
        </Button>
      </Gate>
      <Gate blocked={handledBlocked}>
        <Button
          icon={<CheckOutlined />}
          disabled={handledBlocked !== null}
          loading={handled.isPending}
          onClick={run("handled", handled)}
        >
          标记已处理
        </Button>
      </Gate>
      <Gate blocked={cancelBlocked}>
        <Popconfirm
          title={`取消所选 ${selection.keys.length} 个 Job？`}
          description="它们下面未结束的子 Job 一起取消。"
          okText="取消 Job"
          cancelText="不取消"
          disabled={cancelBlocked !== null}
          onConfirm={run("cancel", cancel)}
        >
          <Button danger icon={<StopOutlined />} disabled={cancelBlocked !== null} loading={cancel.isPending}>
            取消
          </Button>
        </Popconfirm>
      </Gate>
      <BatchOutcome
        title={outcome === null ? "" : OUTCOME_TITLE[outcome.action]}
        results={outcome?.results ?? null}
        nameOf={(id) => outcome?.names.get(id) ?? shortCode(id)}
        onClose={() => setOutcome(null)}
      />
    </>
  );
}
