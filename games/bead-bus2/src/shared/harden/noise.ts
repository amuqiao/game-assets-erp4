// 噪声下的比较（B2-0007 §6，RS-07 §5）：L2 胜率是蒙特卡洛估计，加难的接受、撤回与停止都按成对差异与标准误判。
//   成对比较：两关 X、Y 在同一批局 g < n 上（公共随机数，同一 g 用同一子流）：Δ̂ = mean(w_Y − w_X)，
//             SE_Δ = sd(w_Y − w_X) ÷ √n（样本标准差）；「显著」⇔ |Δ̂| > z · SE_Δ（SE_Δ = 0 时即 Δ̂ ≠ 0）。
//   单关的偏难：p̂ + z · √(p̂(1 − p̂) ÷ n) < t − ε。

/** 噪声带 z（暂定，Q7-6）。 */
export const NOISE_Z = 2;

/** 前 n 局的胜率。 */
export function rateOf(perGame: Uint8Array, n = perGame.length): number {
  if (n < 1 || n > perGame.length) throw new RangeError(`rateOf: ${n} games of ${perGame.length}`);
  let wins = 0;
  for (let g = 0; g < n; g++) wins += perGame[g] as number;
  return wins / n;
}

export interface Paired {
  /** Δ̂ = mean(w_Y − w_X)。 */
  readonly delta: number;
  readonly se: number;
  readonly significant: boolean;
}

/** X、Y 在前 n 局上的成对比较。 */
export function paired(x: Uint8Array, y: Uint8Array, n: number, z = NOISE_Z): Paired {
  if (n < 2 || n > x.length || n > y.length) throw new RangeError(`paired: ${n} games of ${x.length} / ${y.length}`);
  let sum = 0;
  for (let g = 0; g < n; g++) sum += (y[g] as number) - (x[g] as number);
  const delta = sum / n;
  let ss = 0;
  for (let g = 0; g < n; g++) {
    const d = (y[g] as number) - (x[g] as number) - delta;
    ss += d * d;
  }
  const se = Math.sqrt(ss / (n - 1)) / Math.sqrt(n);
  return { delta, se, significant: se === 0 ? delta !== 0 : Math.abs(delta) > z * se };
}

/** p̂ 显著低于 t − ε（偏难，B2-0007 §6）。 */
export function significantlyHard(
  rate: number,
  games: number,
  target: number,
  tolerance: number,
  z = NOISE_Z,
): boolean {
  return rate + z * Math.sqrt((rate * (1 - rate)) / games) < target - tolerance;
}
