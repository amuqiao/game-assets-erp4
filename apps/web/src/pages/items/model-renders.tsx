// 模型拥有的持久渲染结果，抽屉切换模型时由 key 隔离选择和任务状态。
import { useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  App,
  Button,
  Card,
  Empty,
  Flex,
  Image,
  Input,
  Modal,
  Pagination,
  Radio,
  Skeleton,
  Tag,
  Typography,
} from "antd";
import { useEffect, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { useAlbumPlacements } from "../../api/queries/albums.ts";
import { type JobType, useJobTypes } from "../../api/queries/games.ts";
import { isUnfinished, useJob } from "../../api/queries/jobs.ts";
import { type ModelRender, useModelRenders, useModelTask, useRenderCover } from "../../api/queries/model-renders.ts";
import { formatAbsolute } from "../../lib/format.ts";
import { itemContentUrl, modelRenderUrl } from "../../lib/urls.ts";
import { ModelExportDialog } from "./model-export.tsx";
import { INITIAL_RECIPE, ModelRecipeForm, type RecipeValues } from "./model-recipe-form.tsx";

function DeliveryAlbums({ gameId, itemId }: { gameId: string; itemId: string }) {
  const placements = useAlbumPlacements(gameId, itemId);
  if (placements.isPending) return <Skeleton active paragraph={{ rows: 1 }} />;
  if (placements.isError) return <Alert type="error" title={errorTitle(placements.error)} />;
  const published = placements.data.items.filter((p) => p.album_state === "PUBLISHED");
  if (!published.length) return <Typography.Text type="secondary">原图尚无已发布的交付册</Typography.Text>;
  return (
    <Flex vertical gap="small">
      {published.map((p) => (
        <a
          key={p.cell_id}
          href={`/games/${encodeURIComponent(gameId)}/albums/${encodeURIComponent(p.album.id)}?cell=${encodeURIComponent(p.cell_id)}`}
        >
          前往已发布册导出 · {p.album.name}
        </a>
      ))}
    </Flex>
  );
}

export function RenderJobStatus({
  gameId,
  jobId,
  modelId,
}: {
  readonly gameId: string;
  readonly jobId: string;
  readonly modelId: string;
}) {
  const job = useJob(gameId, jobId),
    client = useQueryClient();
  const state = job.data?.state;
  useEffect(() => {
    if (state === "SUCCEEDED")
      void Promise.all(
        ["model-renders", "items", "item"].map((resource) =>
          client.invalidateQueries({ queryKey: [gameId, resource] }),
        ),
      );
  }, [state, client, gameId]);
  if (job.isError) return <Alert type="error" title={errorTitle(job.error)} />;
  if (!job.data || isUnfinished(job.data))
    return (
      <Alert
        type="info"
        title="渲染任务已受理"
        description={
          <a href={`/games/${encodeURIComponent(gameId)}/jobs/${encodeURIComponent(jobId)}`}>查看任务进度</a>
        }
      />
    );
  return (
    <Alert
      type={state === "SUCCEEDED" ? "success" : "error"}
      title={state === "SUCCEEDED" ? "渲染完成" : (job.data.failure?.title ?? "渲染已取消")}
      description={
        <a href={`/games/${encodeURIComponent(gameId)}/jobs/${encodeURIComponent(jobId)}`}>
          查看任务记录 · {modelId.slice(0, 8)}
        </a>
      }
    />
  );
}
function imageJobs(items: JobType[]) {
  return items
    .filter((t) => t.type.endsWith(".model_skin") || t.type.endsWith(".model_ui"))
    .map((job) => {
      const fields = job.params_schema?.properties as
        | Record<string, { maxLength?: number; examples?: string[]; description?: string }>
        | undefined;
      return { job, label: job.type.endsWith(".model_ui") ? "界面图" : "游戏美术图", fields };
    });
}
function ImageActions({
  gameId,
  record,
  disabled,
  select,
}: {
  gameId: string;
  record: ModelRender;
  disabled: boolean;
  select: (t: ModelRender) => void;
}) {
  const types = useJobTypes(gameId);
  if (types.isError) return <Alert type="error" title={errorTitle(types.error)} />;
  if (!types.data || !imageJobs(types.data.items).length) return null;
  return (
    <Button disabled={disabled} onClick={() => select(record)}>
      用作游戏图片
    </Button>
  );
}
function ModelImageDialog({
  gameId,
  modelId,
  targetImage,
  onClose,
}: {
  readonly gameId: string;
  readonly modelId: string;
  readonly targetImage: ModelRender;
  readonly onClose: () => void;
}) {
  const types = useJobTypes(gameId),
    submit = useModelTask(gameId),
    [target, setTarget] = useState(""),
    [usage, setUsage] = useState(""),
    [theme, setTheme] = useState(""),
    [job, setJob] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const options = imageJobs(types.data?.items ?? []);
  const known = options.find((o) => o.fields?.target_slot?.examples?.includes(target.trim()));
  const current = known ?? (options.length === 1 ? options[0] : options.find((o) => o.job.type === selected));
  const type = current?.job,
    fields = current?.fields;
  const locked = submit.isPending || job !== undefined;
  return (
    <Modal
      open
      title="用作游戏图片"
      onCancel={onClose}
      footer={
        <Flex justify="end" gap="small">
          <Button onClick={onClose}>关闭</Button>
          <Button
            type="primary"
            loading={submit.isPending}
            disabled={!type || !target.trim() || job !== undefined}
            onClick={() => {
              if (type)
                submit.mutate(
                  {
                    type: type.type,
                    params: {
                      model: modelId,
                      render_id: targetImage.id,
                      target_slot: target.trim(),
                      ...(fields?.usage && usage.trim() ? { usage: usage.trim() } : {}),
                      ...(fields?.theme && theme.trim() ? { theme: theme.trim() } : {}),
                    },
                  },
                  { onSuccess: (j) => setJob(j.id) },
                );
            }}
          >
            登记{current?.label ?? "图片"}
          </Button>
        </Flex>
      }
    >
      <Flex vertical gap="middle">
        <Typography.Text>登记原始 PNG，供素材册选用。专用烘焙请直接使用对应的原图件。</Typography.Text>
        <label htmlFor="model-target-slot">目标槽</label>
        <Input
          id="model-target-slot"
          disabled={locked}
          placeholder="输入游戏槽名，或使用下方快捷选项"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          maxLength={80}
        />
        <Flex wrap gap="small">
          {options.map(({ job, fields }) => {
            const slot = fields?.target_slot;
            const example = slot?.examples?.[0];
            return example && slot?.description ? (
              <Button key={job.type} aria-label={slot.description} disabled={locked} onClick={() => setTarget(example)}>
                {slot.description}
              </Button>
            ) : null;
          })}
        </Flex>
        {!known && options.length > 1 && (
          <Radio.Group
            value={selected}
            disabled={locked}
            options={options.map(({ job, label }) => ({ label, value: job.type }))}
            onChange={(e) => setSelected(e.target.value)}
          />
        )}
        {fields?.usage && (
          <>
            <label htmlFor="model-art-usage">用途</label>
            <Input
              id="model-art-usage"
              placeholder="选填，例如首页插画"
              value={usage}
              onChange={(e) => setUsage(e.target.value)}
              maxLength={fields.usage.maxLength}
            />
          </>
        )}
        {fields?.theme && (
          <>
            <label htmlFor="model-art-theme">主题</label>
            <Input
              id="model-art-theme"
              placeholder="选填，例如橘园海岸"
              value={theme}
              onChange={(e) => setTheme(e.target.value)}
              maxLength={fields.theme.maxLength}
            />
          </>
        )}
        {types.isError ? (
          <Alert type="error" title={errorTitle(types.error)} />
        ) : !types.isLoading && !options.length ? (
          <Alert type="warning" title="本游戏尚未登记模型转图片任务" />
        ) : null}
        {submit.isError ? <Alert type="error" title={errorTitle(submit.error)} /> : null}
        {job ? <RenderJobStatus gameId={gameId} modelId={modelId} jobId={job} /> : null}
      </Flex>
    </Modal>
  );
}
export function ModelRenders({
  producerJobId,
  gameId,
  modelId,
  title,
  deleted,
}: {
  readonly gameId: string;
  readonly modelId: string;
  readonly title: string;
  readonly producerJobId?: string | null;
  readonly deleted: boolean;
}) {
  const [page, setPage] = useState(1),
    [creating, setCreating] = useState<true | RecipeValues>(),
    [previewing, setPreviewing] = useState<string>(),
    [exporting, setExporting] = useState(false),
    [targetImage, setTargetImage] = useState<ModelRender>(),
    [job, setJob] = useState<string>();
  const renders = useModelRenders(gameId, modelId, page),
    cover = useRenderCover(gameId, modelId),
    submit = useModelTask(gameId),
    { message } = App.useApp();
  const start = (values: RecipeValues) =>
    submit.mutate(
      {
        type: "production.render_model",
        params: { model: modelId, name: values.name.trim(), recipe: values.recipe },
      },
      {
        onSuccess: (j) => {
          setJob(j.id);
          setCreating(undefined);
          setPage(1);
        },
      },
    );
  return (
    <Flex vertical gap="middle" role="region" aria-label="渲染与烘焙">
      <Typography.Title level={5} style={{ margin: 0 }}>
        渲染与烘焙
      </Typography.Title>
      <Flex gap="small" wrap>
        <Button
          type="primary"
          disabled={deleted}
          onClick={() => {
            submit.reset();
            setCreating(true);
          }}
        >
          新建渲染
        </Button>
        <Button href={itemContentUrl(gameId, modelId)} download>
          下载原始 GLB
        </Button>
        <Button disabled={deleted} onClick={() => setExporting(true)}>
          导出模型资源
        </Button>
        <Button type="text" loading={renders.isFetching} onClick={() => void renders.refetch()}>
          刷新渲染记录
        </Button>
      </Flex>
      <Typography.Text type="secondary">
        缩略图优先使用手选封面，未指定时依次选用烘焙图、正式图、预览图。制作资料仅供美术交接，游戏从已发布的素材册取图。
      </Typography.Text>
      {job ? <RenderJobStatus gameId={gameId} jobId={job} modelId={modelId} /> : null}
      {renders.isError ? (
        <Alert type="error" showIcon title={errorTitle(renders.error)} />
      ) : renders.isLoading ? (
        <Skeleton active />
      ) : renders.data?.items.length === 0 ? (
        <Empty description="尚未出图，可用默认摄影棚配方生成缩略图。">
          <Button
            disabled={deleted}
            loading={submit.isPending}
            onClick={() => start({ name: "默认预览", recipe: INITIAL_RECIPE })}
          >
            生成默认预览
          </Button>
          {submit.isError ? <Alert type="error" title={errorTitle(submit.error)} /> : null}
        </Empty>
      ) : (
        <Flex vertical gap="middle">
          {renders.data?.items.map((record) => (
            <Card
              key={record.id}
              size="small"
              title={
                <Flex gap="small" wrap align="center">
                  <Typography.Text strong style={{ overflowWrap: "anywhere" }}>
                    {record.name}
                  </Typography.Text>
                  {renders.data.cover_id === record.id ? <Tag color="blue">封面</Tag> : null}
                  <Tag>
                    {record.recipe.purpose === "BAKE"
                      ? producerJobId
                        ? "模型烘焙"
                        : "离线烘焙"
                      : record.recipe.purpose === "RENDER"
                        ? "正式出图"
                        : "预览"}
                  </Tag>
                </Flex>
              }
            >
              <Image
                src={modelRenderUrl(gameId, modelId, record.id)}
                alt={record.name}
                preview={{
                  open: previewing === record.id,
                  onOpenChange: (open) => setPreviewing(open ? record.id : undefined),
                }}
                width="100%"
                style={{
                  maxHeight: 320,
                  objectFit: "contain",
                  backgroundColor: record.recipe.purpose === "BAKE" ? "#8997a7" : undefined,
                }}
              />
              <Typography.Paragraph type="secondary">
                {record.recipe.pixel_width} × {record.recipe.pixel_height} · {formatAbsolute(record.created_at)}
              </Typography.Paragraph>
              {record.recipe.purpose === "BAKE" ? (
                <>
                  <Typography.Paragraph>
                    制作包 {record.recipe.builder_id} · 版本 {record.recipe.version} · 工序 {record.recipe.operation}
                  </Typography.Paragraph>
                  {producerJobId ? (
                    <Typography.Paragraph>
                      <a
                        href={`/games/${encodeURIComponent(gameId)}/production/new?from_job=${encodeURIComponent(producerJobId)}`}
                      >
                        按建模任务参数再生产
                      </a>
                    </Typography.Paragraph>
                  ) : null}
                  {record.recipe.original_item_id ? (
                    <Typography.Paragraph>
                      原图件
                      <a
                        href={`/games/${encodeURIComponent(gameId)}/items/${encodeURIComponent(record.recipe.original_item_id)}`}
                      >
                        {record.recipe.original_item_id}
                      </a>
                    </Typography.Paragraph>
                  ) : null}
                  {record.recipe.original_item_id ? (
                    <DeliveryAlbums gameId={gameId} itemId={record.recipe.original_item_id} />
                  ) : null}
                </>
              ) : null}
              <Flex gap="small" wrap>
                <Button onClick={() => setPreviewing(record.id)}>放大预览</Button>
                <Button href={modelRenderUrl(gameId, modelId, record.id)} download>
                  下载 PNG
                </Button>
                <Button
                  disabled={deleted}
                  loading={cover.isPending}
                  onClick={() =>
                    cover.mutate(renders.data.cover_id === record.id ? null : record.id, {
                      onError: (e) => void message.error(errorTitle(e)),
                    })
                  }
                >
                  {renders.data.cover_id === record.id ? "取消封面" : "设为封面"}
                </Button>
                {record.recipe.purpose === "RENDER" ? (
                  <ImageActions gameId={gameId} record={record} disabled={deleted} select={setTargetImage} />
                ) : null}
                {record.recipe.purpose !== "BAKE" ? (
                  <Button
                    disabled={deleted}
                    onClick={() => {
                      if (record.recipe.purpose !== "BAKE") {
                        submit.reset();
                        setCreating({ name: record.name, recipe: record.recipe });
                      }
                    }}
                  >
                    重新渲染
                  </Button>
                ) : null}
              </Flex>
              <details style={{ marginTop: 12 }}>
                <summary>参数与来源</summary>
                {record.recipe.purpose === "BAKE" && !producerJobId ? (
                  <>
                    <Typography.Paragraph type="secondary">
                      离线收据为操作者的来源声明，摘要校验只证明字节一致，不证明生产环境可信。
                    </Typography.Paragraph>
                    <Typography.Paragraph
                      code
                      copyable={{ tooltips: ["复制复产命令", "已复制"] }}
                      style={{ overflowWrap: "anywhere" }}
                    >
                      {`node modules/production/infrastructure/rebake.mjs ${[gameId, modelId, record.id].map((id) => `'${id.replaceAll("'", "'\\''")}'`).join(" ")}`}
                    </Typography.Paragraph>
                    <Typography.Paragraph type="secondary">
                      本地复产须依次追加受信镜像 ID、封存目录、新输出目录；审图与发布另行操作。
                    </Typography.Paragraph>
                  </>
                ) : null}
                <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                  {JSON.stringify(
                    {
                      recipe: record.recipe,
                      model_sha256: record.model_sha256,
                      png_sha256: record.content.sha256,
                      image_id: record.image_id,
                      render_id: record.id,
                    },
                    null,
                    2,
                  )}
                </pre>
              </details>
            </Card>
          ))}
        </Flex>
      )}
      <Pagination
        current={page}
        pageSize={12}
        total={renders.data?.total ?? 0}
        showSizeChanger={false}
        hideOnSinglePage
        onChange={setPage}
      />
      {creating ? (
        <Modal
          open
          title={creating === true ? "新建渲染" : "重新渲染"}
          footer={null}
          closable={!submit.isPending}
          keyboard={!submit.isPending}
          mask={{ closable: !submit.isPending }}
          onCancel={() => {
            if (!submit.isPending) setCreating(undefined);
          }}
          destroyOnHidden
        >
          <Flex vertical gap="middle">
            {submit.isError ? <Alert type="error" title={errorTitle(submit.error)} /> : null}
            <ModelRecipeForm
              gameId={gameId}
              busy={submit.isPending}
              onSubmit={start}
              {...(creating === true ? {} : { initialValues: creating })}
            />
          </Flex>
        </Modal>
      ) : null}
      {exporting ? (
        <ModelExportDialog gameId={gameId} models={[{ id: modelId, title }]} onClose={() => setExporting(false)} />
      ) : null}
      {targetImage ? (
        <ModelImageDialog
          gameId={gameId}
          modelId={modelId}
          targetImage={targetImage}
          onClose={() => setTargetImage(undefined)}
        />
      ) : null}
    </Flex>
  );
}
