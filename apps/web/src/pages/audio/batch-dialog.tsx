import { Link } from "@tanstack/react-router";
import { Alert, Button, Flex, InputNumber, Modal, Select, Table, Typography } from "antd";
import { useMemo, useState } from "react";
import { z } from "zod";
import { errorTitle } from "../../api/client.ts";
import type { AudioHead } from "../../api/queries/audio-workspace.ts";
import { useJobTypes } from "../../api/queries/games.ts";
import { isUnfinished, useJob, useJobs, useSubmitJob } from "../../api/queries/jobs.ts";

const output = z.object({
  entries: z.array(
    z.object({
      key: z.string(),
      round: z.number(),
      job_id: z.string(),
      item_id: z.string().nullable(),
      code: z.string().nullable(),
    }),
  ),
});

export function BatchDialog({
  gameId,
  head,
  onClose,
  onAssociate,
}: {
  readonly gameId: string;
  readonly head: AudioHead;
  readonly onClose: () => void;
  readonly onAssociate: (
    directionId: string,
    entries: { key: string; item_id: string }[],
    basis: { activation: string; style: string; entries: { key: string; brief: string }[] },
  ) => Promise<void>;
}) {
  const types = useJobTypes(gameId);
  const namespace = gameId.replaceAll("-", "_");
  const batchJobType = `${namespace}.audio_batch`;
  const synthJobType = `${namespace}.audio_synthesize`;
  const [directionId, setDirectionId] = useState(head.data.workspace.directions[0]?.id);
  const [rounds, setRounds] = useState(2);
  const [keys, setKeys] = useState<string[]>([]);
  const [presets, setPresets] = useState<Record<string, string>>({});
  const [jobId, setJobId] = useState<string>();
  const [submitKey] = useState(() => crypto.randomUUID());
  const [localError, setLocalError] = useState<unknown>();
  const [associated, setAssociated] = useState(false);
  const submit = useSubmitJob(gameId);
  const job = useJob(gameId, jobId);
  const recent = useJobs(gameId, { page: 1, page_size: 20, type: [batchJobType] });
  const direction = head.data.workspace.directions.find((d) => d.id === directionId);
  const batchType = types.data?.items.find((t) => t.type === batchJobType);
  const synthType = types.data?.items.find((t) => t.type === synthJobType);
  const presetOptions = useMemo(() => {
    const schema = z.object({ properties: z.record(z.string(), z.unknown()) }).safeParse(synthType?.params_schema);
    if (!schema.success) return [];
    const p = z
      .object({ oneOf: z.array(z.object({ const: z.string(), title: z.string().optional() })) })
      .safeParse(schema.data.properties.preset);
    return p.success ? p.data.oneOf.map((v) => ({ value: v.const, label: v.title ?? v.const })) : [];
  }, [synthType]);
  const result = job.data?.result ? output.safeParse(job.data.result) : null;
  const entries = result?.success ? result.data.entries : [];
  const candidates = entries.flatMap((e) => (e.item_id ? [{ key: e.key, item_id: e.item_id }] : []));
  const error = localError ?? submit.error ?? job.error ?? types.error;
  return (
    <Modal open title="按设计方向成组试制" width={780} footer={null} onCancel={onClose}>
      <Flex vertical gap="middle">
        <Alert
          type="info"
          showIcon
          title="本地合成，不调用付费模型"
          description="共同风格和单项设计会随任务保存。实际音色由合成预设决定，每轮有细微变化。"
        />
        {error !== undefined && error !== null && <Alert type="error" showIcon title={errorTitle(error)} />}
        <Flex gap="small" wrap>
          <Select
            aria-label="生产设计方向"
            value={directionId}
            onChange={setDirectionId}
            options={head.data.workspace.directions.map((d) => ({ value: d.id, label: d.name }))}
            style={{ width: 210 }}
          />
          <Typography.Text>整组轮数</Typography.Text>
          <InputNumber
            min={1}
            max={5}
            value={rounds}
            onChange={(v) => {
              if (v !== null) setRounds(v);
            }}
          />
          <Typography.Text type="secondary">{keys.length * rounds} 个候选，最多 50 个</Typography.Text>
        </Flex>
        <Table
          size="small"
          rowKey="key"
          pagination={false}
          dataSource={head.data.design.cues.filter((c) => c.key !== "music.bgm")}
          rowSelection={{ selectedRowKeys: keys, onChange: (next) => setKeys(next.map(String)) }}
          columns={[
            { title: "用途", dataIndex: "name" },
            {
              title: "单项设计",
              render: (_, cue) => direction?.cells.find((c) => c.key === cue.key)?.brief ?? cue.requirements.join("，"),
            },
            {
              title: "合成预设",
              width: 210,
              render: (_, cue) => (
                <Select
                  aria-label={`${cue.name}合成预设`}
                  placeholder="选择预设"
                  {...(presets[cue.key] ? { value: presets[cue.key] } : {})}
                  options={presetOptions}
                  onChange={(v: string) => setPresets((p) => ({ ...p, [cue.key]: v }))}
                  style={{ width: "100%" }}
                />
              ),
            },
          ]}
        />
        <Button
          type="primary"
          loading={submit.isPending}
          disabled={
            !batchType ||
            !direction ||
            !keys.length ||
            keys.length * rounds > 50 ||
            keys.some((k) => !presets[k]) ||
            jobId !== undefined
          }
          onClick={() => {
            if (!direction) return;
            setLocalError(undefined);
            void submit
              .mutateAsync({
                key: submitKey,
                submission: {
                  type: batchJobType,
                  params: {
                    activation: head.data.activation,
                    direction_id: direction.id,
                    style: direction.style,
                    rounds,
                    entries: keys.map((key) => ({
                      key,
                      brief:
                        direction.cells.find((c) => c.key === key)?.brief ??
                        head.data.design.cues.find((c) => c.key === key)?.requirements.join("，") ??
                        direction.style,
                      preset: presets[key] ?? "",
                    })),
                  },
                },
              })
              .then((j) => setJobId(j.id))
              .catch(setLocalError);
          }}
        >
          制作 {keys.length * rounds} 个候选
        </Button>
        <Select
          aria-label="恢复最近的成组任务"
          allowClear
          placeholder="恢复最近的成组任务"
          value={jobId}
          onChange={(id) => {
            setJobId(id);
            setAssociated(false);
          }}
          options={
            recent.data?.items.map((j) => ({ value: j.id, label: `${j.type} · ${j.id.slice(-8)} · ${j.state}` })) ?? []
          }
        />
        {job.data && (
          <>
            <Typography.Text>
              {isUnfinished(job.data) ? "正在制作，可关闭页面稍后从生产记录恢复。" : `任务状态 ${job.data.state}`}
            </Typography.Text>
            <Link to="/games/$gameId/jobs/$jobId" params={{ gameId, jobId: job.data.id }}>
              查看实际参数、子任务和失败原因
            </Link>
            {entries.length > 0 && (
              <Table
                size="small"
                rowKey={(e) => `${e.key}:${e.round}`}
                pagination={false}
                dataSource={entries}
                columns={[
                  { title: "用途", dataIndex: "key" },
                  { title: "轮次", dataIndex: "round" },
                  { title: "结果", render: (_, e) => (e.item_id ? "已产出" : (e.code ?? "未产出")) },
                ]}
              />
            )}
            <Button
              disabled={!candidates.length || associated}
              onClick={() => {
                const params = z
                  .object({
                    direction_id: z.string(),
                    activation: z.string(),
                    style: z.string(),
                    entries: z.array(z.object({ key: z.string(), brief: z.string() })),
                  })
                  .safeParse(job.data?.params);
                if (!params.success) {
                  setLocalError(new Error("该任务缺少设计方向，请从生产记录核对"));
                  return;
                }
                void onAssociate(params.data.direction_id, candidates, params.data)
                  .then(() => setAssociated(true))
                  .catch(setLocalError);
              }}
            >
              {associated ? "已加入矩阵" : `将 ${candidates.length} 个成功结果加入原设计方向`}
            </Button>
          </>
        )}
      </Flex>
    </Modal>
  );
}
