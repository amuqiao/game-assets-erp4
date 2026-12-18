// 多模型操作固定本次选择，逐个提交并保留每一项的受理或失败结果。
import { Alert, Button, Flex, Modal, Typography } from "antd";
import { useRef, useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { useModelTask } from "../../api/queries/model-renders.ts";
import { ModelExportDialog, type SelectedModel } from "./model-export.tsx";
import { ModelRecipeForm, type RecipeValues } from "./model-recipe-form.tsx";

function BatchRenderDialog({
  gameId,
  models,
  onClose,
}: {
  readonly gameId: string;
  readonly models: readonly SelectedModel[];
  readonly onClose: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [outcomes, setOutcomes] = useState<{ id: string; title: string; job?: string; error?: string }[]>([]);
  const submit = useModelTask(gameId);
  const admitted = useRef(new Map<string, string>());
  const start = async (values: RecipeValues) => {
    setBusy(true);
    setOutcomes([]);
    try {
      for (const model of models) {
        try {
          const submission = {
            type: "production.render_model",
            params: { model: model.id, name: values.name.trim(), recipe: values.recipe },
          };
          const signature = JSON.stringify(submission);
          const accepted = admitted.current.get(signature);
          if (accepted) {
            setOutcomes((current) => [...current, { ...model, job: accepted }]);
            continue;
          }
          const job = await submit.mutateAsync(submission);
          admitted.current.set(signature, job.id);
          setOutcomes((current) => [...current, { ...model, job: job.id }]);
        } catch (error) {
          setOutcomes((current) => [...current, { ...model, error: errorTitle(error) }]);
        }
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title={`批量渲染 ${models.length} 个模型`}
      footer={null}
      closable={!busy}
      maskClosable={!busy}
      keyboard={!busy}
      onCancel={() => {
        if (!busy) onClose();
      }}
    >
      <Flex vertical gap="middle">
        <Typography.Text>
          本次为每个模型提交一项独立任务，使用同一份参数。同参数重试会跳过已受理项，并复用未确认项的请求标识。
        </Typography.Text>
        <ModelRecipeForm gameId={gameId} busy={busy} onSubmit={(values) => void start(values)} />
        {outcomes.map((outcome) => (
          <Alert
            key={outcome.id}
            type={outcome.error ? "error" : "info"}
            title={outcome.title}
            description={
              outcome.error ?? (
                <a href={`/games/${encodeURIComponent(gameId)}/jobs/${encodeURIComponent(outcome.job ?? "")}`}>
                  任务已受理，查看进度
                </a>
              )
            }
          />
        ))}
      </Flex>
    </Modal>
  );
}
export function ModelBatchActions({
  gameId,
  models,
}: {
  readonly gameId: string;
  readonly models: readonly SelectedModel[];
}) {
  const [rendering, setRendering] = useState<readonly SelectedModel[]>(),
    [exporting, setExporting] = useState<readonly SelectedModel[]>();
  return (
    <>
      <Button disabled={models.length === 0 || models.length > 200} onClick={() => setRendering([...models])}>
        批量渲染
      </Button>
      <Button disabled={models.length === 0 || models.length > 200} onClick={() => setExporting([...models])}>
        导出模型资源
      </Button>
      {rendering ? (
        <BatchRenderDialog gameId={gameId} models={rendering} onClose={() => setRendering(undefined)} />
      ) : null}
      {exporting ? (
        <ModelExportDialog gameId={gameId} models={exporting} onClose={() => setExporting(undefined)} />
      ) : null}
    </>
  );
}
