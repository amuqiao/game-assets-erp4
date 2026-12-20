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
  Skeleton,
  Tag,
  Typography,
} from "antd";
import { useEffect, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { useJobTypes } from "../../api/queries/games.ts";
import { isUnfinished, useJob } from "../../api/queries/jobs.ts";
import { type ModelRender, useModelRenders, useModelTask, useRenderCover } from "../../api/queries/model-renders.ts";
import { formatAbsolute } from "../../lib/format.ts";
import { itemContentUrl, modelRenderUrl } from "../../lib/urls.ts";
import { ModelExportDialog } from "./model-export.tsx";
import { ModelRecipeForm, type RecipeValues } from "./model-recipe-form.tsx";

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
function ModelSkinDialog({
  gameId,
  modelId,
  record,
  onClose,
}: {
  readonly gameId: string;
  readonly modelId: string;
  readonly record: ModelRender;
  readonly onClose: () => void;
}) {
  const types = useJobTypes(gameId),
    submit = useModelTask(gameId),
    [target, setTarget] = useState(""),
    [usage, setUsage] = useState(""),
    [theme, setTheme] = useState(""),
    [job, setJob] = useState<string>();
  const type = types.data?.items.find((t) => t.type.endsWith(".model_skin"));
  const fields = type?.params_schema?.properties as Record<string, { maxLength?: number }> | undefined;
  return (
    <Modal
      open
      title="生产为游戏美术图"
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
                      render_id: record.id,
                      target_slot: target.trim(),
                      ...(fields?.usage && usage.trim() ? { usage: usage.trim() } : {}),
                      ...(fields?.theme && theme.trim() ? { theme: theme.trim() } : {}),
                    },
                  },
                  { onSuccess: (j) => setJob(j.id) },
                );
            }}
          >
            登记游戏美术图
          </Button>
        </Flex>
      }
    >
      <Flex vertical gap="middle">
        <Typography.Text>使用当前正式图的原始 PNG，按目标槽检查后登记。</Typography.Text>
        <label htmlFor="model-target-slot">目标槽</label>
        <Input id="model-target-slot" value={target} onChange={(e) => setTarget(e.target.value)} maxLength={80} />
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
        ) : !types.isLoading && !type ? (
          <Alert type="warning" title="本游戏尚未登记模型转游戏美术图任务" />
        ) : null}
        {submit.isError ? <Alert type="error" title={errorTitle(submit.error)} /> : null}
        {job ? <RenderJobStatus gameId={gameId} modelId={modelId} jobId={job} /> : null}
      </Flex>
    </Modal>
  );
}
export function ModelRenders({
  gameId,
  modelId,
  title,
  deleted,
}: {
  readonly gameId: string;
  readonly modelId: string;
  readonly title: string;
  readonly deleted: boolean;
}) {
  const [page, setPage] = useState(1),
    [creating, setCreating] = useState<true | RecipeValues>(),
    [previewing, setPreviewing] = useState<string>(),
    [exporting, setExporting] = useState(false),
    [skin, setSkin] = useState<ModelRender>(),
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
    <Flex vertical gap="middle">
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
        <Button onClick={() => void renders.refetch()}>刷新渲染记录</Button>
      </Flex>
      {job ? <RenderJobStatus gameId={gameId} jobId={job} modelId={modelId} /> : null}
      {renders.isError ? (
        <Alert type="error" showIcon title={errorTitle(renders.error)} />
      ) : renders.isLoading ? (
        <Skeleton active />
      ) : renders.data?.items.length === 0 ? (
        <Empty description="还没有渲染图，选择参数后开始渲染" />
      ) : (
        <Flex vertical gap="middle">
          {renders.data?.items.map((record) => (
            <Card
              key={record.id}
              size="small"
              title={
                <Flex gap="small">
                  {record.name}
                  {renders.data.cover_id === record.id ? <Tag color="blue">封面</Tag> : null}
                  <Tag>
                    {record.recipe.purpose === "BAKE"
                      ? "离线烘焙"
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
                  {record.recipe.original_item_id ? (
                    <Typography.Paragraph>
                      历史原图件 ID：
                      <a
                        href={`/games/${encodeURIComponent(gameId)}/items/${encodeURIComponent(record.recipe.original_item_id)}`}
                      >
                        {record.recipe.original_item_id}
                      </a>
                    </Typography.Paragraph>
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
                  <Button disabled={deleted} onClick={() => setSkin(record)}>
                    生产为游戏美术图
                  </Button>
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
                {record.recipe.purpose === "BAKE" ? (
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
      {skin ? (
        <ModelSkinDialog gameId={gameId} modelId={modelId} record={skin} onClose={() => setSkin(undefined)} />
      ) : null}
    </Flex>
  );
}
