// 精确转置表（B2-0007 §2）：键是定长状态字节，FNV-1a 只用来定位槽，命中必须整字节相等。哈希碰撞只会多比较几次，
// 不会把不同状态当成同一个，所以「证明无解」不受碰撞影响。开放寻址、线性探测，条目编号稠密（0..size−1），
// 每条带一个 int32 值、一个 float64 值（读数用）和一个 int32 标签（跨评估复用时记写入的代号）。扁平类型化数组，查找与插入不分配。

const EMPTY_SLOT = -1;

export class StateTable {
  readonly width: number;
  size = 0;
  private capacity: number;
  private slots: Int32Array;
  private pool: Uint8Array;
  private hashes: Int32Array;
  private ints: Int32Array;
  private reals: Float64Array;
  private tags: Int32Array;

  constructor(width: number, initialEntries = 1 << 10) {
    if (!Number.isSafeInteger(width) || width < 1) throw new RangeError(`width must be ≥ 1, got ${width}`);
    this.width = width;
    let capacity = 16;
    while (capacity < initialEntries * 2) capacity *= 2;
    this.capacity = capacity;
    this.slots = new Int32Array(capacity).fill(EMPTY_SLOT);
    const entries = capacity >> 1;
    this.pool = new Uint8Array(width * entries);
    this.hashes = new Int32Array(entries);
    this.ints = new Int32Array(entries);
    this.reals = new Float64Array(entries);
    this.tags = new Int32Array(entries);
  }

  static hash(s: Uint8Array, so: number, width: number): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < width; i++) {
      h ^= s[so + i] as number;
      h = Math.imul(h, 0x01000193);
    }
    return h | 0;
  }

  /** 条目编号，没有为 -1。 */
  find(s: Uint8Array, so: number): number {
    const slot = this.probe(s, so, StateTable.hash(s, so, this.width));
    return slot < 0 ? -1 : (this.slots[slot] as number);
  }

  /** 插入（已在则返回原编号）。 */
  insert(s: Uint8Array, so: number): number {
    const h = StateTable.hash(s, so, this.width);
    const slot = this.probe(s, so, h);
    if (slot >= 0) return this.slots[slot] as number;
    if ((this.size + 1) * 2 > this.capacity) {
      this.grow();
      return this.insert(s, so);
    }
    const id = this.size++;
    const off = id * this.width;
    for (let k = 0; k < this.width; k++) this.pool[off + k] = s[so + k] as number;
    this.hashes[id] = h;
    this.ints[id] = 0;
    this.reals[id] = 0;
    this.tags[id] = 0;
    this.slots[-1 - slot] = id;
    return id;
  }

  int(id: number): number {
    return this.ints[id] as number;
  }

  setInt(id: number, value: number): void {
    this.ints[id] = value;
  }

  real(id: number): number {
    return this.reals[id] as number;
  }

  setReal(id: number, value: number): void {
    this.reals[id] = value;
  }

  /** 条目的标签（跨评估复用的胜负表记写入时的代号）。 */
  tag(id: number): number {
    return this.tags[id] as number;
  }

  setTag(id: number, value: number): void {
    this.tags[id] = value;
  }

  /** 第 id 条的状态字节（只读视图）。 */
  key(id: number): Uint8Array {
    return this.pool.subarray(id * this.width, (id + 1) * this.width);
  }

  /** 命中返回槽号（≥ 0），否则返回 −1 − 空槽号。 */
  private probe(s: Uint8Array, so: number, h: number): number {
    const mask = this.capacity - 1;
    const w = this.width;
    for (let i = h & mask; ; i = (i + 1) & mask) {
      const e = this.slots[i] as number;
      if (e === EMPTY_SLOT) return -1 - i;
      if (this.hashes[e] !== h) continue;
      const off = e * w;
      let k = 0;
      while (k < w && this.pool[off + k] === s[so + k]) k++;
      if (k === w) return i;
    }
  }

  private grow(): void {
    const capacity = this.capacity * 2;
    const entries = capacity >> 1;
    const pool = new Uint8Array(this.width * entries);
    pool.set(this.pool);
    const hashes = new Int32Array(entries);
    hashes.set(this.hashes);
    const ints = new Int32Array(entries);
    ints.set(this.ints);
    const reals = new Float64Array(entries);
    reals.set(this.reals);
    const tags = new Int32Array(entries);
    tags.set(this.tags);
    const slots = new Int32Array(capacity).fill(EMPTY_SLOT);
    const mask = capacity - 1;
    for (let id = 0; id < this.size; id++) {
      let i = (hashes[id] as number) & mask;
      while ((slots[i] as number) !== EMPTY_SLOT) i = (i + 1) & mask;
      slots[i] = id;
    }
    this.capacity = capacity;
    this.slots = slots;
    this.pool = pool;
    this.hashes = hashes;
    this.ints = ints;
    this.reals = reals;
    this.tags = tags;
  }
}
