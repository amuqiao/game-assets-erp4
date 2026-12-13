// Each game's audio provider setting (ADR-0042 §7, ADR-0040 V3 / V4): one provider and default model per type (SFX, MUSIC,
// VOICE), read with its ETag, replaced with If-Match (revision +1, audited as AUDIO_SETTINGS_UPDATE), and frozen into a
// root's basis at admission (all three pairs, since the root does not know its children's type yet; a pair may be empty).
import { AppError, type Audit, checkIfMatch, etagOf, type Tx } from "@erp4/platform";
import type { z } from "zod";
import type { FrozenAudio, FrozenAudioProvider } from "../contract/index.ts";
import type {
  AudioModelInfo,
  AudioProvider,
  AudioProviderOption,
  AudioSettings,
  AudioType,
  AudioTypeSetting,
} from "../contract/schemas.ts";
import { hasModel, PROVIDERS, servesType } from "../domain/models.ts";
import type { SettingsRecord, SettingsStore, TypeSetting } from "./ports.ts";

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

/** The capability dictionary's projection (V3 `models`): what the generation form renders by. */
function modelInfos(): z.output<typeof AudioModelInfo>[] {
  return PROVIDERS.flatMap((p) =>
    p.models.map((m) => ({ id: m.id, title: m.title, capabilities: structuredClone(m.capabilities) })),
  );
}

const etagFor = (gameId: string, revision: number) => etagOf("audio-settings", gameId, revision);

const typeView = (setting: TypeSetting | null | undefined): z.output<typeof AudioTypeSetting> => ({
  provider: setting?.provider ?? null,
  default_model: setting?.default_model ?? null,
});

function viewOf(deps: SettingsDeps, gameId: string, record: SettingsRecord | undefined): SettingsView {
  const revision = record?.revision ?? 0;
  return {
    view: {
      sfx: typeView(record?.sfx),
      music: typeView(record?.music),
      voice: typeView(record?.voice),
      revision,
      providers: providerOptions(deps),
      models: modelInfos(),
    },
    etag: etagFor(gameId, revision),
  };
}

export async function readSettings(tx: Tx, deps: SettingsDeps, gameId: string): Promise<SettingsView> {
  return viewOf(deps, gameId, await deps.settings.get(tx, gameId));
}

/** The body of V4: a pair is `{ provider, default_model }` or both null. */
export interface SettingsBody {
  readonly sfx: z.output<typeof AudioTypeSetting>;
  readonly music: z.output<typeof AudioTypeSetting>;
  readonly voice: z.output<typeof AudioTypeSetting>;
}

function checkPair(deps: SettingsDeps, type: AudioType, pair: z.output<typeof AudioTypeSetting>): TypeSetting | null {
  if (pair.provider === null || pair.default_model === null) {
    if (pair.provider !== pair.default_model)
      throw new AppError("AUDIO_MODEL_UNKNOWN", { detail: `${type}：供应商与默认模型须同时给出或同时为空` });
    return null;
  }
  if (!hasModel(pair.provider, pair.default_model))
    throw new AppError("AUDIO_MODEL_UNKNOWN", { detail: `${pair.provider} / ${pair.default_model}` });
  if (!isConfigured(deps, pair.provider))
    throw new AppError("AUDIO_PROVIDER_NOT_CONFIGURED", { detail: pair.provider });
  if (!servesType(pair.provider, pair.default_model, type))
    throw new AppError("AUDIO_MODEL_UNSUPPORTED", { detail: `模型 ${pair.default_model} 不服务类型 ${type}` });
  return { provider: pair.provider, default_model: pair.default_model };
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
  const next: SettingsRecord = {
    game_id: gameId,
    sfx: checkPair(deps, "SFX", body.sfx),
    music: checkPair(deps, "MUSIC", body.music),
    voice: checkPair(deps, "VOICE", body.voice),
    revision: (current?.revision ?? 0) + 1,
  };
  await deps.settings.save(tx, next, deps.now());
  const snapshot = (r: SettingsRecord) => ({ sfx: r.sfx, music: r.music, voice: r.voice, revision: r.revision });
  await deps.audit.record(tx, {
    object: { kind: "AUDIO_SETTINGS", id: gameId, name: "音频设置" },
    action: "AUDIO_SETTINGS_UPDATE",
    ...(current === undefined ? {} : { before: snapshot(current) }),
    after: snapshot(next),
  });
  return viewOf(deps, gameId, next);
}

const frozenPair = (deps: SettingsDeps, pair: TypeSetting | null): FrozenAudioProvider | null => {
  if (pair === null) return null;
  if (!isConfigured(deps, pair.provider))
    throw new AppError("AUDIO_PROVIDER_NOT_CONFIGURED", { detail: pair.provider });
  return { provider: pair.provider, model: pair.default_model };
};

/**
 * The three pairs to freeze into a root whose call closure reaches `audio.generate` (ADR-0042 §7): the game's setting;
 * AUDIO_PROVIDER_NOT_SET without one, AUDIO_PROVIDER_NOT_CONFIGURED when a set pair's account is missing here. A pair
 * left empty stays empty: only a request of that type is refused (`audio.generate`'s admission).
 */
export async function frozenProviders(tx: Tx, deps: SettingsDeps, gameId: string | null): Promise<FrozenAudio> {
  const record = gameId === null ? undefined : await deps.settings.get(tx, gameId);
  if (record === undefined) throw new AppError("AUDIO_PROVIDER_NOT_SET", { detail: gameId ?? "平台级 Job" });
  return {
    sfx: frozenPair(deps, record.sfx),
    music: frozenPair(deps, record.music),
    voice: frozenPair(deps, record.voice),
  };
}
