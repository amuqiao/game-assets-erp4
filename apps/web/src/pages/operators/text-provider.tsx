// 算子 ▸ 文本模型 (ADR-0019 §12, ADR-0040 X1 / X2): the game's text provider and default model, beside the image one and
// through the same provider form (`provider-settings.tsx`).
import { Alert, Skeleton } from "antd";
import { errorTitle } from "../../api/client.ts";
import { useTextSettings, useUpdateTextSettings } from "../../api/queries/texts.ts";
import { ProviderSettingsForm } from "./provider-settings.tsx";

export function TextProviderSection({ gameId }: { readonly gameId: string }) {
  const head = useTextSettings(gameId);
  const update = useUpdateTextSettings(gameId);
  if (head.isPending) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (head.isError) return <Alert type="error" showIcon title={errorTitle(head.error)} />;
  // A new revision (saved here or elsewhere) starts the form again from the stored setting.
  return (
    <ProviderSettingsForm
      key={head.data.settings.revision}
      settings={head.data.settings}
      noun="文本模型"
      unsetNote="未设置供应商时，需要文本模型的 Job 提交时就被拒绝（不会悄悄改用假供应商）"
      save={update}
    />
  );
}
