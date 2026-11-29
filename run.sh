#!/usr/bin/env bash
# Daily entry for the local environment (ADR-0038): Compose runs PostgreSQL and MinIO, PM2 runs api, worker and web.
set -euo pipefail
cd "$(dirname "$0")"

PROCESSES=(api worker web)
PORTS=("web:5400" "api:5401" "play-lan:5402" "postgres:5410" "minio:5411" "minio-console:5412")

usage() {
  cat <<'EOF'
用法：./run.sh <命令> [参数]

服务（Compose 跑 PostgreSQL、MinIO；PM2 跑 api、worker、web）
  up                     启动容器（等待健康）、执行迁移、构建试玩器、启动或重载全部进程
  down                   停止全部进程与容器（数据卷保留）
  status                 容器、进程与端口
  restart [api|worker|web]...
                         重启进程（不传则全部）
  logs [api|worker|web]  最近 100 行日志（不传则全部）

数据
  migrate                执行数据库迁移
  seed                   写入种子数据
  reset                  清空开发库与对象存储并重建（需输入 yes 确认）

检查
  verify [--full]        默认 pnpm verify；--full 跑 pnpm verify:full（需先暂存全部改动）
  test <项目> [文件...]  跑一个 vitest 项目：unit | contract | http | web | integration | e2e

  -h, --help, help       显示本帮助

地址：工作台 http://127.0.0.1:5400/  api http://127.0.0.1:5401/  MinIO 控制台 http://127.0.0.1:5412/
EOF
}

pm2() { pnpm -s exec pm2 "$@"; }

check_processes() {
  local p
  for p in "$@"; do
    [[ " ${PROCESSES[*]} " == *" $p "* ]] || { echo "未知进程：${p}（可选：${PROCESSES[*]}）" >&2; exit 2; }
  done
}

require_env() {
  [ -f .env ] || { echo "缺少 .env：先执行 cp .env.example .env" >&2; exit 1; }
}

migrate() {
  require_env
  node --env-file=.env apps/server/src/migrate.ts
}
# Seeds go through the api (ADR-0038 §3): `erp4 dev seed` submits free Jobs with fixed idempotency keys.
seed() { pnpm -s erp4 dev seed; }

up() {
  require_env
  docker compose up -d --wait
  migrate
  # The api refuses to start on a missing or stale player build (ADR-0029 §1).
  pnpm -s players:build
  pm2 startOrReload ecosystem.config.cjs
  status
}

status() {
  echo "== 容器"
  docker compose ps
  echo
  echo "== 进程"
  pm2 jlist | node -e '
    let raw = "";
    process.stdin.on("data", (d) => (raw += d)).on("end", () => {
      const rows = JSON.parse(raw).filter((p) => p.name.startsWith("erp4-"));
      if (rows.length === 0) console.log("  （没有 erp4 进程）");
      for (const p of rows) console.log(`  ${p.name.padEnd(14)} ${p.pm2_env.status.padEnd(9)} 重启 ${p.pm2_env.restart_time} 次`);
    });'
  echo
  echo "== 端口"
  local entry name port
  for entry in "${PORTS[@]}"; do
    name="${entry%%:*}"
    port="${entry##*:}"
    if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
      printf "  %-14s %s  监听中\n" "$name" "$port"
    else
      printf "  %-14s %s  未监听\n" "$name" "$port"
    fi
  done
}

command="${1:-}"
[ $# -gt 0 ] && shift

case "$command" in
  up) up ;;
  down)
    pm2 delete ecosystem.config.cjs || true # nothing running is fine
    docker compose down
    ;;
  status) status ;;
  restart)
    check_processes "$@"
    if [ $# -eq 0 ]; then pm2 restart ecosystem.config.cjs; else for p in "$@"; do pm2 restart "erp4-$p"; done; fi
    ;;
  logs)
    check_processes "$@"
    if [ $# -eq 0 ]; then
      for p in "${PROCESSES[@]}"; do pm2 logs "erp4-$p" --lines 100 --nostream; done
    else
      for p in "$@"; do pm2 logs "erp4-$p" --lines 100 --nostream; done
    fi
    ;;
  migrate) migrate ;;
  seed) seed ;;
  reset)
    read -r -p "将删除开发库与对象存储的全部数据并重建，输入 yes 确认：" answer
    [ "$answer" = "yes" ] || { echo "已取消"; exit 1; }
    pm2 delete ecosystem.config.cjs || true # nothing running is fine
    docker compose down --volumes
    up
    seed
    ;;
  verify)
    case "${1:-}" in
      "") exec pnpm -s verify ;;
      --full) exec pnpm -s verify:full ;;
      *) echo "用法：./run.sh verify [--full]" >&2; exit 2 ;;
    esac
    ;;
  test)
    [ $# -ge 1 ] || { echo "用法：./run.sh test <项目> [文件...]" >&2; exit 2; }
    project="$1"
    shift
    exec pnpm -s exec vitest run --project "$project" "$@"
    ;;
  -h | --help | help) usage ;;
  "") usage; exit 2 ;;
  *) echo "未知命令：${command}" >&2; usage >&2; exit 2 ;;
esac
