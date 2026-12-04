#!/usr/bin/env bash
# 本机环境的生命周期入口（ADR-0038）：Compose 跑 PostgreSQL 与 MinIO，PM2 跑 api、worker、web、players。
# 只管容器、迁移、进程、日志、种子与清库；检查与测试归 pnpm，业务操作归 CLI（docs/guides/commands.md）。
# 退出码：0 完成；1 步骤失败；2 用法错误或被拒绝。
set -euo pipefail
cd "$(dirname "$0")"

PROCESSES=(api worker web players)
PORTS=("web:5400" "api:5401" "play-lan:5402" "postgres:5410" "minio:5411" "minio-console:5412")
READY_TIMEOUT_SECONDS=90

# 动作清单：「名称@用法@说明」。帮助由它生成，命令索引测试核对它与下面的 case 分支（名称一致）。
ACTIONS=(
  "up@up@校验 .env、起容器并等健康、迁移、构建试玩器、重启全部进程（读当前 .env）、等就绪（最长 ${READY_TIMEOUT_SECONDS} 秒），再打印 status"
  "down@down@停止全部进程与容器（数据卷保留）"
  "status@status@容器、进程（PM2 状态、本次运行时长、最近退出码）、端口、就绪与访问地址；只查看，总是退出 0"
  "restart@restart [api|worker|web|players]...@重启进程（不传则全部），读当前 .env；改 .env 后直接用它"
  "logs@logs [api|worker|web|players]...@最近 100 行日志（不传则全部）"
  "migrate@migrate@执行数据库迁移"
  "seed@seed [游戏]...@写入种子数据（转发到 pnpm erp4 dev seed）"
  "models@models [镜像地址]@下载图文匹配模型（images.match，约 160 MB）到 var/models/；已齐全则跳过，失败可重跑，国内网络可传 Hugging Face 镜像地址"
  "reset@reset@清空开发库与对象存储并重建，需输入 yes 确认（不符以 2 退出）"
  "help@-h, --help, help@显示本帮助（无参数时打印帮助并以 2 退出）"
)

usage() {
  echo "用法：./run.sh <动作> [参数]"
  echo
  local entry rest
  for entry in "${ACTIONS[@]}"; do
    rest="${entry#*@}"
    echo "  ${rest%%@*}"
    echo "      ${rest#*@}"
  done
  echo
  echo "地址：工作台 http://127.0.0.1:5400/  api http://127.0.0.1:5401/  MinIO 控制台 http://127.0.0.1:5412/"
}

pm2() { pnpm --silent exec pm2 "$@"; }

die_usage() { echo "$1" >&2; exit 2; }

no_args() { [ $# -eq 0 ] || die_usage "该动作不接受参数：$*"; }

check_processes() {
  local p
  for p in "$@"; do
    [[ " ${PROCESSES[*]} " == *" $p "* ]] || die_usage "未知进程：${p}（可选：${PROCESSES[*]}）"
  done
}

require_env() {
  [ -f .env ] || { echo "缺少 .env：先执行 cp .env.example .env" >&2; exit 1; }
}

# PM2 里已登记的 erp4 进程名（一行一个）。
registered() {
  pm2 jlist | node -e '
    let raw = "";
    process.stdin.on("data", (d) => (raw += d)).on("end", () => {
      for (const p of JSON.parse(raw)) if (p.name.startsWith("erp4-")) console.log(p.name);
    });'
}

# 删除已登记的进程（没有登记的不算错）；worker 按 kill_timeout 优雅停机。
remove() {
  local name
  for name in $(registered); do
    if [ $# -eq 0 ] || [[ " $* " == *" $name "* ]]; then pm2 delete "$name" >/dev/null; fi
  done
}

# 启动进程（不传则全部），每个先删后启，读当前 .env。
# 为什么不用 pm2 restart：PM2 为进程存了启动时的环境快照，restart 沿用它；ecosystem.config.cjs 把 .env 作为
# app 的 env 交给 PM2（盖过快照与 shell 里导出的同名变量），先删后启则让 .env 里删掉的键也一并消失（ADR-0038 §2.2）。
launch() {
  local names=() p
  if [ $# -eq 0 ]; then set -- "${PROCESSES[@]}"; fi
  for p in "$@"; do names+=("erp4-$p"); done
  remove "${names[@]}"
  local only
  only=$(IFS=,; echo "${names[*]}")
  pm2 start ecosystem.config.cjs --only "$only" >/dev/null
}

migrate() {
  require_env
  node --env-file=.env apps/server/src/migrate.ts
}

# 等就绪：口径只在 `erp4 status` 一处（ADR-0038 §2.1）。每秒探测一次；超时打印未就绪项对应进程的最近日志。
wait_ready() {
  local since="$1" report="" started=$SECONDS
  echo "等待就绪（最长 ${READY_TIMEOUT_SECONDS} 秒）…"
  while true; do
    if report=$(pnpm --silent erp4 status --since "$since" --json 2>&1); then
      echo "已就绪（用时 $((SECONDS - started)) 秒）"
      return 0
    fi
    [ $((SECONDS - started)) -lt "$READY_TIMEOUT_SECONDS" ] || break
    sleep 1
  done
  echo "超时：${READY_TIMEOUT_SECONDS} 秒内未就绪" >&2
  pnpm --silent erp4 status --since "$since" >&2 || true
  local p
  for p in $(printf '%s' "$report" | node -e '
    let raw = "";
    process.stdin.on("data", (d) => (raw += d)).on("end", () => {
      let problems = [];
      try { problems = JSON.parse(raw).problems; } catch { problems = [{ process: "api" }, { process: "worker" }]; }
      console.log([...new Set(problems.map((p) => p.process))].join(" "));
    });'); do
    echo >&2
    echo "== erp4-$p 最近日志" >&2
    pm2 logs "erp4-$p" --lines 50 --nostream >&2 || true
  done
  return 1
}

up() {
  require_env
  local since
  since=$(node -p 'new Date().toISOString()')
  docker compose up -d --wait
  migrate
  # api 在试玩器产物缺失或落后于源码时拒绝启动（ADR-0029 §1）。
  pnpm --silent players:build
  launch
  wait_ready "$since" || exit 1
  status
}

# 进程：PM2 状态、本次运行时长（只在 online 时有意义）、最近退出码；不显示 restart_time 与 unstable_restarts（ADR-0038 §2.1）。
show_processes() {
  pm2 jlist | node -e '
    const span = (ms) => {
      const s = Math.floor(ms / 1000);
      const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
      return (h > 0 ? `${h}时` : "") + (h > 0 || m > 0 ? `${m}分` : "") + `${s % 60}秒`;
    };
    let raw = "";
    process.stdin.on("data", (d) => (raw += d)).on("end", () => {
      const rows = JSON.parse(raw).filter((p) => p.name.startsWith("erp4-"));
      if (rows.length === 0) console.log("  （没有 erp4 进程）");
      for (const p of rows) {
        const e = p.pm2_env;
        const run = e.status === "online" ? span(Date.now() - e.pm_uptime) : "-";
        const code = e.exit_code === undefined || e.exit_code === null ? "-" : e.exit_code;
        console.log(`  ${p.name.padEnd(14)} ${String(e.status).padEnd(16)} 本次运行 ${run.padEnd(10)} 最近退出码 ${code}`);
      }
    });'
}

status() {
  echo "== 容器"
  docker compose ps
  echo
  echo "== 进程"
  show_processes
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
  echo
  echo "== 就绪"
  # status 是查看，不是检查：就绪与否都以 0 退出。
  pnpm --silent erp4 status | sed 's/^/  /' || true
  echo
  echo "访问：工作台 http://127.0.0.1:5400/  api http://127.0.0.1:5401/  MinIO 控制台 http://127.0.0.1:5412/"
}

command="${1:-}"
[ $# -gt 0 ] && shift

case "$command" in
  up) no_args "$@"; up ;;
  down)
    no_args "$@"
    remove
    docker compose down
    ;;
  status) no_args "$@"; status ;;
  restart)
    check_processes "$@"
    require_env
    launch "$@"
    ;;
  logs)
    check_processes "$@"
    if [ $# -eq 0 ]; then set -- "${PROCESSES[@]}"; fi
    for p in "$@"; do pm2 logs "erp4-$p" --lines 100 --nostream; done
    ;;
  migrate) no_args "$@"; migrate ;;
  seed) pnpm --silent erp4 dev seed "$@" ;;
  models)
    [ $# -le 1 ] || die_usage "models 最多一个参数（镜像地址）：$*"
    node modules/images/scripts/fetch-clip.ts "$PWD/var/models" "$@"
    ;;
  reset)
    no_args "$@"
    answer=""
    read -r -p "将删除开发库与对象存储的全部数据并重建，输入 yes 确认：" answer || true
    [ "$answer" = "yes" ] || { echo "已取消（未输入 yes）" >&2; exit 2; }
    remove
    docker compose down --volumes
    up
    pnpm --silent erp4 dev seed
    ;;
  -h | --help | help) usage ;;
  "") usage >&2; exit 2 ;;
  *) echo "未知动作：${command}" >&2; usage >&2; exit 2 ;;
esac
