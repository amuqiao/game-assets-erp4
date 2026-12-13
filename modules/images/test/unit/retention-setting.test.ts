// The module setting `evidence_retention_days` (`ERP4_IMAGES_EVIDENCE_RETENTION_DAYS`): not set keeps evidence for ever; a positive integer is
// the number of days; anything else stops start-up (user 2026-12-13, ADR-0018 §4).
import { ConfigError, loadConfig } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import { ImagesSettings } from "../../module.ts";

const BASE = {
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
  ERP4_PLAY_PORT: "5402",
  ERP4_DEV_ENDPOINTS: "false",
  ERP4_LOG_LEVEL: "info",
};
const modules = [{ name: "images", settings: ImagesSettings }];
const load = (value: string | undefined) =>
  loadConfig(value === undefined ? BASE : { ...BASE, ERP4_IMAGES_EVIDENCE_RETENTION_DAYS: value }, modules, {}).modules
    .images as {
    evidence_retention_days?: number;
  };

describe("evidence_retention_days", () => {
  test("unset or empty means no retention limit", () => {
    expect(load(undefined).evidence_retention_days).toBeUndefined();
    expect(load("").evidence_retention_days).toBeUndefined();
  });

  test("a positive integer is the number of days", () => {
    expect(load("30").evidence_retention_days).toBe(30);
  });

  test.each(["0", "-3", "1.5", "abc"])("%s is refused at start-up", (value) => {
    expect(() => load(value)).toThrow(ConfigError);
  });
});
