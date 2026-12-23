import { Link } from "@tanstack/react-router";
import { Alert, Button, Checkbox, Flex, InputNumber, Modal, Typography } from "antd";
import { useState } from "react";
import { z } from "zod";
import { errorTitle } from "../../api/client.ts";
import type { AudioCue } from "../../api/queries/audio-workspace.ts";
import { useJobTypes } from "../../api/queries/games.ts";
import type { ItemRow } from "../../api/queries/items.ts";
import { isUnfinished, useJob, useSubmitJob } from "../../api/queries/jobs.ts";

export function ConformDialog({
  gameId,
  cue,
  source,
  spec,
  onClose,
  onProduced,
}: {
  readonly gameId: string;
  readonly cue: AudioCue;
  readonly source: ItemRow;
  readonly spec?: Record<string, unknown>;
  readonly onClose: () => void;
  readonly onProduced: (id: string) => void;
}) {
  const types = useJobTypes(gameId);
  const jobType = `${gameId.replaceAll("-", "_")}.audio_conform`;
  const available = types.data?.items.some((type) => type.type === jobType);
  const [trim, setTrim] = useState(false);
  const [start, setStart] = useState(0);
  const [length, setLength] = useState(typeof spec?.max_duration_ms === "number" ? spec.max_duration_ms : 200);
  const [loop, setLoop] = useState(spec?.loop === true);
  const [crossfade, setCrossfade] = useState(100);
  const [key] = useState(() => crypto.randomUUID());
  const [jobId, setJobId] = useState<string>();
  const submit = useSubmitJob(gameId);
  const job = useJob(gameId, jobId);
  const [error, setError] = useState<unknown>();
  const result = z.object({ items: z.array(z.object({ item_id: z.string() })).min(1) }).safeParse(job.data?.result);
  const itemId = result.success ? result.data.items[0]?.item_id : undefined;
  return (
    <Modal open title={`规整「${source.title}」用于${cue.name}`} width={620} onCancel={onClose} footer={null}>
      <Flex vertical gap="middle">
        <Typography.Text type="secondary">
          保存新的规范 WAV 并保留原件来源。可先裁掉多余段落，再按目标用途统一声道和响度。
        </Typography.Text>
        <Typography.Text>
          用途 {cue.key}
          {typeof spec?.max_duration_ms === "number" ? ` · 最长 ${spec.max_duration_ms} ms` : ""}
        </Typography.Text>
        <Checkbox checked={trim} onChange={(e) => setTrim(e.target.checked)} disabled={jobId !== undefined}>
          截取片段
        </Checkbox>
        {trim && (
          <Flex gap="small" align="center" wrap>
            <Typography.Text>起点</Typography.Text>
            <InputNumber
              aria-label="截取起点毫秒"
              min={0}
              value={start}
              onChange={(v) => {
                if (v !== null) setStart(v);
              }}
              suffix="ms"
            />
            <Typography.Text>目标长度</Typography.Text>
            <InputNumber
              aria-label="截取长度毫秒"
              min={50}
              value={length}
              onChange={(v) => {
                if (v !== null) setLength(v);
              }}
              suffix="ms"
            />
          </Flex>
        )}
        <Checkbox checked={loop} onChange={(e) => setLoop(e.target.checked)} disabled={jobId !== undefined}>
          制作整段循环（用于配乐等循环用途）
        </Checkbox>
        {loop && (
          <InputNumber
            aria-label="循环交叉淡化毫秒"
            min={1}
            max={30000}
            value={crossfade}
            onChange={(v) => {
              if (v !== null) setCrossfade(v);
            }}
            suffix="ms 交叉淡化"
          />
        )}
        <Button
          type="primary"
          loading={submit.isPending || (job.data !== undefined && isUnfinished(job.data))}
          disabled={jobId !== undefined || !available}
          onClick={() => {
            void submit
              .mutateAsync({
                key,
                submission: {
                  type: jobType,
                  params: {
                    target_slot: cue.key,
                    derived_from: [source.id],
                    name: `${source.title} · 规整`,
                    ...(trim ? { trim: { start_ms: start, length_ms: length } } : {}),
                    ...(loop ? { loop: { crossfade_ms: crossfade } } : {}),
                  },
                },
              })
              .then((j) => setJobId(j.id))
              .catch(setError);
          }}
        >
          规整为本用途候选
        </Button>
        {(error ?? job.error) !== undefined && (error ?? job.error) !== null && (
          <Alert type="error" showIcon title={errorTitle(error ?? job.error)} />
        )}
        {job.data && (
          <>
            <Typography.Text>
              {isUnfinished(job.data) ? "正在处理，可从生产记录恢复查看" : `处理结果 ${job.data.state}`}
            </Typography.Text>
            <Link to="/games/$gameId/jobs/$jobId" params={{ gameId, jobId: job.data.id }}>
              查看规整参数与结果
            </Link>
          </>
        )}
        {itemId && <Button onClick={() => onProduced(itemId)}>将规整结果加入本格候选</Button>}
        {job.data?.state === "FAILED" && (
          <Alert type="error" showIcon title={job.data.failure?.title ?? "规整失败，请查看生产记录中的具体原因"} />
        )}
      </Flex>
    </Modal>
  );
}
