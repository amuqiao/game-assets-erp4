import { describe, expect, test } from "vitest";
import { z } from "zod";
import { ConfigError, loadConfig, moduleVariable } from "../../src/config/config.ts";
import { isPublicHost, type NetworkInterfaces } from "../../src/config/lan-address.ts";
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

const v4 = (address: string, internal = false) =>
  ({ address, family: "IPv4", internal, netmask: "255.255.255.0", mac: "00:00:00:00:00:00", cidr: null }) as const;
const v6 = (address: string) =>
  ({
    address,
    family: "IPv6",
    internal: false,
    netmask: "ffff::",
    mac: "00:00:00:00:00:00",
    cidr: null,
    scopeid: 0,
  }) as const;

/** A laptop on Wi-Fi (en0) with a VPN tunnel (utun4) up: two private IPv4 addresses on different interfaces. */
const INTERFACES: NetworkInterfaces = {
  lo0: [v4("127.0.0.1", true)],
  en0: [v6("fe80::1"), v4("192.168.1.5")],
  utun4: [v4("10.1.250.8")],
  en7: [v4("169.254.3.3")],
  bridge0: [v4("192.168.2.1"), v4("192.168.3.1")],
};

function problems(
  env: Record<string, string | undefined>,
  modules = [] as Parameters<typeof loadConfig>[1],
  interfaces = INTERFACES,
): string[] {
  try {
    loadConfig(env, modules, interfaces);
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

  test("the public play host defaults to the play host and port; a written one is kept", () => {
    const platform = (env: Record<string, string>) => loadConfig({ ...VALID, ...env }, [], INTERFACES).platform;
    expect(platform({ ERP4_PLAY_HOST: "192.168.1.5" }).ERP4_PLAY_PUBLIC_HOST).toBe("192.168.1.5:5402");
    expect(platform({ ERP4_PLAY_HOST: "fd12::1" }).ERP4_PLAY_PUBLIC_HOST).toBe("[fd12::1]:5402");
    expect(
      platform({ ERP4_PLAY_HOST: "192.168.1.5", ERP4_PLAY_PUBLIC_HOST: "laptop.local:80" }).ERP4_PLAY_PUBLIC_HOST,
    ).toBe("laptop.local:80");
    expect(platform({}).ERP4_PLAY_PUBLIC_HOST).toBeUndefined();
  });

  test("ERP4_PLAY_HOST may name the interface, read at start-up: moving networks needs no edit (ADR-0029 §4)", () => {
    const platform = (interfaces: NetworkInterfaces) =>
      loadConfig({ ...VALID, ERP4_PLAY_HOST: "en0" }, [], interfaces).platform;
    expect(platform(INTERFACES)).toMatchObject({
      ERP4_PLAY_HOST: "192.168.1.5",
      ERP4_PLAY_PUBLIC_HOST: "192.168.1.5:5402",
    });
    // The same .env on another network: the interface now carries another address.
    expect(platform({ ...INTERFACES, en0: [v4("10.20.0.31")] })).toMatchObject({
      ERP4_PLAY_HOST: "10.20.0.31",
      ERP4_PLAY_PUBLIC_HOST: "10.20.0.31:5402",
    });
    const named = (name: string, interfaces = INTERFACES) =>
      problems({ ...VALID, ERP4_PLAY_HOST: name }, [], interfaces);
    const listed = "en0 192.168.1.5, utun4 10.1.250.8, bridge0 192.168.2.1, bridge0 192.168.3.1";
    expect(named("en9")).toEqual([
      `ERP4_PLAY_HOST names no network interface of this machine (interfaces with a private address: ${listed})`,
    ]);
    expect(named("en7")).toEqual([
      `ERP4_PLAY_HOST names interface en7, which has no private IPv4 address (interfaces with a private address: ${listed})`,
    ]);
    expect(named("bridge0")).toEqual([
      expect.stringMatching(/^ERP4_PLAY_HOST names interface bridge0, which has more than one/),
    ]);
    // Off the network: the interface is there with no private address; start-up fails instead of serving nothing.
    expect(named("en0", { en0: [v6("fe80::1")] })).toEqual([
      "ERP4_PLAY_HOST names interface en0, which has no private IPv4 address (interfaces with a private address: none)",
    ]);
  });

  test("the LAN listener binds a private address only (ADR-0029 §4)", () => {
    const lan = (host: string) => problems({ ...VALID, ERP4_PLAY_HOST: host });
    for (const ok of ["192.168.1.5", "10.0.0.7", "172.16.4.2", "172.31.255.1", "fd12:3456::1"])
      expect(lan(ok)).toEqual([]);
    expect(lan("0.0.0.0")).toEqual([expect.stringMatching(/^ERP4_PLAY_HOST must be a private address/)]);
    expect(lan("::")).toEqual([expect.stringMatching(/^ERP4_PLAY_HOST must be a private address/)]);
    expect(lan("::ffff:192.168.1.5")).toEqual(["ERP4_PLAY_HOST must not be an IPv4-mapped IPv6 address"]);
    expect(lan("::ffff:c0a8:105")).toEqual(["ERP4_PLAY_HOST must not be an IPv4-mapped IPv6 address"]);
    for (const refused of ["169.254.10.1", "fe80::1", "127.0.0.1", "8.8.8.8", "172.32.0.1"])
      expect(lan(refused)).toEqual([expect.stringMatching(/^ERP4_PLAY_HOST must be a private address/)]);
    expect(lan("my-laptop.local")).toEqual([expect.stringMatching(/^ERP4_PLAY_HOST names no network interface/)]);
  });

  test("the public play host carries its port", () => {
    const publicHost = (value: string) =>
      problems({ ...VALID, ERP4_PLAY_HOST: "192.168.1.5", ERP4_PLAY_PUBLIC_HOST: value });
    expect(publicHost("192.168.1.5:5402")).toEqual([]);
    expect(publicHost("Laptop.local:5402")).toEqual([]);
    expect(publicHost("[fd00::5]:5402")).toEqual([]);
    expect(publicHost("192.168.1.5")).toEqual([expect.stringMatching(/^ERP4_PLAY_PUBLIC_HOST must be host:port/)]);
    expect(publicHost("192.168.1.5:70000")).toEqual([
      expect.stringMatching(/^ERP4_PLAY_PUBLIC_HOST has a port outside/),
    ]);
    expect(isPublicHost("LAPTOP.local:5402", "laptop.LOCAL:5402")).toBe(true);
    expect(isPublicHost("laptop.local:5403", "laptop.local:5402")).toBe(false);
  });

  test("the OpenAI key is ERP4_OPENAI_API_KEY; the base URL is optional", () => {
    const { platform } = loadConfig({
      ...VALID,
      ERP4_OPENAI_API_KEY: "sk-test-not-real",
      ERP4_OPENAI_BASE_URL: "http://127.0.0.1:9/v1",
    });
    expect(platform.ERP4_OPENAI_API_KEY).toBe("sk-test-not-real");
    expect(platform.ERP4_OPENAI_BASE_URL).toBe("http://127.0.0.1:9/v1");
    expect(loadConfig(VALID).platform.ERP4_OPENAI_API_KEY).toBeUndefined();
    expect(problems({ ...VALID, ERP4_OPENAI_BASE_URL: "ftp://x" })).toEqual([
      expect.stringMatching(/^ERP4_OPENAI_BASE_URL is invalid/),
    ]);
  });

  test("the vendor's own OPENAI_API_KEY, which other tools on the machine use, is neither read nor reported (ADR-0039 §2)", () => {
    const loaded = loadConfig({ ...VALID, OPENAI_API_KEY: "sk-global-value" });
    expect(loaded.platform.ERP4_OPENAI_API_KEY).toBeUndefined();
    expect(Object.keys(loaded).sort()).toEqual(["modules", "platform"]);
  });

  test("OPENAI_CUSTOM_HEADERS refuses start-up without quoting it (ADR-0019 §2)", () => {
    const found = problems({ ...VALID, OPENAI_CUSTOM_HEADERS: "X-Secret: s3cr3t" });
    expect(found).toEqual([expect.stringMatching(/^OPENAI_CUSTOM_HEADERS is set/)]);
    expect(found.join("\n")).not.toContain("s3cr3t");
    expect(problems({ ...VALID, OPENAI_CUSTOM_HEADERS: "" })).toEqual([]);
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
