#!/bin/zsh
# RS-09 冻结样本（testset-v3 种子 2，默认配置，1 关）在当前 main 上的单关算法耗时尾部
cd /Users/admin/Code/Game/other/game-assets-erp4
OUT=$1
: > $OUT
for pair in 热气球:easy 热气球:regular 沙漠仙人掌:hard 海上帆船:easy 乡间风车:regular 夜晚篝火:hard 雪山小屋:easy 铁路桥:regular 雪山小屋:hard 城市夜景:easy 火箭升空:regular 灯塔海岸:hard; do
  a=${pair%%:*}; s=${pair##*:}
  node games/bead-bus2/test/perf/support/run-level-config.mjs --dataset testset-v3 --seeds 2 --specs $s --artwork $a >> $OUT 2>/dev/null
  echo "$a $s done $(sysctl -n vm.loadavg)"
done
