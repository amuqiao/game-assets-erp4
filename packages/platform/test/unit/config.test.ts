import { describe, expect, test } from "vitest";
import { z } from "zod";
import { ConfigError, loadConfig, moduleVariable } from "../../src/config/config.ts";
import { integerFromText } from "../../src/shared/preprocess.ts";

const VALID = {
  ERP4_DATABASE_URL: "postgres://erp4:erp4@127.0.0.1:5410/erp4",
  ERP4_S3_ENDPOINT: "http://127.0.0.1:5411",
  ERP4_S3_REGION: "us-east-1",
  ERP4_S3_FORCE_PATH_STYLE: "true",
  ERP4_S3_BUCKET: "erp4",
  ERP4_S3_ACCESS_KEY_ID: "erp4",
  ERP4_S3_SECRET_ACCESS_KEY: "super-secret-value",
  ERP4_WEB_PORT: "5400",
  ERP4_API_HOST: "127.0.0.1",
  ERP4_API_PORT: "5401",
  ERP4_API_URL: "http://127.0.0.1:5401",
  ERP4_PLAY_HOST: "",
  ERP4_PLAY_PORT: "5402",
  ERP4_PLAY_PUBLIC_HOST: "",
  ERP4_DEV_ENDPOINTS: "false",
  ERP4_LOG_LEVEL: "info",
};

function problems(env: Record<string, string | undefined>, modules = [] as Parameters<typeof loadConfig>[1]): string[] {
  try {
    loadConfig(env, modules);
  } catch (error) {
    if (error instanceof ConfigError) return [...error.problems];
    throw error;
  }
  return [];
}

describe("loadConfig", () => {
  test("parses typed values from the .env.example variables; empty means unset; defaults apply", () => {
    const { platform } = loadConfig(VALID);
    expect(platform).toMatchObject({
      ERP4_API_PORT: 5401,
      ERP4_S3_FORCE_PATH_STYLE: true,
      ERP4_DEV_ENDPOINTS: false,
      ERP4_DATABASE_POOL_MAX: 10,
      ERP4_LOG_LEVEL: "info",
      ERP4_LOG_PRETTY: false,
    });
    expect(platform.ERP4_PLAY_HOST).toBeUndefined();
  });

  test("the .env.example file itself is a valid configuration", async () => {
    const { readFileSync } = await import("node:fs");
    const text = readFileSync(new URL("../../../../.env.example", import.meta.url), "utf8");
    const env = Object.fromEntries(
      text
        .split("\n")
        .filter((line) => /^ERP4_[A-Z0-9_]+=/.test(line))
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    );
    expect(() => loadConfig(env)).not.toThrow();
  });

  test("reports every missing, invalid and unknown variable at once, never the values", () => {
    const found = problems({
      ...VALID,
      ERP4_DATABASE_URL: undefined,
      ERP4_API_PORT: "70000",
      ERP4_S3_FORCE_PATH_STYLE: "yes",
      ERP4_S3_SECRET_ACCESS_KEY: "",
      ERP4_LOG_LEVELL: "debug",
      ERP4_OLD_THING: "1",
      OTHER_VARIABLE: "ignored",
    });
    expect(found).toEqual([
      "ERP4_DATABASE_URL is required",
      expect.stringMatching(/^ERP4_S3_FORCE_PATH_STYLE is invalid/),
      "ERP4_S3_SECRET_ACCESS_KEY is required",
      expect.stringMatching(/^ERP4_API_PORT is invalid/),
      "ERP4_LOG_LEVELL is not a known variable",
      "ERP4_OLD_THING is not a known variable",
    ]);
    expect(found.join("\n")).not.toContain("70000");
  });

  test("turning the LAN play listener on requires its public host", () => {
    expect(problems({ ...VALID, ERP4_PLAY_HOST: "192.168.1.5" })).toEqual([
      "ERP4_PLAY_PUBLIC_HOST is required when ERP4_PLAY_HOST turns the LAN play listener on",
    ]);
    expect(problems({ ...VALID, ERP4_PLAY_HOST: "192.168.1.5", ERP4_PLAY_PUBLIC_HOST: "192.168.1.5:5402" })).toEqual(
      [],
    );
  });

  test("module settings come from ERP4_<MODULE>_<KEY> and count as known variables", () => {
    const settings = z.strictObject({
      blob_retention_days: z.preprocess(integerFromText, z.int().min(1)).default(30),
      label: z.string(),
    });
    expect(moduleVariable("items", "blob_retention_days")).toBe("ERP4_ITEMS_BLOB_RETENTION_DAYS");
    const loaded = loadConfig({ ...VALID, ERP4_ITEMS_LABEL: "x" }, [{ name: "items", settings }]);
    expect(loaded.modules.items).toEqual({ blob_retention_days: 30, label: "x" });
    expect(problems({ ...VALID, ERP4_ITEMS_BLOB_RETENTION_DAYS: "0" }, [{ name: "items", settings }])).toEqual([
      expect.stringMatching(/^ERP4_ITEMS_BLOB_RETENTION_DAYS is invalid/),
      "ERP4_ITEMS_LABEL is required",
    ]);
  });

  test("ConfigError lists the problems in its message", () => {
    expect(() => loadConfig({})).toThrow(/Invalid configuration \(\d+\):\n {2}- ERP4_DATABASE_URL is required/);
  });
});
