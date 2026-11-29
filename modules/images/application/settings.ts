// Each game's image provider setting (ADR-0019 §1–§2, ADR-0040 M3 / M4): read with its ETag, replaced with If-Match
// (revision +1, audited as IMAGE_SETTINGS_UPDATE), and frozen into a root's basis at admission.
import { AppError, type Audit, checkIfMatch, etagOf, type Tx } from "@erp4/platform";
import type { z } from "zod";
import type { FrozenImageProvider } from "../contract/index.ts";
import type { ImageProviderOption, ImageSettings } from "../contract/schemas.ts";
import { hasModel, PROVIDERS, type ProviderId } from "../domain/models.ts";
import type { SettingsRecord, SettingsStore } from "./ports.ts";

export interface SettingsDeps {
  readonly settings: SettingsStore;
  readonly audit: Audit;
  /** Whether the OpenAI account is configured in this process (ERP4_OPENAI_API_KEY); the fake needs none. */
  readonly openaiConfigured: boolean;
  readonly now: () => Date;
}

export interface SettingsView {
  readonly view: z.output<typeof ImageSettings>;
  readonly etag: string;
}

export function isConfigured(deps: Pick<SettingsDeps, "openaiConfigured">, provider: ProviderId): boolean {
  return provider === "FAKE" || deps.openaiConfigured;
}

function providerOptions(deps: Pick<SettingsDeps, "openaiConfigured">): z.output<typeof ImageProviderOption>[] {
  return PROVIDERS.map((p) => ({
    id: p.id,
    title: p.title,
    configured: isConfigured(deps, p.id),
    models: p.models.map((m) => ({ id: m.id, title: m.title })),
  }));
}

const etagFor = (gameId: string, revision: number) => etagOf("image-settings", gameId, revision);

function viewOf(deps: SettingsDeps, gameId: string, record: SettingsRecord | undefined): SettingsView {
  const revision = record?.revision ?? 0;
  return {
    view: {
      provider: record?.provider ?? null,
      default_model: record?.default_model ?? null,
      revision,
      providers: providerOptions(deps),
    },
    etag: etagFor(gameId, revision),
  };
}

export async function readSettings(tx: Tx, deps: SettingsDeps, gameId: string): Promise<SettingsView> {
  return viewOf(deps, gameId, await deps.settings.get(tx, gameId));
}

export async function updateSettings(
  tx: Tx,
  deps: SettingsDeps,
  gameId: string,
  ifMatch: string | undefined,
  body: { readonly provider: ProviderId; readonly default_model: string },
): Promise<SettingsView> {
  const current = await deps.settings.lockForWrite(tx, gameId);
  checkIfMatch(ifMatch, etagFor(gameId, current?.revision ?? 0));
  if (!hasModel(body.provider, body.default_model))
    throw new AppError("IMAGE_MODEL_UNKNOWN", { detail: `${body.provider} / ${body.default_model}` });
  if (!isConfigured(deps, body.provider))
    throw new AppError("IMAGE_PROVIDER_NOT_CONFIGURED", { detail: body.provider });
  const next: SettingsRecord = {
    game_id: gameId,
    provider: body.provider,
    default_model: body.default_model,
    revision: (current?.revision ?? 0) + 1,
  };
  await deps.settings.save(tx, next, deps.now());
  const snapshot = (r: SettingsRecord) => ({
    provider: r.provider,
    default_model: r.default_model,
    revision: r.revision,
  });
  await deps.audit.record(tx, {
    object: { kind: "IMAGE_SETTINGS", id: gameId, name: "生图设置" },
    action: "IMAGE_SETTINGS_UPDATE",
    ...(current === undefined ? {} : { before: snapshot(current) }),
    after: snapshot(next),
  });
  return viewOf(deps, gameId, next);
}

/**
 * The provider and model to freeze into a root whose call closure reaches `images.generate` (ADR-0019 §1): the game's
 * setting; IMAGE_PROVIDER_NOT_SET without one, IMAGE_PROVIDER_NOT_CONFIGURED when its account is missing here.
 */
export async function frozenProvider(tx: Tx, deps: SettingsDeps, gameId: string | null): Promise<FrozenImageProvider> {
  const record = gameId === null ? undefined : await deps.settings.get(tx, gameId);
  if (record === undefined) throw new AppError("IMAGE_PROVIDER_NOT_SET", { detail: gameId ?? "平台级 Job" });
  if (!isConfigured(deps, record.provider))
    throw new AppError("IMAGE_PROVIDER_NOT_CONFIGURED", { detail: record.provider });
  return { provider: record.provider, model: record.default_model };
}
