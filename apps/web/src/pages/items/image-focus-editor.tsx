import type { components } from "@erp4/api-types";
import { Alert, Button, Checkbox, Flex, InputNumber, Modal, Spin, Typography } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { useJobTypes } from "../../api/queries/games.ts";
import { useSubmitJob } from "../../api/queries/jobs.ts";
import { itemContentUrl } from "../../lib/urls.ts";
import { type FocusBox, type FocusDeclaration, focusJob, initialFocus, validFocus } from "./image-focus.ts";
import { FocusCanvas } from "./image-focus-canvas.tsx";
import { FocusPreviews } from "./image-focus-previews.tsx";
import { ImageRegenerate } from "./image-regenerate.tsx";

type Item = components["schemas"]["Item"];
export function ImageFocusAction({ gameId, item }: { gameId: string; item: Item }) {
  const jobs = useJobTypes(gameId),
    [open, setOpen] = useState(false);
  if (jobs.isPending) return null;
  if (jobs.isError) return <Typography.Text type="danger">取景功能读取失败</Typography.Text>;
  let match: ReturnType<typeof focusJob>;
  try {
    match = focusJob(jobs.data.items, item);
  } catch (error) {
    return <Typography.Text type="danger">{error instanceof Error ? error.message : String(error)}</Typography.Text>;
  }
  if (!match) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)}>取景预览</Button>
      {open && (
        <ImageFocusEditor
          key={`${gameId}:${item.id}`}
          gameId={gameId}
          item={item}
          type={match.job.type}
          declaration={match.declaration}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
function ImageFocusEditor({
  gameId,
  item,
  type,
  declaration,
  onClose,
}: {
  gameId: string;
  item: Item;
  type: string;
  declaration: FocusDeclaration;
  onClose: () => void;
}) {
  const width = Number(item.attributes.width),
    height = Number(item.attributes.height);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)
    return (
      <Modal open title="取景预览" onCancel={onClose} footer={null}>
        <Alert type="error" title="原图尺寸缺失或无效" />
      </Modal>
    );
  let initial: ReturnType<typeof initialFocus>;
  try {
    initial = initialFocus(item, declaration, width, height);
  } catch (error) {
    return (
      <Modal open title="取景预览" onCancel={onClose} footer={null}>
        <Alert type="error" title={error instanceof Error ? error.message : String(error)} />
      </Modal>
    );
  }
  return (
    <FocusForm
      gameId={gameId}
      item={item}
      type={type}
      declaration={declaration}
      width={width}
      height={height}
      initial={initial}
      onClose={onClose}
    />
  );
}
function FocusForm({
  gameId,
  item,
  type,
  declaration,
  width,
  height,
  initial,
  onClose,
}: {
  gameId: string;
  item: Item;
  type: string;
  declaration: FocusDeclaration;
  width: number;
  height: number;
  initial: { box: FocusBox; saved: boolean };
  onClose: () => void;
}) {
  const [showGuide, setShowGuide] = useState(true);
  const [box, setBox] = useState<FocusBox>(initial.box),
    [loaded, setLoaded] = useState(false),
    [imageError, setImageError] = useState<string | null>(null),
    [jobId, setJobId] = useState<string>();
  const adjusted = box.some((v, index) => v !== initial.box[index]);
  const submit = useSubmitJob(gameId);
  // 相同参数的网络重试沿用同一幂等键。改动坐标后独立生产。
  const [request, setRequest] = useState<{ body: string; key: string }>();
  const src = itemContentUrl(gameId, item.id),
    valid = validFocus(box, width, height);
  const save = () => {
    if (!valid || !loaded || imageError) return;
    const params = { [declaration.source]: [item.id], left: box[0], top: box[1], right: box[2], bottom: box[3] };
    const body = JSON.stringify(params),
      key = request?.body === body ? request.key : crypto.randomUUID();
    setRequest({ body, key });
    submit.mutate({ submission: { type, params }, key }, { onSuccess: (job) => setJobId(job.id) });
  };
  return (
    <Modal
      open
      title={`取景预览 · ${item.title}`}
      width={1200}
      style={{ top: 20 }}
      styles={{ body: { maxHeight: "calc(100dvh - 190px)", overflowY: "auto", overflowX: "hidden" } }}
      onCancel={onClose}
      mask={{ closable: !submit.isPending }}
      footer={
        <Flex justify="space-between" gap="small" wrap>
          <Typography.Text type="secondary">保存会生成保留原图的新件。</Typography.Text>
          <Flex gap="small" wrap>
            <ImageRegenerate
              gameId={gameId}
              item={item}
              generateType={declaration.generateType}
              focusType={type}
              sourceRole={declaration.source}
              disabled={submit.isPending}
            />
            <Button onClick={onClose}>关闭</Button>
            <Button
              type="primary"
              loading={submit.isPending}
              disabled={!valid || !loaded || Boolean(imageError) || Boolean(jobId)}
              onClick={save}
            >
              保存为新件
            </Button>
          </Flex>
        </Flex>
      }
    >
      <Flex vertical gap="small">
        {jobId ? (
          <Alert
            type="success"
            title="取景任务已受理"
            description={
              <a href={`/games/${encodeURIComponent(gameId)}/jobs/${encodeURIComponent(jobId)}`}>查看任务进度与产出</a>
            }
          />
        ) : null}
        {submit.isError ? <Alert type="error" title={errorTitle(submit.error)} /> : null}
        <Alert
          type="info"
          style={{ padding: "8px 12px" }}
          title={
            adjusted
              ? "已调整主体框，请核对画作和整车"
              : initial.saved
                ? "已载入原件主体框"
                : "尚未标注，当前使用构图参考框"
          }
          description="请先框住完整画作和整车。统计仅针对框内，框外内容可能被裁切。"
        />
        {imageError ? <Alert type="error" title={imageError} /> : null}
        <Flex gap="large" align="start" wrap>
          <Flex vertical gap={6} style={{ flex: "0 1 300px", minWidth: "min(100%, 240px)", alignItems: "center" }}>
            <Checkbox checked={showGuide} onChange={(e) => setShowGuide(e.target.checked)}>
              显示推荐构图范围
            </Checkbox>
            {!loaded && !imageError ? <Spin aria-label="原图加载中" /> : null}
            <FocusCanvas
              src={src}
              width={width}
              height={height}
              box={box}
              {...(showGuide ? { guide: declaration.guide } : {})}
              disabled={submit.isPending || Boolean(jobId) || !loaded || Boolean(imageError)}
              onChange={setBox}
              onLoaded={(w, h) => {
                if (w !== width || h !== height) setImageError("原图尺寸与登记不符，请核对素材");
                else setLoaded(true);
              }}
              onError={() => setImageError("原图加载失败，请关闭后重试")}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              绿实线为保留主体，金色虚线为推荐构图。
            </Typography.Text>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, width: "100%" }}>
              {(["左", "上", "右", "下"] as const).map((label, index) => (
                <label htmlFor={`focus-${index}`} key={label} style={{ display: "flex", gap: 4, alignItems: "center" }}>
                  {label}
                  <InputNumber
                    id={`focus-${index}`}
                    aria-label={`主体框${label}边`}
                    value={Number.isFinite(box[index]) ? (box[index] ?? null) : null}
                    precision={0}
                    step={1}
                    disabled={submit.isPending || Boolean(jobId)}
                    style={{ width: "100%", minWidth: 0 }}
                    onChange={(v) => {
                      const next = [...box];
                      next[index] = typeof v === "number" ? v : NaN;
                      setBox(next as unknown as FocusBox);
                    }}
                  />
                </label>
              ))}
            </div>
            <Typography.Text type={valid ? "secondary" : "danger"}>
              {valid ? `原图 ${width} × ${height} 像素` : "请输入原图范围内的整数，左小于右、上小于下。"}
            </Typography.Text>
          </Flex>
          <FocusPreviews
            src={src}
            width={width}
            height={height}
            box={box}
            views={declaration.views}
            samples={declaration.samples}
            reference={!initial.saved && !adjusted}
            enabled={valid && loaded && !imageError}
          />
        </Flex>
      </Flex>
    </Modal>
  );
}
