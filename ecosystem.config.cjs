// PM2 processes for local development (`./run.sh up`). Node runs the TypeScript entries directly; the workbench is
// Vite's dev server on localhost (apps/web/vite.config.ts); the players are rebuilt on change by
// `players:build --watch` (ADR-0029 §1, it rewrites the source digests the api checks; exits at once when no game has a
// player, so it is not restarted).
//
// .env is the only source of api, worker and web configuration (ADR-0038 §2.2). It is read here, at every load of this
// file, and handed to PM2 as the app's `env`, not through `node --env-file`: `--env-file` never overrides a variable
// the process already has, and PM2 starts every process with the environment of the shell that ran `pm2 start`,
// stored as a snapshot that `restart` reuses. So a value exported in that shell, or a value from an older .env that
// the snapshot kept, silently beat the file. PM2's app `env` is layered over the snapshot, so the file wins; a key
// deleted from .env is dropped by `run.sh` starting each process fresh (delete, then start), see its `launch`.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { parseEnv } = require("node:util");

const root = __dirname;
const envFile = join(root, ".env");
let fromFile;
try {
  fromFile = parseEnv(readFileSync(envFile, "utf8"));
} catch (error) {
  throw new Error(`cannot read ${envFile}: ${error.message} (run: cp .env.example .env)`);
}

// A process that exits within min_uptime counts as a crash; after max_restarts of them PM2 stops it as `errored`
// (ADR-0038 §2.1).
const app = (name, script, extra = {}) => ({
  name,
  script,
  interpreter: "node",
  autorestart: true,
  min_uptime: "10s",
  max_restarts: 5,
  env: fromFile,
  ...extra,
});

module.exports = {
  apps: [
    app("erp4-api", "apps/server/src/api.ts"),
    // Stopping, the worker refuses new image and text sends and waits for in-flight ones, both at once, up to the
    // provider timeout (300 s, the longest model timeout of the audio dictionary, AUDIO_PROVIDER_TIMEOUT_MS in @erp4/mod-audio): one budget, plus 20 s for the engine and
    // the connections to close. PM2 must not kill it before (ADR-0019 §3, ADR-0015 §8, ADR-0038 §1).
    app("erp4-worker", "apps/server/src/worker.ts", { kill_timeout: 320_000 }),
    app("erp4-web", "node_modules/vite/bin/vite.js", { cwd: "apps/web" }),
    // The players only build; they need no configuration from .env. Started as `node tooling/players-build.ts` (not
    // as a PM2 script): PM2 loads an ES module script through `import()` from its own container, where
    // `import.meta.main` is false, so the entry's `if (import.meta.main)` block would never run and the watcher would
    // sit "online" doing nothing (it did until M6-1).
    app("erp4-players", "node", {
      args: ["tooling/players-build.ts", "--watch"],
      interpreter: "none",
      autorestart: false,
      env: {},
    }),
  ],
};
