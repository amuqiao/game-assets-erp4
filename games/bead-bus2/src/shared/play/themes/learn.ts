// 学习版主题（B2-0018 §4–§6）：灰盒。槽参数是学习版初值（自拟，随录屏修订），颜色是自拟灰盒；
// 学习版只学行为、状态、时序和反馈槽，不复刻竞品的外观、图标、角色、文案和音频。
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

export const LEARN_THEME: Theme = {
  slots: {
    "car.lift": slot(6, "ease-out"),
    "car.trail": slot(20, "linear", { intervalTicks: 5 }),
    "car.doors": slot(4, "linear", { closeTicks: 10, leadTicks: 14 }),
    "car.full": slot(24, "ease-out", { popTicks: 8, popBack: true }, 6),
    "dock.tick_linger": slot(90, "linear", { fadeTicks: 20 }),
    "dock.warn": slot(30, "ease-out"),
    "car.reject": slot(20, "sine", { pulses: 2 }),
    "badge.bump": slot(12, "back-out"),
    "freeze.crack": slot(0, "linear", { levels: 3 }),
    "freeze.shatter": slot(22, "linear"),
    "pair.link": slot(12, "ease-out"),
    reveal: slot(6, "ease-out"),
    "tunnel.open": slot(20, "ease-in"),
    "bead.pop": slot(8, "ease-out"),
    "pick.mode": slot(32, "ease-out", { exitTicks: 24 }),
    "tool.deny": slot(12, "sine"),
    "sixth.open": slot(30, "ease-out"),
    popup: slot(8, "back-out", { closeTicks: 6, failTitleTicks: 20 }),
    "level.win": slot(24, "ease-out", { titleTicks: 16 }),
    "level.transition": slot(0, "linear"),
  },
  sfx: {
    "sfx.tap": sfx(-12, 2, 1),
    "sfx.drive": sfx(-18, 1, 1),
    "sfx.board": sfx(-12, 4, 2),
    "sfx.full": sfx(-3, 2, 5),
    "sfx.depart": sfx(-9, 2, 2),
    "sfx.reject": sfx(-12, 1, 1),
    "sfx.reveal": sfx(-9, 2, 3),
    "sfx.pair_link": sfx(-12, 1, 1),
    "sfx.counter": sfx(-15, 2, 2),
    "sfx.break": sfx(-9, 1, 4),
    "sfx.tool": sfx(-9, 1, 3),
    "sfx.popup": sfx(-6, 1, 6),
    "sfx.end": sfx(-3, 1, 6),
  },
  colors: {
    background: "#20242B",
    panel: "#2B3039",
    dockDash: "#C9CED8",
    warnBright: "#E5484D",
    warnSoft: "#E5484D",
    tick: "#3DD68C",
    iceShell: "#9FD8FF",
    mysteryBody: "#3A3F4B",
    mask: "#2B2F3A",
    chain: "#8A8F9C",
    chainLit: "#FFD166",
  },
  warnSoftAlpha: 0.55,
  warnFreeMax: 1,
};
