// 算子 ▸ 生图供应商 (ADR-0019 §1–§2, ADR-0040 M3 / M4): the game's image provider and default model, the only runtime
// setting of the page. The options and whether each provider's key is set (`configured`) come from the server; the key
// itself never reaches the workbench, so a provider without one says which environment variable the api reads. Saving
// sends `If-Match`; a `412` (changed elsewhere) rereads the setting and the form starts again from it.
import { Alert, App, Button, Descriptions, Flex, Select, Skeleton, Typography } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import {
  type ImageProvider,
  type ImageSettings,
  isStaleSettings,
  useImageSettings,
  useUpdateImageSettings,
} from "../../api/queries/images.ts";
import { StatusTag } from "../../components/status-tag.tsx";

/** The environment variable holding each provider's key (ADR-0039; user-decided name), null for one needing none. */
export const KEY_VARIABLE: Readonly<Record<ImageProvider, string | null>> = {
  OPENAI: "ERP4_OPENAI_API_KEY",
  FAKE: null,
};

const modelTitle = (settings: ImageSettings, provider: ImageProvider | null, model: string | null) =>
  settings.providers.find((p) => p.id === provider)?.models.find((m) => m.id === model)?.title ?? model;

function SettingsForm({ gameId, settings }: { readonly gameId: string; readonly settings: ImageSettings }) {
  const { message } = App.useApp();
  const update = useUpdateImageSettings(gameId);
  const [provider, setProvider] = useState<ImageProvider | null>(settings.provider);
  const [model, setModel] = useState<string | null>(settings.default_model);
  const option = settings.providers.find((p) => p.id === provider);
  const changed = provider !== settings.provider || model !== settings.default_model;
  const keyMissing = option !== undefined && !option.configured;
  const save = () => {
    if (provider === null || model === null) return;
    update.mutate(
      { provider, default_model: model },
      {
        onSuccess: () => void message.success("已保存生图设置"),
        onError: (error) =>
          isStaleSettings(error)
            ? void message.warning("生图设置刚被别处修改，已刷新为最新值，请重新确认")
            : void message.error(errorTitle(error)),
      },
    );
  };
  return (
    <Flex vertical gap="middle">
      <Descriptions
        size="small"
        column={2}
        items={[
          {
            key: "provider",
            label: "当前供应商",
            children:
              settings.provider === null ? (
                <Typography.Text type="warning">未设置</Typography.Text>
              ) : (
                (settings.providers.find((p) => p.id === settings.provider)?.title ?? settings.provider)
              ),
          },
          {
            key: "model",
            label: "默认模型",
            children: modelTitle(settings, settings.provider, settings.default_model) ?? "—",
          },
        ]}
      />
      {settings.provider === null ? (
        <Alert type="info" showIcon title="未设置供应商时，会买图的 Job 提交时就被拒绝（不会悄悄改用假供应商）" />
      ) : null}
      <Flex gap="small" align="center" wrap>
        <Select<ImageProvider>
          aria-label="供应商"
          placeholder="选择供应商"
          style={{ minWidth: 200 }}
          value={provider}
          options={settings.providers.map((p) => ({
            value: p.id,
            title: p.title,
            label: (
              <Flex gap={6} align="center">
                {p.title}
                {p.configured ? null : <StatusTag tone={{ kind: "attention", color: "warning" }}>密钥未配置</StatusTag>}
              </Flex>
            ),
          }))}
          onChange={(next) => {
            setProvider(next);
            setModel(settings.providers.find((p) => p.id === next)?.models[0]?.id ?? null);
          }}
        />
        <Select<string>
          aria-label="默认模型"
          placeholder="选择默认模型"
          style={{ minWidth: 200 }}
          value={model}
          disabled={option === undefined}
          options={(option?.models ?? []).map((m) => ({ value: m.id, label: m.title }))}
          onChange={setModel}
        />
        <Button
          type="primary"
          disabled={!changed || keyMissing || provider === null || model === null}
          loading={update.isPending}
          onClick={save}
        >
          保存
        </Button>
      </Flex>
      {keyMissing ? (
        <Alert
          type="warning"
          showIcon
          title={`「${option.title}」的密钥未配置`}
          description={
            KEY_VARIABLE[option.id] === null
              ? "api 没有读到这个供应商需要的密钥。"
              : `需要在环境里设置 ${KEY_VARIABLE[option.id]}（写进 .env 后重启 api 与 worker）。工作台不显示、也不保存密钥本身。`
          }
        />
      ) : null}
    </Flex>
  );
}

export function ImageProviderSection({ gameId }: { readonly gameId: string }) {
  const head = useImageSettings(gameId);
  if (head.isPending) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (head.isError) return <Alert type="error" showIcon title={errorTitle(head.error)} />;
  // A new revision (saved here or elsewhere) starts the form again from the stored setting.
  return <SettingsForm key={head.data.settings.revision} gameId={gameId} settings={head.data.settings} />;
}
