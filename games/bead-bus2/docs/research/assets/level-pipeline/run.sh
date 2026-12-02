#!/bin/sh
# 逐例跑 cases.txt（数据集 画作 规格 种子），并行至多 3 个进程，原始行按例写进 $1/rows/，最后合并成 $1/runs.jsonl。
# 用法（仓库根目录）：sh games/bead-bus2/docs/research/assets/level-pipeline/run.sh <输出目录>
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out=$1
mkdir -p "$out/rows"
grep -v '^$' "$here/cases.txt" | awk '{print NR, $0}' | xargs -P 3 -L 1 sh -c '
  node games/bead-bus2/test/perf/support/run-level-config.mjs --dataset "$1" --artwork "$2" --specs "$3" --seeds "$4" \
    > "'"$out"'/rows/$(printf %02d "$0").jsonl" 2>/dev/null'
cat "$out"/rows/*.jsonl > "$out/runs.jsonl"
rm -r "$out/rows"
