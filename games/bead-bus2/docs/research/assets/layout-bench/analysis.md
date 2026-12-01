units 76 ok 75 bad 1
BAD {"png": "s38x52_灯塔海岸.png", "size": "s38x52", "layout": "peel_cluster", "seed": "1", "timeout": 1200}

## 总表
| 尺寸 | 策略 | 组数 | 候选数 | 构造成功 | 快档到达率 | 平均损失 | 平均基础损失 | 平均评估次数 | 平均加难接受步 | 每候选耗时均值 s | 精测命中（选中） | 选中读数精确 | base_blind 全 0 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| s17x18 | round_robin | 6 | 24 | 24 | 0/24 | 6.14 | 7.48 | 60.0 | 47.5 | 0.24 | 0/6 | 6/6 | 是 |
| s17x18 | cluster | 6 | 24 | 24 | 0/24 | 4.72 | 7.48 | 60.0 | 44.8 | 0.23 | 0/6 | 6/6 | 是 |
| s17x18 | seeded | 6 | 24 | 24 | 0/24 | 4.91 | 7.31 | 60.0 | 44.3 | 0.25 | 0/6 | 6/6 | 是 |
| s24x28 | round_robin | 6 | 24 | 24 | 6/24 | 1.20 | 7.48 | 54.5 | 24.9 | 2.14 | 3/6 | 6/6 | 是 |
| s24x28 | cluster | 6 | 24 | 24 | 3/24 | 1.51 | 7.48 | 57.9 | 37.9 | 2.42 | 3/6 | 6/6 | 是 |
| s24x28 | seeded | 6 | 24 | 24 | 1/24 | 1.51 | 6.83 | 59.5 | 33.2 | 2.63 | 1/6 | 6/6 | 是 |
| s30x32 | round_robin | 6 | 24 | 24 | 0/24 | 4.87 | 13.25 | 60.0 | 29.7 | 6.69 | 0/6 | 2/6 | 是 |
| s30x32 | cluster | 6 | 24 | 24 | 0/24 | 3.90 | 13.25 | 60.0 | 29.9 | 6.08 | 0/6 | 0/6 | 是 |
| s30x32 | seeded | 6 | 24 | 24 | 0/24 | 4.23 | 12.37 | 60.0 | 25.5 | 6.08 | 0/6 | 1/6 | 是 |
| s38x42 | round_robin | 3 | 12 | 12 | 0/12 | 5.92 | 14.21 | 60.0 | 29.0 | 41.71 | 0/3 | 0/3 | 是 |
| s38x42 | cluster | 3 | 12 | 12 | 0/12 | 4.19 | 14.21 | 60.0 | 29.8 | 27.29 | 0/3 | 0/3 | 是 |
| s38x42 | seeded | 3 | 12 | 12 | 0/12 | 5.33 | 13.47 | 60.0 | 25.2 | 59.29 | 0/3 | 0/3 | 是 |
| s38x52 | round_robin | 5 | 20 | 12 | 0/12 | 4.92 | 14.02 | 60.0 | 25.7 | 239.90 | 0/5 | 0/5 | 是 |
| s38x52 | cluster | 3 | 12 | 8 | 0/8 | 4.69 | 13.92 | 60.0 | 31.6 | 192.95 | 0/3 | 0/3 | 是 |
| s38x52 | seeded | 4 | 16 | 16 | 0/16 | 6.61 | 12.74 | 60.0 | 20.8 | 140.22 | 0/4 | 0/4 | 是 |

## 每画作 × 策略：选中候选的精测损失（种子1/种子2）与快档最好损失
| 尺寸 | 画作 | N | 车 | 目标(种子1) | round_robin | cluster | seeded |
|---|---|---|---|---|---|---|---|
| s17x18 | 红苹果 | 2 | 14 | d3 s0.804 c4 | 5.46 / 5.49 | 0.50 / 1.77 | 0.50 / 1.82 |
| s17x18 | 蓝色马克杯 | 3 | 15 | d3 s0.804 c4 | 5.46 / 5.49 | 5.46 / 5.49 | 3.46 / 5.49 |
| s17x18 | 黄色雨伞 | 2 | 11 | d3 s0.804 c4 | 7.46 / 7.49 | 7.46 / 7.49 | 5.46 / 5.49 |
| s24x28 | 沙漠仙人掌 | 7 | 32 | d3 s0.804 c4 | **0.00✓** / 1.66 | **0.00✓** / 1.49 | 0.23 / 2.43 |
| s24x28 | 热气球 | 7 | 31 | d3 s0.804 c4 | **0.00✓** / 2.38 | **0.00✓** / 2.22 | 0.25 / 2.27 |
| s24x28 | 红色谷仓 | 5 | 30 | d3 s0.804 c4 | **0.00✓** / 1.56 | **0.00✓** / 1.82 | **0.00✓** / 1.74 |
| s30x32 | 乡间风车 | 9 | 35 | d4 s0.429 c6 | 2.29 / 3.93 | 3.10 / 2.63 | 2.71 / 4.05 |
| s30x32 | 夜晚篝火 | 7 | 34 | d4 s0.429 c6 | 3.39 / 3.39 | 3.33 / 2.92 | 2.79 / 2.97 |
| s30x32 | 海上帆船 | 6 | 32 | d4 s0.429 c6 | 5.60 / 3.13 | 3.21 / 3.74 | 2.91 / 3.46 |
| s38x42 | 森林小溪 | 9 | 44 | d4 s0.429 c6 | 2.99 | 3.08 | 3.67 |
| s38x42 | 铁路桥 | 11 | 45 | d4 s0.429 c6 | 3.73 | 3.86 | 4.38 |
| s38x42 | 雪山小屋 | 9 | 44 | d4 s0.429 c6 | 6.44 | 3.68 | 3.27 |
| s38x52 | 城市夜景 | 11 | 50 | d4 s0.429 c6 | 3.86 / 3.69 | 3.71 / 4.96 | 3.86 / 3.64 |
| s38x52 | 火箭升空 | 11 | 50 | d4 s0.429 c6 | 失败 / 失败 | 失败 | 6.36 |
| s38x52 | 灯塔海岸 | 13 | 51 | d4 s0.429 c6 | 4.17 |  | 3.57 |

## 结构：基础关与终关
| 尺寸 | 策略 | 基础关每列色数 | 基础关同色跨列数 | 终关每列色数 | 终关同色跨列数 | 基础关列长极差 |
|---|---|---|---|---|---|---|
| s17x18 | round_robin | 2.22 | 2.89 | 2.22 | 2.89 | 0.7 |
| s17x18 | cluster | 1.00 | 1.33 | 1.38 | 1.77 | 6.0 |
| s17x18 | seeded | 2.00 | 2.62 | 2.03 | 2.65 | 2.5 |
| s24x28 | round_robin | 5.28 | 2.79 | 5.29 | 2.80 | 0.5 |
| s24x28 | cluster | 2.00 | 1.00 | 3.25 | 1.69 | 5.6 |
| s24x28 | seeded | 5.10 | 2.70 | 5.03 | 2.66 | 4.8 |
| s30x32 | round_robin | 5.25 | 3.18 | 5.19 | 3.15 | 0.7 |
| s30x32 | cluster | 1.83 | 1.00 | 2.67 | 1.51 | 8.5 |
| s30x32 | seeded | 4.64 | 2.78 | 4.67 | 2.80 | 6.0 |
| s38x42 | round_robin | 5.87 | 3.75 | 5.70 | 3.63 | 0.7 |
| s38x42 | cluster | 1.93 | 1.00 | 2.68 | 1.56 | 5.5 |
| s38x42 | seeded | 5.40 | 3.41 | 5.35 | 3.38 | 7.4 |
| s38x52 | round_robin | 6.13 | 3.28 | 5.98 | 3.19 | 0.3 |
| s38x52 | cluster | 2.20 | 1.00 | 2.62 | 1.27 | 15.4 |
| s38x52 | seeded | 5.55 | 3.14 | 5.62 | 3.19 | 7.1 |

## 基础关有多易（按尺寸，三策略合并）
| 尺寸 | 目标 dock 均值 | 基础 dock 均值 | 终 dock 均值 | 目标 safe 均值 | 基础 safe 均值 | 终 safe 均值 | 目标 critical 均值 | 基础 critical 均值 | 终 critical 均值 | 基础损失 | 终损失 | 接受步均值 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| s17x18 | 3.00 | 1.03 | 1.93 | 0.728 | 1.000 | 0.972 | 2.50 | 0.00 | 0.44 | 7.42 | 5.26 | 45.5 |
| s24x28 | 3.00 | 1.10 | 2.99 | 0.728 | 0.999 | 0.882 | 2.50 | 0.03 | 2.83 | 7.26 | 1.41 | 32.0 |
| s30x32 | 4.00 | 1.44 | 3.69 | 0.433 | 0.997 | 0.821 | 5.50 | 0.10 | 5.40 | 12.96 | 4.33 | 28.4 |
| s38x42 | 4.00 | 1.11 | 3.42 | 0.429 | 0.999 | 0.840 | 6.00 | 0.03 | 5.53 | 13.96 | 5.15 | 28.0 |
| s38x52 | 4.00 | 1.25 | 3.58 | 0.432 | 0.997 | 0.896 | 5.67 | 0.11 | 4.61 | 13.43 | 5.62 | 24.8 |

## 终关各项偏离方向（按尺寸：每个指标 hard/easy/on 计数）
s17x18 {'critical:easy': 67, 'critical:hard': 5, 'dock_pressure:easy': 56, 'dock_pressure:on': 16, 'safe_share:easy': 66, 'safe_share:on': 6}
s24x28 {'critical:easy': 8, 'critical:hard': 28, 'critical:on': 36, 'dock_pressure:easy': 1, 'dock_pressure:on': 71, 'safe_share:easy': 54, 'safe_share:on': 18}
s30x32 {'critical:easy': 15, 'critical:hard': 13, 'critical:on': 44, 'dock_pressure:easy': 19, 'dock_pressure:on': 53, 'safe_share:easy': 72}
s38x42 {'critical:easy': 13, 'critical:hard': 4, 'critical:on': 19, 'dock_pressure:easy': 17, 'dock_pressure:on': 19, 'safe_share:easy': 36}
s38x52 {'critical:easy': 17, 'critical:hard': 4, 'critical:on': 15, 'dock_pressure:easy': 10, 'dock_pressure:on': 26, 'safe_share:easy': 36}

## 撤回原因合计（按尺寸 × 策略）
s17x18 round_robin {'UNSOLVABLE': 0, 'BUDGET_EXHAUSTED': 0, 'LOSS_UP': 212, 'CONSTRAINT': 0} accepted ops {'O3': 1141}
s17x18 cluster {'UNSOLVABLE': 0, 'BUDGET_EXHAUSTED': 0, 'LOSS_UP': 288, 'CONSTRAINT': 0} accepted ops {'O1': 45, 'O2': 35, 'O3': 992, 'O4': 2}
s17x18 seeded {'UNSOLVABLE': 0, 'BUDGET_EXHAUSTED': 0, 'LOSS_UP': 297, 'CONSTRAINT': 0} accepted ops {'O1': 14, 'O2': 42, 'O3': 1007}
s24x28 round_robin {'UNSOLVABLE': 0, 'BUDGET_EXHAUSTED': 0, 'LOSS_UP': 670, 'CONSTRAINT': 0} accepted ops {'O1': 15, 'O2': 192, 'O3': 378, 'O4': 13}
s24x28 cluster {'UNSOLVABLE': 0, 'BUDGET_EXHAUSTED': 0, 'LOSS_UP': 421, 'CONSTRAINT': 0} accepted ops {'O1': 367, 'O2': 123, 'O3': 348, 'O4': 71}
s24x28 seeded {'UNSOLVABLE': 0, 'BUDGET_EXHAUSTED': 0, 'LOSS_UP': 580, 'CONSTRAINT': 0} accepted ops {'O1': 8, 'O2': 235, 'O3': 546, 'O4': 8}
s30x32 round_robin {'UNSOLVABLE': 0, 'BUDGET_EXHAUSTED': 0, 'LOSS_UP': 686, 'CONSTRAINT': 0} accepted ops {'O2': 145, 'O3': 567}
s30x32 cluster {'UNSOLVABLE': 0, 'BUDGET_EXHAUSTED': 0, 'LOSS_UP': 676, 'CONSTRAINT': 0} accepted ops {'O1': 40, 'O2': 142, 'O3': 533, 'O4': 2}
s30x32 seeded {'UNSOLVABLE': 0, 'BUDGET_EXHAUSTED': 0, 'LOSS_UP': 778, 'CONSTRAINT': 0} accepted ops {'O1': 18, 'O2': 81, 'O3': 514}
s38x42 round_robin {'UNSOLVABLE': 0, 'BUDGET_EXHAUSTED': 11, 'LOSS_UP': 339, 'CONSTRAINT': 0} accepted ops {'O1': 1, 'O2': 9, 'O3': 338}
s38x42 cluster {'UNSOLVABLE': 0, 'BUDGET_EXHAUSTED': 0, 'LOSS_UP': 337, 'CONSTRAINT': 0} accepted ops {'O1': 13, 'O2': 42, 'O3': 303}
s38x42 seeded {'UNSOLVABLE': 0, 'BUDGET_EXHAUSTED': 9, 'LOSS_UP': 388, 'CONSTRAINT': 0} accepted ops {'O2': 32, 'O3': 270}
s38x52 round_robin {'UNSOLVABLE': 0, 'BUDGET_EXHAUSTED': 5, 'LOSS_UP': 383, 'CONSTRAINT': 0} accepted ops {'O2': 55, 'O3': 253}
s38x52 cluster {'UNSOLVABLE': 0, 'BUDGET_EXHAUSTED': 0, 'LOSS_UP': 208, 'CONSTRAINT': 0} accepted ops {'O2': 44, 'O3': 209}
s38x52 seeded {'UNSOLVABLE': 0, 'BUDGET_EXHAUSTED': 24, 'LOSS_UP': 433, 'CONSTRAINT': 0} accepted ops {'O2': 31, 'O3': 301}

## 问题清单
UNIT s38x52_灯塔海岸.png peel_cluster 1 timeout
INEXACT 乡间风车 peel_cluster 1
INEXACT 乡间风车 peel_cluster 2
INEXACT 乡间风车 peel_round_robin 1
INEXACT 乡间风车 peel_round_robin 2
INEXACT 乡间风车 peel_seeded 1
INEXACT 乡间风车 peel_seeded 2
INEXACT 夜晚篝火 peel_cluster 1
INEXACT 夜晚篝火 peel_cluster 2
INEXACT 夜晚篝火 peel_seeded 1
INEXACT 夜晚篝火 peel_seeded 2
INEXACT 海上帆船 peel_cluster 1
INEXACT 海上帆船 peel_cluster 2
INEXACT 海上帆船 peel_round_robin 1
INEXACT 海上帆船 peel_round_robin 2
INEXACT 海上帆船 peel_seeded 2
INEXACT 森林小溪 peel_cluster 1
INEXACT 森林小溪 peel_round_robin 1
INEXACT 森林小溪 peel_seeded 1
INEXACT 铁路桥 peel_cluster 1
INEXACT 铁路桥 peel_round_robin 1
INEXACT 铁路桥 peel_seeded 1
INEXACT 雪山小屋 peel_cluster 1
INEXACT 雪山小屋 peel_round_robin 1
INEXACT 雪山小屋 peel_seeded 1
INEXACT 城市夜景 peel_cluster 1
INEXACT 城市夜景 peel_cluster 2
INEXACT 城市夜景 peel_round_robin 1
INEXACT 城市夜景 peel_round_robin 2
INEXACT 城市夜景 peel_seeded 1
INEXACT 城市夜景 peel_seeded 2
FAIL 火箭升空 peel_cluster 1 BEAD_BUS2_BASE_UNBUILDABLE
CAND 火箭升空 peel_cluster 1 0 READINGS_UNKNOWN 60 个起点的基础关快档读数都说不清（预算用完或违反盲发上限）
CAND 火箭升空 peel_cluster 1 1 READINGS_UNKNOWN 60 个起点的基础关快档读数都说不清（预算用完或违反盲发上限）
CAND 火箭升空 peel_cluster 1 2 READINGS_UNKNOWN 60 个起点的基础关快档读数都说不清（预算用完或违反盲发上限）
CAND 火箭升空 peel_cluster 1 3 READINGS_UNKNOWN 60 个起点的基础关快档读数都说不清（预算用完或违反盲发上限）
FAIL 火箭升空 peel_round_robin 1 BEAD_BUS2_BASE_UNBUILDABLE
CAND 火箭升空 peel_round_robin 1 0 READINGS_UNKNOWN 60 个起点的基础关快档读数都说不清（预算用完或违反盲发上限）
CAND 火箭升空 peel_round_robin 1 1 READINGS_UNKNOWN 60 个起点的基础关快档读数都说不清（预算用完或违反盲发上限）
CAND 火箭升空 peel_round_robin 1 2 READINGS_UNKNOWN 60 个起点的基础关快档读数都说不清（预算用完或违反盲发上限）
CAND 火箭升空 peel_round_robin 1 3 READINGS_UNKNOWN 60 个起点的基础关快档读数都说不清（预算用完或违反盲发上限）
FAIL 火箭升空 peel_round_robin 2 BEAD_BUS2_BASE_UNBUILDABLE
CAND 火箭升空 peel_round_robin 2 0 READINGS_UNKNOWN 60 个起点的基础关快档读数都说不清（预算用完或违反盲发上限）
CAND 火箭升空 peel_round_robin 2 1 READINGS_UNKNOWN 60 个起点的基础关快档读数都说不清（预算用完或违反盲发上限）
CAND 火箭升空 peel_round_robin 2 2 READINGS_UNKNOWN 60 个起点的基础关快档读数都说不清（预算用完或违反盲发上限）
CAND 火箭升空 peel_round_robin 2 3 READINGS_UNKNOWN 60 个起点的基础关快档读数都说不清（预算用完或违反盲发上限）
INEXACT 火箭升空 peel_seeded 1
INEXACT 灯塔海岸 peel_round_robin 1
INEXACT 灯塔海岸 peel_seeded 1

## 性能
| 尺寸 | 每候选构造 p50 s | p95 s | 每次评估均摊 p50 ms | p95 ms | 精测 p50 s | p95 s | 精测次数 | 选中读数精确 | 单组总耗时 p95 s |
|---|---|---|---|---|---|---|---|---|---|
| s17x18 | 0.24 | 0.31 | 4.1 | 5.2 | 0.02 | 0.05 | 18 | 18/18 | 1.1 |
| s24x28 | 2.36 | 3.58 | 39.6 | 59.6 | 3.80 | 6.49 | 21 | 18/18 | 20.4 |
| s30x32 | 6.09 | 9.16 | 101.4 | 152.6 | 26.49 | 47.35 | 18 | 3/18 | 74.4 |
| s38x42 | 28.42 | 110.80 | 473.7 | 1846.6 | 55.08 | 65.67 | 9 | 0/9 | 401.3 |
| s38x52 | 50.69 | 570.82 | 844.8 | 9513.6 | 108.44 | 140.54 | 9 | 0/12 | 2184.0 |

## 按策略的每候选耗时 p50/p95 s
s17x18 {'round_robin': ('0.24', '0.31'), 'cluster': ('0.23', '0.28'), 'seeded': ('0.25', '0.34')}
s24x28 {'round_robin': ('2.10', '3.52'), 'cluster': ('2.36', '3.32'), 'seeded': ('2.57', '3.57')}
s30x32 {'round_robin': ('6.62', '8.85'), 'cluster': ('5.81', '10.81'), 'seeded': ('5.93', '8.14')}
s38x42 {'round_robin': ('30.58', '100.18'), 'cluster': ('22.71', '44.12'), 'seeded': ('29.38', '177.87')}
s38x52 {'round_robin': ('66.89', '594.94'), 'cluster': ('16.37', '589.71'), 'seeded': ('55.59', '485.27')}

## 种子间：同画作同策略，两种子选中损失
