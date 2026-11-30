// Each game's text provider setting (ADR-0042 §6, ADR-0040 X1 / X2): read with its ETag, replaced with If-Match
// (revision +1, audited as TEXT_SETTINGS_UPDATE), and frozen into a root's basis at admission. Same rules as the image
// setting (ADR-0019 §1–§2), its own resource (ADR-0042 待讨论 2: two endpoints, one page section each).
import { AppError, type Audit, checkIfMatch, etagOf, type Tx } from "@erp4/platform";
import type { z } from "zod";
import type { FrozenTextProvider } from "../contract/index.ts";
import type { TextProviderOption, TextSettings } from "../contract/schemas.ts";
import { TEXT_PROVIDER_ENTRIES, type TextProviderId, textModel } from "../domain/models.ts";
import type { SettingsRecord, SettingsStore } from "./ports.ts";

export interface SettingsDeps {
  readonly settings: SettingsStore;
  readonly audit: Audit;
  /** Whether the OpenAI account is configured in this process (ERP4_OPENAI_API_KEY); the fake needs none. */
  readonly openaiConfigured: boolean;
  readonly now: () => Date;
}

export interface SettingsView {
  readonly view: z.output<typeof TextSettings>;
  readonly etag: string;
}

export function isConfigured(deps: Pick<SettingsDeps, "openaiConfigured">, provider: TextProviderId): boolean {
  return provider === "FAKE" || deps.openaiConfigured;
}

function providerOptions(deps: Pick<SettingsDeps, "openaiConfigured">): z.output<typeof TextProviderOption>[] {
  return TEXT_PROVIDER_ENTRIES.map((p) => ({
    id: p.id,
    title: p.title,
    configured: isConfigured(deps, p.id),
    models: p.models.map((m) => ({ id: m.id, title: m.title })),
  }));
}

const etagFor = (gameId: string, revision: number) => etagOf("text-settings", gameId, revision);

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
  body: { readonly provider: TextProviderId; readonly default_model: string },
): Promise<SettingsView> {
  const current = await deps.settings.lockForWrite(tx, gameId);
  checkIfMatch(ifMatch, etagFor(gameId, current?.revision ?? 0));
  if (textModel(body.provider, body.default_model) === undefined)
    throw new AppError("TEXT_MODEL_UNKNOWN", { detail: `${body.provider} / ${body.default_model}` });
  if (!isConfigured(deps, body.provider)) throw new AppError("TEXT_PROVIDER_NOT_CONFIGURED", { detail: body.provider });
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
    object: { kind: "TEXT_SETTINGS", id: gameId, name: "文本模型设置" },
    action: "TEXT_SETTINGS_UPDATE",
    ...(current === undefined ? {} : { before: snapshot(current) }),
    after: snapshot(next),
  });
  return viewOf(deps, gameId, next);
}

/**
 * The provider and model to freeze into a root whose call closure reaches `texts.generate` (ADR-0042 §2): the game's
 * setting; TEXT_PROVIDER_NOT_SET without one, TEXT_PROVIDER_NOT_CONFIGURED when its account is missing here,
 * TEXT_MODEL_UNKNOWN when the stored model left the dictionary.
 */
export async function frozenProvider(tx: Tx, deps: SettingsDeps, gameId: string | null): Promise<FrozenTextProvider> {
  const record = gameId === null ? undefined : await deps.settings.get(tx, gameId);
  if (record === undefined) throw new AppError("TEXT_PROVIDER_NOT_SET", { detail: gameId ?? "平台级 Job" });
  if (!isConfigured(deps, record.provider))
    throw new AppError("TEXT_PROVIDER_NOT_CONFIGURED", { detail: record.provider });
  if (textModel(record.provider, record.default_model) === undefined)
    throw new AppError("TEXT_MODEL_UNKNOWN", { detail: `${record.provider} / ${record.default_model}` });
  return { provider: record.provider, model: record.default_model };
}
