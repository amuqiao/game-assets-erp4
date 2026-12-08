// 二创主题「拼豆工坊」（B2-0018 §4–§6、§8）：槽键与学习版一致，只换槽参数与界面颜色。节奏、cue 语义、命中与学习版相同；
// 时长偏温和（盖盖子、翻牌、熨烫都比灰盒略长），颜色取暖色木质工作台。自拟，不复刻任何竞品的外观、图标、角色与文案。
import type { SfxParams, SlotParams, Theme } from "../tokens.ts";

const slot = (
  durTicks: number,
  ease: SlotParams["ease"],
  params: SlotParams["params"] = {},
  delayTicks = 0,
): SlotParams => ({ delayTicks, durTicks, ease, params });

const sfx = (gainDb: number, voices: number, priority: number): SfxParams => ({
  enabled: true,
  gainDb,
  voices,
  priority,
});

export const WORKSHOP_THEME: Theme = {
  slots: {
    // 小人举起托盘
    "car.lift": slot(8, "ease-out"),
    // 珠屑
    "car.trail": slot(22, "linear", { intervalTicks: 4 }),
    // 托盘开盖 / 合盖
    "car.doors": slot(6, "linear", { closeTicks: 10, leadTicks: 14 }),
    // 盖上盖子 + 勾、暖光
    "car.full": slot(30, "ease-out", { popTicks: 10, popBack: true }, 6),
    // 一粒小珠印
    "dock.tick_linger": slot(90, "linear", { fadeTicks: 20 }),
    // 工作台边缘亮灯
    "dock.warn": slot(30, "ease-out"),
    // 小人摇身体
    "car.reject": slot(22, "sine", { pulses: 2 }),
    "badge.bump": slot(12, "back-out"),
    // 蜡封裂纹 / 崩落
    "freeze.crack": slot(0, "linear", { levels: 3 }),
    "freeze.shatter": slot(26, "linear"),
    // 连接扣扣紧 / 松开
    "pair.link": slot(12, "ease-out"),
    // 卡片翻牌
    reveal: slot(18, "ease-in-out"),
    // 布帘拉开
    "tunnel.open": slot(24, "ease-in-out"),
    // 镊子夹起
    "bead.pop": slot(10, "ease-out"),
    // 工作台灯暗下，镊子出现
    "pick.mode": slot(32, "ease-out", { exitTicks: 24 }),
    "tool.deny": slot(12, "sine"),
    "sixth.open": slot(36, "ease-out"),
    popup: slot(10, "back-out", { closeTicks: 6, failTitleTicks: 22 }),
    // 通关：熨烫（durTicks）→ 装框 + 标题（titleTicks，木框用 bounce-out 落下）
    "level.win": slot(120, "bounce-out", { titleTicks: 70 }),
    // 开局：拼豆板铺上、珠子落板（≤ 1 s）
    "level.transition": slot(50, "ease-out"),
  },
  sfx: {
    "sfx.tap": sfx(-10, 2, 1),
    "sfx.drive": sfx(-20, 1, 1),
    "sfx.board": sfx(-13, 4, 2),
    "sfx.full": sfx(-4, 2, 5),
    "sfx.depart": sfx(-10, 2, 2),
    "sfx.reject": sfx(-12, 1, 1),
    "sfx.reveal": sfx(-10, 2, 3),
    "sfx.pair_link": sfx(-12, 1, 1),
    "sfx.counter": sfx(-15, 2, 2),
    "sfx.break": sfx(-10, 1, 4),
    "sfx.tool": sfx(-10, 1, 3),
    "sfx.popup": sfx(-7, 1, 6),
    "sfx.end": sfx(-4, 1, 6),
  },
  colors: {
    // 木桌面
    background: "#C79A66",
    // 拼豆板与便签的奶油色
    panel: "#F6EAD2",
    // 托盘位凹槽的虚线
    dockDash: "#F3DDB5",
    warnBright: "#F0593F",
    warnSoft: "#E26A4C",
    tick: "#4DAE67",
    // 蜡封（酒红）
    iceShell: "#9E2F3C",
    // 翻牌的牌背（牛皮纸）
    mysteryBody: "#8E6C48",
    // 布帘
    mask: "#4F8F8B",
    // 连接扣：灰 / 亮
    chain: "#9A9088",
    chainLit: "#FFC93C",
  },
  warnSoftAlpha: 0.7,
  warnFreeMax: 1,
};
