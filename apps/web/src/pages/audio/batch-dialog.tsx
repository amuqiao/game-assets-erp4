import { Link } from "@tanstack/react-router";
import { Alert, Button, Flex, InputNumber, Modal, Select, Table, Typography } from "antd";
import { useMemo, useState } from "react";
import { z } from "zod";
import { errorTitle } from "../../api/client.ts";
import type { AudioHead } from "../../api/queries/audio-workspace.ts";
import { useJobTypes } from "../../api/queries/games.ts";
import { isUnfinished, useJob, useJobs, useSubmitJob } from "../../api/queries/jobs.ts";
import { JOB_STATE } from "../../dicts/index.ts";
import { matchesBatchDesign } from "./model.ts";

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

const basisSchema = z.object({
  direction_id: z.string(),
  activation: z.string(),
  style: z.string(),
  entries: z.array(z.object({ key: z.string(), brief: z.string() })),
});

export function BatchDialog({
  effectKeys,
  gameId,
  head,
  onClose,
  onAssociate,
}: {
  readonly gameId: string;
  readonly effectKeys: readonly string[];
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
  const batchKinds = [
    { type: batchJobType, title: "本地合成" },
    { type: `${namespace}.audio_generate_batch`, title: "AI 生成 · 付费" },
    { type: `${namespace}.audio_conform_batch`, title: "已有音频规整" },
  ];
  const [directionId, setDirectionId] = useState(head.data.workspace.directions[0]?.id);
  const [tone, setTone] = useState("natural");
  const [rounds, setRounds] = useState(2);
  const [keys, setKeys] = useState<string[]>([]);
  const [presets, setPresets] = useState<Record<string, string>>({});
  const [jobId, setJobId] = useState<string>();
  const [submitKey] = useState(() => crypto.randomUUID());
  const [localError, setLocalError] = useState<unknown>();
  const [associatedIds, setAssociatedIds] = useState<string[]>([]);
  const [associatingId, setAssociatingId] = useState<string>();
  const [associationError, setAssociationError] = useState<{ id: string; error: unknown }>();
  const submit = useSubmitJob(gameId);
  const job = useJob(gameId, jobId);
  const recent = useJobs(gameId, { page: 1, page_size: 20, type: batchKinds.map((kind) => kind.type) });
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
  const selectedJob =
    job.data?.id === jobId && batchKinds.some((kind) => kind.type === job.data?.type) ? job.data : undefined;
  const result = selectedJob?.result ? output.safeParse(selectedJob.result) : null;
  const basis = basisSchema.safeParse(selectedJob?.params);
  const originalDirection = basis.success
    ? head.data.workspace.directions.find((d) => d.id === basis.data.direction_id)
    : undefined;
  const matchesDesign =
    basis.success &&
    originalDirection !== undefined &&
    matchesBatchDesign(originalDirection, head.data.activation, head.data.design.cues, basis.data);
  const associated = selectedJob !== undefined && associatedIds.includes(selectedJob.id);
  const entries = result?.success ? result.data.entries : [];
  const candidates = entries.flatMap((e) => (e.item_id ? [{ key: e.key, item_id: e.item_id }] : []));
  const error =
    localError ??
    (associationError && associationError.id === jobId ? associationError.error : undefined) ??
    submit.error ??
    job.error ??
    types.error ??
    recent.error;
  return (
    <Modal open title="按设计方向成组试制" width={780} footer={null} onCancel={onClose}>
      <Flex vertical gap="middle">
        <Alert
          type="info"
          showIcon
          title="本地合成，不调用付费模型"
          description="共同风格和单项设计会随任务保存。预设与音色共同控制本地声音，每轮有细微变化。AI 生成保留完整原声。可从新建生产发起生成或批量规整，在这里恢复结果，试听后再选段。"
        />
        <Flex gap="middle" wrap>
          {batchKinds
            .slice(1)
            .filter((kind) => types.data?.items.some((type) => type.type === kind.type))
            .map((kind) => (
              <Link
                key={kind.type}
                to="/games/$gameId/production/new"
                params={{ gameId }}
                search={{ product: "audio", type: kind.type }}
              >
                {kind.title}
              </Link>
            ))}
        </Flex>
        {error !== undefined && error !== null && <Alert type="error" showIcon title={errorTitle(error)} />}
        <Flex gap="small" wrap>
          <Select
            aria-label="生产设计方向"
            value={directionId}
            onChange={setDirectionId}
            options={head.data.workspace.directions.map((d) => ({ value: d.id, label: d.name }))}
            style={{ width: 210 }}
          />
          <Select
            aria-label="本地合成音色"
            value={tone}
            onChange={setTone}
            options={[
              { value: "natural", label: "自然" },
              { value: "soft", label: "柔和" },
              { value: "bright", label: "明亮" },
            ]}
            style={{ width: 110 }}
          />
          <Typography.Text>整组轮数</Typography.Text>
          <InputNumber
            aria-label="整组轮数"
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
          dataSource={head.data.design.cues.filter((c) => effectKeys.includes(c.key))}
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
                    tone,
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
          loading={recent.isFetching}
          aria-label="恢复最近的成组任务"
          allowClear
          placeholder="恢复最近的成组任务"
          value={jobId}
          onChange={(id) => {
            setJobId(id);
            setLocalError(undefined);
            setAssociationError(undefined);
          }}
          options={
            recent.data?.items.map((j) => ({
              value: j.id,
              label: `${batchKinds.find((kind) => kind.type === j.type)?.title ?? j.type} · ${j.id.slice(-8)} · ${JOB_STATE[j.state].title}`,
            })) ?? []
          }
        />
        {selectedJob && (
          <>
            <Typography.Text>
              {isUnfinished(selectedJob)
                ? "正在制作，可关闭页面稍后从生产记录恢复。"
                : `任务状态 ${JOB_STATE[selectedJob.state].title}`}
            </Typography.Text>
            <Link to="/games/$gameId/jobs/$jobId" params={{ gameId, jobId: selectedJob.id }}>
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
            <Typography.Text type="secondary">
              生产方式 {batchKinds.find((kind) => kind.type === selectedJob.type)?.title}，原设计方向{" "}
              {originalDirection?.name ?? (basis.success ? basis.data.direction_id : "未记录")}
            </Typography.Text>
            {candidates.length > 0 && !matchesDesign && (
              <Alert
                type="warning"
                title="原设计方向、合同或设计说明已变化"
                description="请核对原生产记录，按当前设计重新制作或在对应声音中手动关联。"
              />
            )}
            {result && !result.success && <Alert type="error" title="任务结果格式不符，请查看生产记录" />}
            <Button
              disabled={!candidates.length || !matchesDesign || associated || associatingId !== undefined}
              loading={associatingId === selectedJob.id}
              onClick={() => {
                if (!basis.success || !matchesDesign || associatingId !== undefined) return;
                const id = selectedJob.id;
                setAssociationError(undefined);
                setAssociatingId(id);
                void onAssociate(basis.data.direction_id, candidates, basis.data)
                  .then(() => setAssociatedIds((ids) => [...new Set([...ids, id])]))
                  .catch((error: unknown) => setAssociationError({ id, error }))
                  .finally(() => setAssociatingId(undefined));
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
