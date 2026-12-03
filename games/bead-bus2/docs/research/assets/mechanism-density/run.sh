#!/bin/sh
# RS-13：逐例跑 cases.txt（画作 规格 叠加 种子），至多 4 个进程并行（本机 4 个性能核），每例一行写进 $1/rows/，最后合并成 $1/runs.jsonl。
# 用法（仓库根目录）：sh games/bead-bus2/docs/research/assets/mechanism-density/run.sh <输出目录>
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out=$1
mkdir -p "$out/rows"
grep -v '^$' "$here/cases.txt" | awk '{print NR, $0}' | xargs -P 4 -L 1 sh -c '
  [ -s "'"$out"'/rows/$(printf %03d "$0").jsonl" ] && exit 0
  node "'"$here"'/run-case.mjs" "$1" "$2" "$3" "$4" > "'"$out"'/rows/$(printf %03d "$0").jsonl" 2>> "'"$out"'/stderr.log"'
cat "$out"/rows/*.jsonl > "$out/runs.jsonl"
