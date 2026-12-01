// The text setting use cases (ADR-0019 §12) over an in-memory store: unset until saved (revision 0), If-Match, the
// model checked against the provider, OPENAI refused without an account, revision +1 and the audit record; the
// provider frozen at admission (TEXT_PROVIDER_NOT_SET / NOT_CONFIGURED / MODEL_UNKNOWN).
import { AppError, type Audit, type AuditEntry, type Tx } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import type { SettingsRecord, SettingsStore } from "../../application/ports.ts";
import { frozenProvider, readSettings, type SettingsDeps, updateSettings } from "../../application/settings.ts";

const tx = {} as Tx;

function setup(openaiConfigured: boolean) {
  const rows = new Map<string, SettingsRecord>();
  const audits: AuditEntry[] = [];
  const store: SettingsStore = {
    get: async (_tx, gameId) => rows.get(gameId),
    lockForWrite: async (_tx, gameId) => rows.get(gameId),
    save: async (_tx, record) => {
      rows.set(record.game_id, record);
    },
  };
  const audit = { record: async (_tx: Tx, entry: AuditEntry) => void audits.push(entry) } as unknown as Audit;
  const deps: SettingsDeps = { settings: store, audit, openaiConfigured, now: () => new Date(0) };
  return { deps, rows, audits };
}

const codeOf = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  return null;
};

test("unset: provider and model null, revision 0, options with configured flags", async () => {
  const { deps } = setup(false);
  const { view, etag } = await readSettings(tx, deps, "g");
  expect(view).toMatchObject({ provider: null, default_model: null, revision: 0 });
  expect(view.providers.map((p) => [p.id, p.configured])).toEqual([
    ["OPENAI", false],
    ["FAKE", true],
  ]);
  expect(etag).toMatch(/^"/);
});

test("saving: If-Match required, revision +1, audited before / after", async () => {
  const { deps, audits } = setup(true);
  const first = await readSettings(tx, deps, "g");
  expect(
    await codeOf(updateSettings(tx, deps, "g", undefined, { provider: "FAKE", default_model: "fake-schema" })),
  ).toBe("PRECONDITION_REQUIRED");
  const saved = await updateSettings(tx, deps, "g", first.etag, { provider: "FAKE", default_model: "fake-schema" });
  expect(saved.view).toMatchObject({ provider: "FAKE", default_model: "fake-schema", revision: 1 });
  expect(saved.etag).not.toBe(first.etag);
  expect(
    await codeOf(updateSettings(tx, deps, "g", first.etag, { provider: "OPENAI", default_model: "gpt-6-luna" })),
  ).toBe("PRECONDITION_FAILED");
  const again = await updateSettings(tx, deps, "g", saved.etag, { provider: "OPENAI", default_model: "gpt-6-luna" });
  expect(again.view.revision).toBe(2);
  expect(audits.map((a) => [a.action, a.object.kind, a.before, a.after])).toEqual([
    [
      "TEXT_SETTINGS_UPDATE",
      "TEXT_SETTINGS",
      undefined,
      { provider: "FAKE", default_model: "fake-schema", revision: 1 },
    ],
    [
      "TEXT_SETTINGS_UPDATE",
      "TEXT_SETTINGS",
      { provider: "FAKE", default_model: "fake-schema", revision: 1 },
      { provider: "OPENAI", default_model: "gpt-6-luna", revision: 2 },
    ],
  ]);
});

test("a model of another provider is unknown; OPENAI without an account is not configured", async () => {
  const { deps } = setup(false);
  const { etag } = await readSettings(tx, deps, "g");
  expect(await codeOf(updateSettings(tx, deps, "g", etag, { provider: "FAKE", default_model: "gpt-6-luna" }))).toBe(
    "TEXT_MODEL_UNKNOWN",
  );
  expect(await codeOf(updateSettings(tx, deps, "g", etag, { provider: "OPENAI", default_model: "gpt-6-luna" }))).toBe(
    "TEXT_PROVIDER_NOT_CONFIGURED",
  );
});

describe("frozen at admission", () => {
  test("the setting, or TEXT_PROVIDER_NOT_SET / NOT_CONFIGURED / MODEL_UNKNOWN", async () => {
    const { deps, rows } = setup(false);
    expect(await codeOf(frozenProvider(tx, deps, "g"))).toBe("TEXT_PROVIDER_NOT_SET");
    expect(await codeOf(frozenProvider(tx, deps, null))).toBe("TEXT_PROVIDER_NOT_SET");
    rows.set("g", { game_id: "g", provider: "FAKE", default_model: "fake-schema", revision: 1 });
    expect(await frozenProvider(tx, deps, "g")).toEqual({ provider: "FAKE", model: "fake-schema" });
    rows.set("g", { game_id: "g", provider: "OPENAI", default_model: "gpt-6-luna", revision: 2 });
    expect(await codeOf(frozenProvider(tx, deps, "g"))).toBe("TEXT_PROVIDER_NOT_CONFIGURED");
    rows.set("g", { game_id: "g", provider: "FAKE", default_model: "retired", revision: 3 });
    expect(await codeOf(frozenProvider(tx, deps, "g"))).toBe("TEXT_MODEL_UNKNOWN");
  });
});
