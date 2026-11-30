// 算子 ▸ 生图供应商 (ADR-0019 §1–§2, ADR-0040 M3 / M4): the game's image provider and default model, through the shared
// provider form (`provider-settings.tsx`).
import { Alert, Skeleton } from "antd";
import { errorTitle } from "../../api/client.ts";
import { useImageSettings, useUpdateImageSettings } from "../../api/queries/images.ts";
import { ProviderSettingsForm } from "./provider-settings.tsx";

export function ImageProviderSection({ gameId }: { readonly gameId: string }) {
  const head = useImageSettings(gameId);
  const update = useUpdateImageSettings(gameId);
  if (head.isPending) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (head.isError) return <Alert type="error" showIcon title={errorTitle(head.error)} />;
  // A new revision (saved here or elsewhere) starts the form again from the stored setting.
  return (
    <ProviderSettingsForm
      key={head.data.settings.revision}
      settings={head.data.settings}
      noun="生图"
      unsetNote="未设置供应商时，会买图的 Job 提交时就被拒绝（不会悄悄改用假供应商）"
      save={update}
    />
  );
}
