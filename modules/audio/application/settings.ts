// Each game's audio provider setting (ADR-0042 §7, ADR-0040 V3 / V4): one provider and default model per kind, read with
// its ETag, replaced with If-Match (revision +1, audited as AUDIO_SETTINGS_UPDATE), and frozen into a root's basis at
// admission (both pairs, since the root does not know its children's kind yet).
import { AppError, type Audit, checkIfMatch, etagOf, type Tx } from "@erp4/platform";
import type { z } from "zod";
import type { FrozenAudio } from "../contract/index.ts";
import type { AudioKindSetting, AudioProvider, AudioProviderOption, AudioSettings } from "../contract/schemas.ts";
import { hasModel, PROVIDERS } from "../domain/models.ts";
import type { KindSetting, SettingsRecord, SettingsStore } from "./ports.ts";

export interface SettingsDeps {
  readonly settings: SettingsStore;
  readonly audit: Audit;
  /** Whether the Gemini account is configured in this process (ERP4_GEMINI_API_KEY); the fake needs none. */
  readonly geminiConfigured: boolean;
  readonly now: () => Date;
}

export interface SettingsView {
  readonly view: z.output<typeof AudioSettings>;
  readonly etag: string;
}

export function isConfigured(deps: Pick<SettingsDeps, "geminiConfigured">, provider: AudioProvider): boolean {
  return provider === "FAKE" || deps.geminiConfigured;
}

function providerOptions(deps: Pick<SettingsDeps, "geminiConfigured">): z.output<typeof AudioProviderOption>[] {
  return PROVIDERS.map((p) => ({
    id: p.id,
    title: p.title,
    configured: isConfigured(deps, p.id),
    models: p.models.map((m) => ({ id: m.id, title: m.title })),
  }));
}

const etagFor = (gameId: string, revision: number) => etagOf("audio-settings", gameId, revision);

const kindView = (setting: KindSetting | undefined): z.output<typeof AudioKindSetting> => ({
  provider: setting?.provider ?? null,
  default_model: setting?.default_model ?? null,
});

function viewOf(deps: SettingsDeps, gameId: string, record: SettingsRecord | undefined): SettingsView {
  const revision = record?.revision ?? 0;
  return {
    view: {
      sfx: kindView(record?.sfx),
      music: kindView(record?.music),
      revision,
      providers: providerOptions(deps),
    },
    etag: etagFor(gameId, revision),
  };
}

export async function readSettings(tx: Tx, deps: SettingsDeps, gameId: string): Promise<SettingsView> {
  return viewOf(deps, gameId, await deps.settings.get(tx, gameId));
}

export interface SettingsBody {
  readonly sfx: KindSetting;
  readonly music: KindSetting;
}

function checkPair(deps: SettingsDeps, pair: KindSetting): void {
  if (!hasModel(pair.provider, pair.default_model))
    throw new AppError("AUDIO_MODEL_UNKNOWN", { detail: `${pair.provider} / ${pair.default_model}` });
  if (!isConfigured(deps, pair.provider))
    throw new AppError("AUDIO_PROVIDER_NOT_CONFIGURED", { detail: pair.provider });
}

export async function updateSettings(
  tx: Tx,
  deps: SettingsDeps,
  gameId: string,
  ifMatch: string | undefined,
  body: SettingsBody,
): Promise<SettingsView> {
  const current = await deps.settings.lockForWrite(tx, gameId);
  checkIfMatch(ifMatch, etagFor(gameId, current?.revision ?? 0));
  checkPair(deps, body.sfx);
  checkPair(deps, body.music);
  const next: SettingsRecord = {
    game_id: gameId,
    sfx: { provider: body.sfx.provider, default_model: body.sfx.default_model },
    music: { provider: body.music.provider, default_model: body.music.default_model },
    revision: (current?.revision ?? 0) + 1,
  };
  await deps.settings.save(tx, next, deps.now());
  const snapshot = (r: SettingsRecord) => ({ sfx: r.sfx, music: r.music, revision: r.revision });
  await deps.audit.record(tx, {
    object: { kind: "AUDIO_SETTINGS", id: gameId, name: "音频设置" },
    action: "AUDIO_SETTINGS_UPDATE",
    ...(current === undefined ? {} : { before: snapshot(current) }),
    after: snapshot(next),
  });
  return viewOf(deps, gameId, next);
}

/**
 * The two pairs to freeze into a root whose call closure reaches `audio.generate` (ADR-0042 §7): the game's setting;
 * AUDIO_PROVIDER_NOT_SET without one, AUDIO_PROVIDER_NOT_CONFIGURED when an account is missing here.
 */
export async function frozenProviders(tx: Tx, deps: SettingsDeps, gameId: string | null): Promise<FrozenAudio> {
  const record = gameId === null ? undefined : await deps.settings.get(tx, gameId);
  if (record === undefined) throw new AppError("AUDIO_PROVIDER_NOT_SET", { detail: gameId ?? "平台级 Job" });
  for (const pair of [record.sfx, record.music])
    if (!isConfigured(deps, pair.provider))
      throw new AppError("AUDIO_PROVIDER_NOT_CONFIGURED", { detail: pair.provider });
  return {
    sfx: { provider: record.sfx.provider, model: record.sfx.default_model },
    music: { provider: record.music.provider, model: record.music.default_model },
  };
}
