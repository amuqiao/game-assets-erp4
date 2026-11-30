// 关卡属性的纯函数派生（B2-0003 §4）。两部分：
//   `levelFacts`            ★ 项：由原件推出，`validate_content` 拿它核对件属性（量、机制计数、teach_ok、base_blind）；
//   `productionAttributes`  出关时确定、原件无法自证的项（colors_source、seat_cap、layout、target_l2_win_rate、
//                           ceiling_dock）。
//   `l2StepError`           由属性推出的每步失误率（B2-0008 §1.2）。
// 指标与规格项（l2_win_rate、dock_pressure、loss、spec_hit……）来自精测与挑选，由出关编排写，不在这里。
import { DOCKS } from "../limits.ts";
import { Board, EMPTY } from "../rules/board.ts";
import { RuleCore } from "../rules/core.ts";
import { MECHANISM_KINDS, type MechanismKind, mechanismOf, pairsOf } from "../rules/mechanisms.ts";
import { sizeOf } from "../sizes.ts";
import { blindAlong } from "../solver/readings.ts";
import { type Level, layoutOf } from "./format.ts";

/** 由原件推出的属性（★，B2-0003 §4）。 */
export interface LevelFacts {
  /** 预设尺寸名，不是预设为 `custom`。 */
  readonly size: string;
  readonly width: number;
  readonly height: number;
  readonly beads: number;
  /** 出关合并后的颜色数 N（= 原件调色板的颜色数）。 */
  readonly colors: number;
  readonly cars: number;
  /** 步数 = 车数 − 双车对数（见证长度）。 */
  readonly steps: number;
  readonly columns: number;
  readonly max_seats: number;
  readonly min_seats: number;
  /** 平均座位 = 珠子数 ÷ 车数，四舍五入到 2 位小数。 */
  readonly mean_seats: number;
  readonly mech_freeze: number;
  /** 双车按对计。 */
  readonly mech_pair: number;
  readonly mech_mystery: number;
  readonly mech_tunnel: number;
  readonly mech_kinds: number;
  readonly mech_total: number;
  /** 出现的机制（按 freeze、pair、mystery、tunnel 的顺序）。 */
  readonly mechanisms: readonly MechanismKind[];
  /** 教学构成：只一种机制、只一个；冰冻教学摆在它那种颜色唯一的车上（神秘教学的可推断判定随 P2）。 */
  readonly teach_ok: boolean;
  /** 沿见证的盲发计数（B2-0008 §1）；按 S 生成时恒为 0。 */
  readonly base_blind: number;
}

/** 原件推出的属性。`level` 须已经读取器读过（P1 的读取器拒收带机制的关卡，所以这里的见证必能按普通车重放）。 */
export function levelFacts(level: Level): LevelFacts {
  const cars = level.columns.flat();
  const beads = level.artwork.rows.join("").replaceAll(EMPTY, "").length;
  const seats = cars.map((c) => c.seats);
  const count = (kind: MechanismKind): number => cars.filter((c) => mechanismOf(c) === kind).length;
  const perKind: Record<MechanismKind, number> = {
    freeze: count("freeze"),
    pair: pairsOf(level.columns).length,
    mystery: count("mystery"),
    tunnel: count("tunnel"),
  };
  const mechanisms = MECHANISM_KINDS.filter((k) => perKind[k] > 0);
  const total = MECHANISM_KINDS.reduce((sum, k) => sum + perKind[k], 0);
  let teachOk = mechanisms.length === 1 && total === 1;
  if (teachOk && mechanisms[0] === "freeze") {
    const frozen = cars.find((c) => c.freeze !== undefined);
    teachOk = frozen !== undefined && cars.filter((c) => c.color === frozen.color).length === 1;
  }
  const core = new RuleCore(Board.of(layoutOf(level)), { docks: DOCKS });
  return {
    size: sizeOf(level.artwork.width, level.artwork.height)?.key ?? "custom",
    width: level.artwork.width,
    height: level.artwork.height,
    beads,
    colors: Object.keys(level.artwork.palette).length,
    cars: cars.length,
    steps: cars.length - perKind.pair,
    columns: level.columns.length,
    max_seats: Math.max(...seats),
    min_seats: Math.min(...seats),
    mean_seats: Math.round((beads / cars.length) * 100) / 100,
    mech_freeze: perKind.freeze,
    mech_pair: perKind.pair,
    mech_mystery: perKind.mystery,
    mech_tunnel: perKind.tunnel,
    mech_kinds: mechanisms.length,
    mech_total: total,
    mechanisms,
    teach_ok: teachOk,
    base_blind: blindAlong(core, level.witness),
  };
}

/** 出关时确定的属性的来源（准入抽取与规格解析的结果）。 */
export interface ProductionFacts {
  /** 画作原件的颜色数（合并前，R28）。 */
  readonly colorsSource: number;
  /** 规格解析后的单车上限 Smax。 */
  readonly seatCap: number;
  /** 构造基础关所用的排布策略（R33）。 */
  readonly layout: string;
  /** 准入时由种子抽到的目标点（R32）。 */
  readonly targets: { readonly l2_win_rate: number };
  /** 车位压力估计（B2-0006 §4，按合并到 N 后的网格与规格 Smax 算）。 */
  readonly ceilingDock: number;
}

/** 出关确定的属性（snake_case，与件属性同名）。 */
export function productionAttributes(facts: ProductionFacts): Record<string, number | string> {
  return {
    colors_source: facts.colorsSource,
    seat_cap: facts.seatCap,
    layout: facts.layout,
    target_l2_win_rate: facts.targets.l2_win_rate,
    ceiling_dock: facts.ceilingDock,
  };
}

/**
 * 每步失误率 `1 − l2^(1 / decisions)`（B2-0008 §1.2，诊断）：把 L2 的失败摊到每个决策点上。决策点数为 0 或未知时
 * 不写（null）。
 */
export function l2StepError(l2: number, decisions: number | null): number | null {
  if (decisions === null || decisions === 0) return null;
  return 1 - l2 ** (1 / decisions);
}
