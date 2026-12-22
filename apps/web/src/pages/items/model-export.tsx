// 按需导出显式选中已有渲染记录，不启动计算。
import { Alert, Button, Checkbox, Flex, List, Modal, Pagination, Radio, Skeleton, Typography } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { useModelExport, useModelRenders } from "../../api/queries/model-renders.ts";
import { ExportDialog } from "./export-dialog.tsx";
export interface SelectedModel {
  readonly id: string;
  readonly title: string;
}
function ModelRenderChoices({
  gameId,
  model,
  ids,
  onChange,
}: {
  readonly gameId: string;
  readonly model: SelectedModel;
  readonly ids: readonly string[];
  readonly onChange: (id: string, on: boolean) => void;
}) {
  const [page, setPage] = useState(1);
  const renders = useModelRenders(gameId, model.id, page);
  return (
    <section aria-label={`${model.title}的渲染图`}>
      <Typography.Title level={5}>{model.title}</Typography.Title>
      {renders.isError ? (
        <Alert type="error" title={errorTitle(renders.error)} />
      ) : renders.isLoading ? (
        <Skeleton active />
      ) : (
        <>
          <List
            dataSource={renders.data?.items ?? []}
            locale={{ emptyText: "还没有渲染图，可仅导出模型交接包" }}
            renderItem={(record) => (
              <List.Item>
                <Checkbox checked={ids.includes(record.id)} onChange={(e) => onChange(record.id, e.target.checked)}>
                  {record.name} ·{" "}
                  {record.recipe.purpose === "BAKE"
                    ? "离线烘焙"
                    : record.recipe.purpose === "RENDER"
                      ? "正式出图"
                      : "预览"}{" "}
                  · {record.recipe.pixel_width} × {record.recipe.pixel_height}
                  {record.recipe.purpose === "BAKE"
                    ? ` · 工序 ${record.recipe.operation} · 版本 ${record.recipe.version}`
                    : null}
                </Checkbox>
              </List.Item>
            )}
          />
          <Pagination
            size="small"
            current={page}
            pageSize={12}
            total={renders.data?.total ?? 0}
            showSizeChanger={false}
            onChange={setPage}
            hideOnSinglePage
          />
        </>
      )}
    </section>
  );
}
export function ModelExportDialog({
  gameId,
  models,
  onClose,
}: {
  readonly gameId: string;
  readonly models: readonly SelectedModel[];
  readonly onClose: () => void;
}) {
  const [ids, setIds] = useState<string[]>([]),
    [kind, setKind] = useState<"RENDERS" | "HANDOFF">("HANDOFF"),
    [recipes, setRecipes] = useState(true),
    [job, setJob] = useState<string>();
  const download = useModelExport(gameId);
  const toggle = (id: string, on: boolean) =>
    setIds((current) => (on ? [...new Set([...current, id])] : current.filter((x) => x !== id)));
  if (job)
    return <ExportDialog gameId={gameId} jobId={job} count={models.length} title="导出模型资源" onClose={onClose} />;
  return (
    <Modal
      open
      width={720}
      title="导出模型资源"
      onCancel={onClose}
      footer={
        <Flex justify="space-between" align="center">
          <Typography.Text>已选 {ids.length} 张图</Typography.Text>
          <Flex gap="small">
            <Button onClick={onClose}>取消</Button>
            <Button
              type="primary"
              loading={download.isPending}
              disabled={(kind === "RENDERS" && ids.length === 0) || ids.length > 200 || models.length > 200}
              onClick={() =>
                download.mutate(
                  { models: models.map((m) => m.id), ids, kind, recipes: kind === "HANDOFF" && recipes },
                  { onSuccess: (job) => setJob(job.id) },
                )
              }
            >
              导出 ZIP
            </Button>
          </Flex>
        </Flex>
      }
    >
      <Flex vertical gap="middle">
        <Radio.Group
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          options={[
            { value: "HANDOFF", label: "模型交接包" },
            { value: "RENDERS", label: "所选渲染图" },
          ]}
        />
        <Typography.Text type="secondary">
          交接包包含原始 GLB、所选渲染图和来源清单。当前选择之外的图不会导出。
        </Typography.Text>
        {kind === "HANDOFF" ? (
          <Checkbox checked={recipes} onChange={(e) => setRecipes(e.target.checked)}>
            附带所选图的渲染参数
          </Checkbox>
        ) : null}
        <Typography.Text type="secondary">
          这里导出制作资料。游戏用图请登记为界面图或游戏美术图，选入素材册并发布后导出。
        </Typography.Text>
        {download.isError ? <Alert type="error" showIcon title={errorTitle(download.error)} /> : null}
        {ids.length > 200 ? <Alert type="warning" title="一次最多选择 200 张渲染图" /> : null}
        {models.map((model) => (
          <ModelRenderChoices key={model.id} gameId={gameId} model={model} ids={ids} onChange={toggle} />
        ))}
      </Flex>
    </Modal>
  );
}
