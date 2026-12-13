// A Job's candidate audio (ADR-0042 §7, §12; the counterpart of `job-evidence.tsx`): for a Job that generates audio —
// `audio.generate` itself or a type whose call closure reaches it — the live audio evidence of its tree (the root's whole
// tree, else this Job and its descendants; V1), each with a play button (V2, one sound at a time). Evidence the
// retention setting has cleaned up is not listed; one that expires while listening shows the 410's reason.
import { Alert, Empty, Flex, Skeleton, Typography, theme } from "antd";
import { errorTitle } from "../../api/client.ts";
import { type AudioEvidence, useAudioEvidence, useAudioEvidenceReason } from "../../api/queries/audio.ts";
import type { JobType } from "../../api/queries/games.ts";
import { isUnfinished, JOB_POLL_MS, type Job, useJobs } from "../../api/queries/jobs.ts";
import { useListen } from "../../components/content/audio-listen.tsx";
import { AudioToggle } from "../../components/content/audio-toggle.tsx";
import { formatAbsolute, shortCode } from "../../lib/format.ts";
import { audioEvidenceContentUrl } from "../../lib/urls.ts";
import { subtreeOf } from "./job-evidence.tsx";

/** The platform's audio Job type (ADR-0042 §6). */
export const AUDIO_JOB_TYPE = "audio.generate";

/** Whether `type` is the audio type or reaches it through its child types. */
export function generatesAudio(type: string, all: readonly JobType[], seen: ReadonlySet<string> = new Set()): boolean {
  if (type === AUDIO_JOB_TYPE) return true;
  if (seen.has(type)) return false;
  const children = all.find((entry) => entry.type === type)?.child_types ?? [];
  return children.some((child) => generatesAudio(child, all, new Set([...seen, type])));
}

function Clip({ gameId, evidence }: { readonly gameId: string; readonly evidence: AudioEvidence }) {
  const { token } = theme.useToken();
  const { state } = useListen();
  const src = audioEvidenceContentUrl(gameId, evidence.id);
  const failed = state.src === src && state.failed;
  const reason = useAudioEvidenceReason(gameId, evidence.id, failed);
  const label = `证据 ${shortCode(evidence.id)}`;
  return (
    <Flex vertical gap={4} role="listitem" aria-label={label} style={{ width: 160 }}>
      <Flex gap="small" align="center">
        <AudioToggle src={src} label={label} />
        <Typography.Text
          type="secondary"
          style={{ fontSize: token.fontSizeSM }}
          title={formatAbsolute(evidence.created_at)}
        >
          Job {shortCode(evidence.job_id)}
        </Typography.Text>
      </Flex>
      {failed && reason.isError ? <Alert type="warning" showIcon title={errorTitle(reason.error)} /> : null}
      {failed && reason.isSuccess ? (
        <Alert type="error" showIcon title="播放失败：证据还在，但浏览器放不出这段音频" />
      ) : null}
    </Flex>
  );
}

export function JobAudioEvidence({ gameId, job }: { readonly gameId: string; readonly job: Job }) {
  const isRoot = job.parent_job_id === null;
  // The same query as the Job's tree (`JobTree`) and the image evidence, so it is read once.
  const tree = useJobs(
    gameId,
    { root_job_id: job.root_job_id, visibility: ["PUBLIC", "INTERNAL"], sort: ["created_at"], page_size: 200 },
    !isRoot,
  );
  const scope = isRoot ? { root_job_id: job.id } : tree.data ? { job_id: subtreeOf(job, tree.data.items) } : undefined;
  const evidence = useAudioEvidence(
    gameId,
    { ...scope, page_size: 200 },
    scope !== undefined,
    isUnfinished(job) ? JOB_POLL_MS : false,
  );
  const failed = tree.error ?? evidence.error;
  if (failed) return <Alert type="error" showIcon title={errorTitle(failed)} />;
  if (evidence.data === undefined) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (evidence.data.items.length === 0)
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="这棵 Job 树还没有未过期的候选音频" />;
  return (
    <Flex vertical gap="small">
      <Typography.Text type="secondary">
        候选音频证据按保留设置清理；规整失败的 Job 在失败信息里带证据 id。
      </Typography.Text>
      <Flex gap="middle" wrap role="list" aria-label="候选音频">
        {evidence.data.items.map((e) => (
          <Clip key={e.id} gameId={gameId} evidence={e} />
        ))}
      </Flex>
    </Flex>
  );
}
