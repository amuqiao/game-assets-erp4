// PM2 processes for local development (`./run.sh up`). Node runs the TypeScript entries directly and reads .env; the
// workbench is Vite's dev server on localhost (apps/web/vite.config.ts).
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
    app("erp4-worker", "apps/server/src/worker.ts"),
    app("erp4-web", "node_modules/vite/bin/vite.js", { cwd: "apps/web", node_args: "--env-file=../../.env" }),
  ],
};
