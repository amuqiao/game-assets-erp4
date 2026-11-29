// PM2 processes for local development (`./run.sh up`). Node runs the TypeScript entries directly and reads .env; the
// workbench is Vite's dev server on localhost (apps/web/vite.config.ts); the players are rebuilt on change by
// `players:build --watch` (ADR-0029 §1, it rewrites the source digests the api checks; exits at once when no game has a
// player, so it is not restarted).
const app = (name, script, extra = {}) => ({
  name,
  script,
  interpreter: "node",
  node_args: "--env-file=.env",
  autorestart: true,
  max_restarts: 5,
  ...extra,
});

module.exports = {
  apps: [
    app("erp4-api", "apps/server/src/api.ts"),
    // Stopping, the worker refuses new image sends and waits for in-flight ones up to the provider timeout (180 s,
    // IMAGE_PROVIDER_TIMEOUT_MS in @erp4/mod-images); PM2 must not kill it before (ADR-0019 §3, ADR-0038 §1).
    app("erp4-worker", "apps/server/src/worker.ts", { kill_timeout: 200_000 }),
    app("erp4-web", "node_modules/vite/bin/vite.js", { cwd: "apps/web", node_args: "--env-file=../../.env" }),
    app("erp4-players", "tooling/players-build.ts", { args: ["--watch"], node_args: [], autorestart: false }),
  ],
};
