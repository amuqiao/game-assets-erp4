// 搜索用的分层缓冲区：第 L 层放深度 L 的节点的全部后继（每列一格），深度优先时上层不被覆盖。
// 深度不超过剩余车数（每一步发一辆车），所以层数在开搜前就确定，节点内不分配。
import type { RuleCore } from "../core/rules/core.ts";

export class Arena {
  readonly core: RuleCore;
  readonly levels: number;
  readonly buf: Uint8Array;
  /** 第 L 层各列这一步锁定的豆子数，-1 为不合法。 */
  readonly locks: Int32Array;
  /** 第 L 层合法后继的列号，按 (锁定数降序, 列号升序) 或列号升序。 */
  readonly order: Int32Array;
  private readonly k: number;
  private readonly w: number;

  constructor(core: RuleCore, levels: number) {
    this.core = core;
    this.levels = levels;
    this.k = core.columns;
    this.w = core.width;
    this.buf = new Uint8Array(levels * this.k * this.w);
    this.locks = new Int32Array(levels * this.k);
    this.order = new Int32Array(levels * this.k);
  }

  /** 所需层数：从状态 s 起最多还能走几步，再加一层。 */
  static levelsFrom(core: RuleCore, s: Uint8Array, so: number): number {
    let cars = 0;
    for (let k = 0; k < core.columns; k++) cars += core.remaining(s, so, k);
    return cars + 1;
  }

  offset(level: number, col: number): number {
    return (level * this.k + col) * this.w;
  }

  /** 生成 (src, so) 的全部合法后继放进第 `level` 层，返回个数；`byLocks` 时按锁定数降序排列。 */
  expand(src: Uint8Array, so: number, level: number, byLocks: boolean): number {
    const base = level * this.k;
    let n = 0;
    for (let col = 0; col < this.k; col++) {
      // 双车只认组首列（P2-1）：同伴那列代表同一个发车组。
      const l = this.core.isGroupLead(src, so, col)
        ? this.core.dispatchInto(src, so, col, this.buf, (base + col) * this.w)
        : -1;
      this.locks[base + col] = l;
      if (l < 0) continue;
      // 插入排序（列数 ≤ 6）：锁定数降序，同数保持列号升序。
      let i = n++;
      if (byLocks)
        while (i > 0 && (this.locks[base + (this.order[base + i - 1] as number)] as number) < l) {
          this.order[base + i] = this.order[base + i - 1] as number;
          i--;
        }
      this.order[base + i] = col;
    }
    return n;
  }
}
