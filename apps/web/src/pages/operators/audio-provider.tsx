// 算子 ▸ 音频供应商 (ADR-0042 §7, ADR-0040 V3 / V4): one pair of provider and default model per kind (音效、音乐), under one
// `ETag` and saved together (a root Job freezes both, since it does not know the kind of its children yet). Not the
// single-pair `ProviderSettingsForm`: two pairs, one save. The key itself never reaches the workbench; a provider
// without one says which environment variable the api reads.
import { Alert, App, Button, Descriptions, Flex, Select, Skeleton, Typography } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import {
  type AudioProvider,
  type AudioSettings,
  useAudioSettings,
  useUpdateAudioSettings,
} from "../../api/queries/audio.ts";
import { isStaleSettings } from "../../api/queries/images.ts";
import { StatusTag } from "../../components/status-tag.tsx";

/** The environment variable holding each provider's key (ADR-0042 §7), null for one needing none. */
const AUDIO_KEY_VARIABLE: Readonly<Record<AudioProvider, string | null>> = {
  GEMINI: "ERP4_GEMINI_API_KEY",
  FAKE: null,
};

const KINDS = [
  { kind: "sfx", title: "音效" },
  { kind: "music", title: "音乐" },
] as const;
type Kind = (typeof KINDS)[number]["kind"];
type Pair = { provider: AudioProvider | null; model: string | null };

const pairOf = (settings: AudioSettings, kind: Kind): Pair => ({
  provider: settings[kind].provider,
  model: settings[kind].default_model,
});

function AudioProviderForm({ gameId, settings }: { readonly gameId: string; readonly settings: AudioSettings }) {
  const { message } = App.useApp();
  const update = useUpdateAudioSettings(gameId);
  const [pairs, setPairs] = useState<Record<Kind, Pair>>({
    sfx: pairOf(settings, "sfx"),
    music: pairOf(settings, "music"),
  });
  const optionOf = (provider: AudioProvider | null) => settings.providers.find((p) => p.id === provider);
  const changed = KINDS.some(({ kind }) => {
    const stored = pairOf(settings, kind);
    return pairs[kind].provider !== stored.provider || pairs[kind].model !== stored.model;
  });
  const missing = KINDS.flatMap(({ kind }) => {
    const option = optionOf(pairs[kind].provider);
    return option !== undefined && !option.configured ? [option] : [];
  });
  const complete = KINDS.every(({ kind }) => pairs[kind].provider !== null && pairs[kind].model !== null);
  const save = () => {
    const { sfx, music } = pairs;
    if (sfx.provider === null || sfx.model === null || music.provider === null || music.model === null) return;
    update.mutate(
      {
        sfx: { provider: sfx.provider, default_model: sfx.model },
        music: { provider: music.provider, default_model: music.model },
      },
      {
        onSuccess: () => void message.success("已保存音频设置"),
        onError: (error) =>
          isStaleSettings(error)
            ? void message.warning("音频设置刚被别处修改，已刷新为最新值，请重新确认")
            : void message.error(errorTitle(error)),
      },
    );
  };
  const titleOf = (provider: AudioProvider | null, model: string | null) =>
    optionOf(provider)?.models.find((m) => m.id === model)?.title ?? model ?? "—";
  return (
    <Flex vertical gap="middle">
      <Descriptions
        size="small"
        column={2}
        items={KINDS.map(({ kind, title }) => ({
          key: kind,
          label: `${title}当前`,
          children:
            settings[kind].provider === null ? (
              <Typography.Text type="warning">未设置</Typography.Text>
            ) : (
              `${optionOf(settings[kind].provider)?.title ?? settings[kind].provider} / ${titleOf(settings[kind].provider, settings[kind].default_model)}`
            ),
        }))}
      />
      {settings.sfx.provider === null || settings.music.provider === null ? (
        <Alert
          type="info"
          showIcon
          title="音效与音乐的供应商都设好后，会生成音频的 Job 才能提交（不会悄悄改用假供应商）；两对一起保存"
        />
      ) : null}
      {KINDS.map(({ kind, title }) => {
        const pair = pairs[kind];
        const option = optionOf(pair.provider);
        return (
          <Flex key={kind} gap="small" align="center" wrap role="group" aria-label={title}>
            <Typography.Text style={{ minWidth: 40 }}>{title}</Typography.Text>
            <Select<AudioProvider>
              aria-label={`${title}供应商`}
              placeholder="选择供应商"
              style={{ minWidth: 200 }}
              value={pair.provider}
              options={settings.providers.map((p) => ({
                value: p.id,
                title: p.title,
                label: (
                  <Flex gap={6} align="center">
                    {p.title}
                    {p.configured ? null : (
                      <StatusTag tone={{ kind: "attention", color: "warning" }}>密钥未配置</StatusTag>
                    )}
                  </Flex>
                ),
              }))}
              onChange={(next) =>
                setPairs({
                  ...pairs,
                  [kind]: {
                    provider: next,
                    model: settings.providers.find((p) => p.id === next)?.models[0]?.id ?? null,
                  },
                })
              }
            />
            <Select<string>
              aria-label={`${title}默认模型`}
              placeholder="选择默认模型"
              style={{ minWidth: 200 }}
              value={pair.model}
              disabled={option === undefined}
              options={(option?.models ?? []).map((m) => ({ value: m.id, label: m.title }))}
              onChange={(next) => setPairs({ ...pairs, [kind]: { ...pair, model: next } })}
            />
          </Flex>
        );
      })}
      <Flex>
        <Button
          type="primary"
          disabled={!changed || missing.length > 0 || !complete}
          loading={update.isPending}
          onClick={save}
        >
          保存
        </Button>
      </Flex>
      {[...new Set(missing)].map((option) => (
        <Alert
          key={option.id}
          type="warning"
          showIcon
          title={`「${option.title}」的密钥未配置`}
          description={
            AUDIO_KEY_VARIABLE[option.id] === null
              ? "api 没有读到这个供应商需要的密钥。"
              : `需要在环境里设置 ${AUDIO_KEY_VARIABLE[option.id]}（写进 .env 后重启 api 与 worker）。工作台不显示、也不保存密钥本身。`
          }
        />
      ))}
    </Flex>
  );
}

export function AudioProviderSection({ gameId }: { readonly gameId: string }) {
  const head = useAudioSettings(gameId);
  if (head.isPending) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (head.isError) return <Alert type="error" showIcon title={errorTitle(head.error)} />;
  // A new revision (saved here or elsewhere) starts the form again from the stored setting.
  return <AudioProviderForm key={head.data.settings.revision} gameId={gameId} settings={head.data.settings} />;
}
