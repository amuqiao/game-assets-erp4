// Boundary rules only (ADR-0003 §3, ADR-0028 §1); code style belongs to Biome and review. Keep it about 100 lines.
// Each rule forbids `from` → `to` (string or array = `{ path }`); `$1` in `to` is the group captured by `from`.
const WS = ["^(apps|packages|modules|games)/", "^tooling/"];
const MOD_PUBLIC = "^modules/[^/]+/(contract/|index\\.ts$)";
const GAME_SERVER = "^games/([^/]+)/(module\\.ts$|src/server/)";
const GAME_OWN = "^games/$1/(module\\.ts$|src/(shared|server)/)";
const GAME_CLIENT = "^games/[^/]+/(src/shared|player)/";
const STUDIO_CLIENT = "^games/([^/]+)/studios/([^/]+)/src/";
const SDK = "^packages/sdk/";
// `erp4 png` and its test: the only CLI code allowed to use @erp4/sdk/png (ADR-0038 §3).
const CLI_PNG = "^apps/cli/(src/png/|test/unit/png(-handoff)?\\.test\\.ts$)";
// `erp4 audio` and its test: the only CLI code allowed to use @erp4/sdk/audio (ADR-0038 §3).
const CLI_AUDIO = "^apps/cli/(src/audio/|test/unit/audio\\.test\\.ts$)";
// `erp4 dev new-game` derives a new game's names like the platform does, only through @erp4/sdk/naming.
const CLI_NAMING = "^apps/cli/src/new-game\\.ts$";
// `erp4 dev seed`'s one manifest and its test: the only CLI code that may reach the games' `seed.ts` and `@erp4/sdk/seed`
// (ADR-0038 §4).
const CLI_SEEDS = "^apps/cli/(src/seed\\.ts$|test/unit/seed\\.test\\.ts$)";
const CONFIG = "^(apps|packages|modules|games)/[^/]+/[^/]+\\.config\\.ts$";
const asMatch = (m) => (typeof m === "string" || Array.isArray(m) ? { path: m } : m);
const rule = (name, from, to) => ({ name, severity: "error", from: asMatch(from), to: asMatch(to) });
// Layers inside a module: interface → application → domain; infrastructure implements application's ports.
const OUTER_LAYERS = {
  contract: "domain|application|infrastructure|interface",
  domain: "application|infrastructure|interface",
  application: "infrastructure|interface",
  infrastructure: "interface",
};
const layerRules = Object.entries(OUTER_LAYERS).map(([layer, outer]) =>
  rule(`${layer}-direction`, `^modules/([^/]+)/${layer}/`, [`^modules/$1/(${outer})/`, "^modules/$1/module\\.ts$"]),
);

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    // Workspace: one-way, resolvable, declared in package.json, crossing packages only by name and exports.
    rule("no-circular", {}, { circular: true }),
    rule("not-to-unresolvable", {}, { couldNotResolve: true }),
    rule("no-undeclared-dependency", { pathNot: "/test/" }, { dependencyTypes: ["npm-no-pkg", "npm-unknown"] }),
    // A package's own test-runner config (e.g. apps/web/vitest.config.ts) is build tooling, not runtime code: it may
    // share the repository's test settings in tooling/.
    rule(
      "no-cross-package-relative-import",
      { path: "^((apps|packages|modules|games)/[^/]+|tooling)/", pathNot: CONFIG },
      {
        dependencyTypes: ["local"],
        pathNot: "^$1/",
      },
    ),
    rule("no-runtime-to-tests", { pathNot: ["/test/", "^packages/testkit/"] }, ["/test/", "^packages/testkit/"]),
    rule("platform-knows-no-business", "^packages/(platform|jobs|sdk|api-types)/", "^(apps|modules|games)/"),

    // Modules: others only via contract; module.ts only for apps/server/host; migrations/ (tables) is not scanned.
    rule("module-via-contract", "^modules/([^/]+)/", { path: "^modules/", pathNot: ["^modules/$1/", MOD_PUBLIC] }),
    rule(
      "module-public-entries",
      { path: WS, pathNot: ["^modules/", "^apps/server/host/"] },
      { path: "^modules/", pathNot: MOD_PUBLIC },
    ),
    rule("host-module-entries", "^apps/server/host/", {
      path: "^modules/",
      pathNot: [MOD_PUBLIC, "^modules/[^/]+/module\\.ts$"],
    }),
    // Tables are for migrations only (not scanned): `audit.records` is the platform's, and modules/audit reaches it
    // through the platform's port and query functions (ADR-0012 §1, M5). Who depends on whom (schedules → jobs, items;
    // trash on neither items nor albums) is package.json's to say, checked by `no-undeclared-dependency`.
    rule("tables-only-migrations", { pathNot: "/test/" }, "^(packages/[^/]+/src|modules/[^/]+)/tables\\.ts$"),
    ...layerRules,
    rule("domain-no-platform", "^modules/[^/]+/domain/", "^packages/"),
    // connOf(tx) lives in @erp4/platform/connection: only module infrastructure/ and packages/jobs use it.
    rule(
      "conn-of-only-infrastructure",
      { pathNot: ["^modules/[^/]+/infrastructure/", "^packages/(jobs|platform)/"] },
      "^packages/platform/src/connection/",
    ),

    // Clients see the backend only through the generated contract (ADR-0031, ADR-0038).
    rule(
      "web-only-contract",
      { path: "^apps/web/", pathNot: CONFIG },
      {
        path: WS,
        pathNot: ["^apps/web/", "^packages/(api-types|sdk/src/play)/", "^packages/sdk/src/png/trace[.]ts$"],
      },
    ),
    rule(
      "web-fetch-only-in-api",
      { path: "^apps/web/src/", pathNot: "^apps/web/src/api/" },
      "node_modules/openapi-fetch/",
    ),
    rule("web-pages-independent", "^apps/web/src/pages/([^/]+)/", {
      path: "/pages/",
      pathNot: "^apps/web/src/pages/$1/",
    }),
    rule("web-components-no-pages", "^apps/web/src/components/", "^apps/web/src/pages/"),
    rule("web-components-api-type-only", "^apps/web/src/components/", {
      path: "^apps/web/src/api/",
      dependencyTypesNot: ["type-only"],
    }),
    rule(
      "cli-only-contract",
      { path: "^apps/cli/", pathNot: [CLI_PNG, CLI_AUDIO, CLI_SEEDS] },
      { path: WS, pathNot: ["^apps/cli/", "^packages/api-types/", "^packages/sdk/src/naming\\.ts$"] },
    ),
    rule("cli-naming-only-new-game", { path: "^apps/cli/", pathNot: CLI_NAMING }, "^packages/sdk/src/naming\\.ts$"),
    // `erp4 png` (ADR-0038 §3): local PNG steps, only through @erp4/sdk/png.
    rule("cli-png-only-sdk-png", CLI_PNG, { path: WS, pathNot: ["^apps/cli/", "^packages/sdk/src/png/"] }),
    // `erp4 audio` (ADR-0038 §3): local audio steps, only through @erp4/sdk/audio.
    rule("cli-audio-only-sdk-audio", CLI_AUDIO, { path: WS, pathNot: ["^apps/cli/", "^packages/sdk/src/audio/"] }),
    // `erp4 dev seed` (ADR-0038 §4): the manifest lists the games' `seed.ts` and speaks to them through `@erp4/sdk/seed`.
    rule("cli-seeds-only-game-seeds", CLI_SEEDS, {
      path: WS,
      pathNot: ["^apps/cli/", "^games/[^/]+/seed\\.ts$", "^packages/sdk/src/seed\\.ts$"],
    }),
    rule("api-types-pure", "^packages/api-types/", { pathNot: "^packages/api-types/" }),

    // Games (ADR-0028, ADR-0003 §3): module.ts and src/server only the SDK (subpaths by resolved path), their own
    // module.ts / src, Node built-ins, no npm package even if declared (phaser); src/shared pure; player/ browser-only.
    rule(
      "game-only-sdk",
      { path: "^games/([^/]+)/", pathNot: [GAME_CLIENT, STUDIO_CLIENT] },
      { path: WS, pathNot: ["^games/$1/", SDK] },
    ),
    rule("game-server-only-sdk", GAME_SERVER, { path: WS, pathNot: [GAME_OWN, SDK] }),
    rule("game-server-no-npm", GAME_SERVER, { dependencyTypes: ["npm"], pathNot: SDK }),
    rule("shared-pure", "^games/([^/]+)/src/shared/", { pathNot: "^games/$1/src/shared/" }),
    // Tools (ADR-0027 §8) are leaves: only module.ts and tests use them, so removing one never breaks the game's code.
    rule(
      "game-tools-leaf",
      { path: "^games/([^/]+)/", pathNot: ["^games/[^/]+/(module\\.ts$|src/server/tools/|test/)"] },
      "^games/$1/src/server/tools/",
    ),
    rule(
      "player-browser-only",
      { path: "^games/([^/]+)/player/", pathNot: "/player/vite\\.config\\.ts$" },
      { pathNot: ["^games/$1/(player|src/shared)/", "^packages/(sdk/src/play|api-types)/", "node_modules/phaser/"] },
    ),
    rule("studio-browser-only", STUDIO_CLIENT, {
      pathNot: ["^games/$1/(studios/$2/src|src/shared)/", "^packages/api-types/"],
    }),
    rule("studio-api-types-type-only", STUDIO_CLIENT, {
      path: "^packages/api-types/",
      dependencyTypesNot: ["type-only"],
    }),
    rule("player-api-types-type-only", "^games/[^/]+/player/", {
      path: "^packages/api-types/",
      dependencyTypesNot: ["type-only"],
    }),
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    // 调研附带的一次性脚本（与 biome 同样排除）：依赖装在临时目录，不属于仓库代码。
    exclude: { path: ["/dist/", "/node_modules/", "/docs/research/assets/"] },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "node", "default"],
      extensions: [".ts", ".tsx", ".js"],
    },
  },
};
