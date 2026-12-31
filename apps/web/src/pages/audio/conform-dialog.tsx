import { CompressOutlined, ExpandOutlined } from "@ant-design/icons";
import { Link } from "@tanstack/react-router";
import { Alert, Button, Checkbox, Flex, InputNumber, Modal, Segmented, Skeleton, Typography } from "antd";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { errorTitle } from "../../api/client.ts";
import type { AudioCue } from "../../api/queries/audio-workspace.ts";
import { useJobTypes } from "../../api/queries/games.ts";
import { type ItemRow, useItemsByIds } from "../../api/queries/items.ts";
import { isUnfinished, useJob, useSubmitJob } from "../../api/queries/jobs.ts";
import { useListen } from "../../components/content/audio-listen.tsx";
import { itemContentUrl } from "../../lib/urls.ts";
import "./editor.css";

const WaveformEditor = lazy(() => import("./waveform-editor.tsx").then((m) => ({ default: m.WaveformEditor })));
const recipe = z.object({
  derived_from: z.tuple([z.string()]),
  selection: z
    .object({
      start_ms: z.number(),
      end_ms: z.number(),
      fade_in_ms: z.number(),
      fade_out_ms: z.number(),
      loopable: z.boolean(),
    })
    .optional(),
  trim: z.object({ start_ms: z.number(), length_ms: z.number(), fade_ms: z.number() }).optional(),
  loop: z.object({ crossfade_ms: z.number() }).optional(),
});
type Recipe = z.infer<typeof recipe>;
type Props = {
  gameId: string;
  cue: AudioCue;
  source: ItemRow;
  missingUsage: boolean;
  spec?: Record<string, unknown>;
  onClose: () => void;
  onProduced: (id: string) => void;
};

export function ConformDialog(props: Props) {
  const { gameId, source, onClose } = props;
  const previous = useJob(
    gameId,
    source.attributes.loopable !== undefined ? (source.producer_job_id ?? undefined) : undefined,
  );
  const type = `${gameId.replaceAll("-", "_")}.audio_conform`;
  const derived = previous.data?.type === type;
  const prior = derived ? recipe.safeParse(previous.data?.params).data : undefined;
  const originId = prior?.derived_from[0];
  const originals = useItemsByIds(gameId, originId ? [originId] : []);
  const raw = originId ? originals.data?.get(originId) : source;
  const loading = previous.isLoading || originals.isLoading;
  if (loading || previous.error || originals.error || !raw || (derived && !prior))
    return (
      <Modal open title="读取音源" onCancel={onClose} footer={null}>
        {loading ? (
          <Skeleton active />
        ) : (
          <Alert
            type="error"
            title={
              previous.error || originals.error
                ? errorTitle(previous.error ?? originals.error)
                : "来源或编辑参数不可用，请检查生产记录"
            }
          />
        )}
      </Modal>
    );
  return <Editor {...props} raw={raw} prior={prior} jobType={type} />;
}

function Editor({
  gameId,
  cue,
  raw,
  source,
  missingUsage,
  spec,
  onClose,
  onProduced,
  prior,
  jobType,
}: Props & { raw: ItemRow; prior: Recipe | undefined; jobType: string }) {
  const [full, setFull] = useState(false);
  const types = useJobTypes(gameId);
  const available = types.data?.items.some((t) => t.type === jobType);
  const max = typeof spec?.max_duration_ms === "number" ? spec.max_duration_ms : undefined;
  const recommended = cue.recommended_max_duration_ms;
  const [duration, setDuration] = useState(Number(raw.attributes.duration_ms ?? 0));
  const [mode, setMode] = useState(prior?.trim || prior?.loop ? "智能截取" : "精确截取");
  const exact = mode === "精确截取";
  const initial = prior?.selection?.start_ms ?? prior?.trim?.start_ms ?? 0;
  const [range, setRange] = useState({
    start: initial,
    end: prior?.selection?.end_ms ?? (prior?.trim ? initial + prior.trim.length_ms : duration),
  });
  const { start, end } = range;
  const length = end - start;
  const [attack, setAttack] = useState(prior?.selection?.fade_in_ms ?? 0);
  const [fade, setFade] = useState(prior?.selection?.fade_out_ms ?? prior?.trim?.fade_ms ?? 0);
  const [loop, setLoop] = useState(prior ? !!(prior.selection?.loopable || prior.loop) : spec?.loop === true);
  const [crossfade, setCrossfade] = useState(prior?.loop?.crossfade_ms ?? 100);
  const { state, release, seek } = useListen();
  const stopRef = useRef<(() => void) | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [jobId, setJobId] = useState<string>();
  const submit = useSubmitJob(gameId);
  const job = useJob(gameId, jobId);
  const [error, setError] = useState<unknown>();
  const result = z.object({ items: z.array(z.object({ item_id: z.string() })).min(1) }).safeParse(job.data?.result);
  const itemId = result.success ? result.data.items[0]?.item_id : undefined;
  const preview = itemId ? itemContentUrl(gameId, itemId) : undefined;
  const stopOther = () => {
    if (preview) release(preview);
  };
  useEffect(
    () => () => {
      if (preview) release(preview);
    },
    [preview, release],
  );
  const locked = jobId !== undefined || submit.isPending;
  const invalid = start < 0 || end > duration || length <= 0;
  const reason = missingUsage
    ? "原件未指定使用用途，请明确用途后重新导入"
    : invalid
      ? "请将 A、B 设在原声内，且 B 晚于 A"
      : exact && max && length > max
        ? "选区超过用途上限，请缩短选区"
        : attack + fade > length && exact
          ? "淡入与淡出不能重叠"
          : !exact && (length < 50 || fade > length || fade > 5000)
            ? "智能截取至少 50 ms，淡出不能超过选区或 5000 ms"
            : !exact && loop && 2 * crossfade > length
              ? "交叉淡化不能超过选区长度的一半"
              : undefined;
  const usage = source.attributes.production_usage;
  const failed = job.data?.state === "FAILED" || job.data?.state === "CANCELED";
  const submitCut = () => {
    stopRef.current?.();
    setError(undefined);
    const name = `${Array.from(raw.title).slice(0, 26).join("")} · ${start}–${end}ms`;
    const edit = exact
      ? { selection: { start_ms: start, end_ms: end, fade_in_ms: attack, fade_out_ms: fade, loopable: loop } }
      : {
          trim: { start_ms: start, length_ms: length, fade_ms: fade },
          ...(loop ? { loop: { crossfade_ms: crossfade } } : {}),
        };
    void submit
      .mutateAsync({
        key,
        submission: {
          type: jobType,
          params: {
            target_slot: cue.key,
            derived_from: [raw.id],
            name,
            ...(typeof usage === "string" ? { production_usage: usage } : {}),
            ...(typeof spec?.type === "string" ? { type: spec.type } : {}),
            ...edit,
          },
        },
      })
      .then((j) => setJobId(j.id))
      .catch(setError);
  };
  function number(label: string, value: number, change: (n: number) => void, min = 0, limit = duration) {
    return (
      <Flex align="center" gap="small">
        <span>{label}</span>
        <InputNumber
          aria-label={`${label}毫秒`}
          min={min}
          max={limit}
          precision={0}
          disabled={locked}
          value={value}
          onChange={(n) => {
            stopRef.current?.();
            if (n !== null) change(n);
          }}
          suffix="ms"
          style={{ width: 127 }}
        />
      </Flex>
    );
  }
  return (
    <Modal
      open
      className={full ? "audioCut audioCutFull" : "audioCut"}
      title={
        <Flex gap="small" align="center">
          <span>编辑音频 · {cue.name}</span>
          <Button
            type="text"
            size="small"
            aria-label={full ? "退出全屏" : "全屏编辑"}
            icon={full ? <CompressOutlined /> : <ExpandOutlined />}
            onClick={() => setFull(!full)}
          />
        </Flex>
      }
      width={full ? "100vw" : 1080}
      style={{ top: full ? 0 : "5vh" }}
      onCancel={onClose}
      footer={null}
    >
      <Flex vertical gap="middle">
        <Flex justify="space-between" align="center" wrap gap="small">
          <div>
            <Typography.Text strong>原件 · {raw.title}</Typography.Text>　{(duration / 1000).toFixed(3)} s ·{" "}
            {String(raw.attributes.sample_rate ?? "—")} Hz
          </div>
          <Segmented
            options={["精确截取", "智能截取"]}
            value={mode}
            disabled={locked}
            onChange={(m) => {
              stopRef.current?.();
              setMode(m);
            }}
          />
        </Flex>
        <Typography.Text type="secondary">规整会从当前选区生成新的交付候选，原件可继续完整试听。</Typography.Text>
        {prior && <Typography.Text type="secondary">已从「{source.title}」恢复原声及上次的编辑参数。</Typography.Text>}
        <Suspense fallback={<Skeleton active />}>
          <WaveformEditor
            src={itemContentUrl(gameId, raw.id)}
            range={range}
            setRange={setRange}
            locked={locked}
            attack={attack}
            release={fade}
            exact={exact}
            invalid={invalid || (exact && attack + fade > length)}
            stopOther={stopOther}
            stopRef={stopRef}
            onDuration={(ms) => {
              setDuration(ms);
              setRange((r) => (r.end >= duration && !prior ? { ...r, end: ms } : r));
            }}
          />
        </Suspense>
        <Typography.Text type="secondary">
          滚轮缩放 · 拖空白划定选区 · 拖边缘调整 A / B · 拖选区整体移动 · 空格播放或暂停
        </Typography.Text>
        <Flex vertical gap="middle" className="audioCutFields">
          <Flex wrap gap="middle" align="center">
            {number("起点 A", start, (v) => setRange({ start: v, end }))}
            {number("终点 B", end, (v) => setRange({ start, end: v }))}
            <Typography.Text strong>选区 {length} ms</Typography.Text>
            {max && <Typography.Text type={length > max ? "warning" : "secondary"}>用途上限 {max} ms</Typography.Text>}
            {recommended !== undefined && (
              <Typography.Text type={length > recommended ? "warning" : "secondary"}>
                建议不超过 {recommended} ms{length > recommended && "，建议复听连续触发效果"}
              </Typography.Text>
            )}
          </Flex>
          <Flex wrap gap="middle" align="center">
            {exact && number("淡入", attack, setAttack)}
            {number("淡出", fade, setFade)}
            <Checkbox disabled={locked} checked={loop} onChange={(e) => setLoop(e.target.checked)}>
              {exact ? "标记为循环候选" : "制作交叉淡化循环"}
            </Checkbox>
            {!exact && loop && number("交叉淡化", crossfade, setCrossfade, 1, 30000)}
          </Flex>
          <Typography.Text type="secondary">
            {exact
              ? "严格保留 A 到 B 的长度与静音。区间循环只影响试听，循环候选另验接缝。"
              : "从 A 开始，在选区末段自动找低能量截点。试听为原声范围，实际时长以规整结果为准。"}
          </Typography.Text>
        </Flex>
        {reason && <Alert type="warning" title={reason} />}
        {(error || job.error || types.error) && (
          <Alert type="error" title={errorTitle(error ?? job.error ?? types.error)} />
        )}
        {failed && (
          <Alert type="error" title={job.data?.failure?.title ?? "规整未完成"} description={job.data?.failure?.hint} />
        )}
        {state.failed && state.src === preview && <Alert type="error" title="成品读取失败" />}
        <Flex gap="small" justify="end" align="center" wrap>
          {jobId && (
            <Link to="/games/$gameId/jobs/$jobId" params={{ gameId, jobId }}>
              查看生产记录
            </Link>
          )}
          {locked && job.data && !isUnfinished(job.data) && (
            <Button
              onClick={() => {
                stopOther();
                setJobId(undefined);
                setKey(crypto.randomUUID());
              }}
            >
              继续调整
            </Button>
          )}
          {preview && (
            <Button
              onClick={() => {
                stopRef.current?.();
                if (state.src === preview && state.playing) release(preview);
                else seek(preview, 0);
              }}
            >
              {state.src === preview && state.playing ? "停止成品" : "试听规整结果"}
            </Button>
          )}
          <Button onClick={onClose}>关闭</Button>
          {itemId ? (
            <Button type="primary" onClick={() => onProduced(itemId)}>
              将规整结果加入本格候选
            </Button>
          ) : (
            <Button
              type="primary"
              disabled={locked || !!reason || !available}
              loading={submit.isPending || (!!job.data && isUnfinished(job.data))}
              onClick={submitCut}
            >
              规整为本用途候选
            </Button>
          )}
        </Flex>
      </Flex>
    </Modal>
  );
}
