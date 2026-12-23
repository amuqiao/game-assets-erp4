// 确定的 exp 与 ln（ADR-0028 §2：规则不依赖超越函数的末位精度）。只用 IEEE 754 的四则运算与取整，这些在任何引擎上
// 逐位相同；模拟玩家的 softmax（B2-0008 §1.1）与 L3 的 UCB1（B2-0009 §3.2）用它们，换 Node 版本也不改关卡与报告。
// 精度约 1e-15 相对误差，足够当概率权重；不是 Math.exp / Math.log 的替身（值可能差末位）。

const LN2 = Math.LN2;

/** 2^k（k 为整数，|k| ≤ 1000）：逐次乘 2 或除以 2，结果精确。 */
function pow2(k: number): number {
  let v = 1;
  if (k >= 0) for (let i = 0; i < k; i++) v *= 2;
  else for (let i = 0; i < -k; i++) v /= 2;
  return v;
}

/** e^x。x < −700 记 0（权重可忽略）；x > 700 抛错（调用方只给 ≤ 0 或很小的数）。 */
export function detExp(x: number): number {
  if (!Number.isFinite(x)) throw new RangeError(`detExp: ${x} is not finite`);
  if (x < -700) return 0;
  if (x > 700) throw new RangeError(`detExp: ${x} is too large`);
  const k = Math.round(x / LN2);
  const r = x - k * LN2;
  // |r| ≤ ln2 / 2 ≈ 0.347：泰勒展开到 18 次，余项 < 1e-22。
  let term = 1;
  let sum = 1;
  for (let n = 1; n <= 18; n++) {
    term = (term * r) / n;
    sum += term;
  }
  return sum * pow2(k);
}

/** ln x（x > 0）。x = m · 2^e，m ∈ [1, 2)；ln m = 2·atanh((m − 1)/(m + 1))。 */
export function detLn(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) throw new RangeError(`detLn: ${x} is not a positive finite number`);
  let m = x;
  let e = 0;
  while (m >= 2) {
    m /= 2;
    e++;
  }
  while (m < 1) {
    m *= 2;
    e--;
  }
  const y = (m - 1) / (m + 1);
  const y2 = y * y;
  // y ≤ 1/3：级数 Σ y^(2n+1) / (2n+1) 取到 n = 30，余项 < 1e-30。
  let power = y;
  let sum = 0;
  for (let n = 0; n <= 30; n++) {
    sum += power / (2 * n + 1);
    power *= y2;
  }
  return 2 * sum + e * LN2;
}
