// 出关组件的统一登记表（B2-0010 §3）：可替换节点 = 一个接口 + 一张按名登记的表。每个实现带登记名 `key`、版本
// `version`（正整数，同输入同种子可能给出不同输出即 +1）与中文名 `title`；按名取出，名不存在明确报错，不静默回退默认。
// 骨架（操作集、硬约束的组合、停止规则、挑选规则）不登记，整体记一个骨架版本 `SKELETON_VERSION`。

/** 一个登记的实现。 */
export interface Component {
  readonly key: string;
  readonly version: number;
  readonly title: string;
}

export interface Registry<T extends Component> {
  /** 组件类别（报错用）。 */
  readonly kind: string;
  /** 登记顺序。 */
  readonly entries: readonly T[];
  readonly keys: readonly string[];
  has(key: string): boolean;
  /** 按名取出；未登记即抛 RangeError。 */
  get(key: string): T;
}

export function registry<T extends Component>(kind: string, entries: readonly T[]): Registry<T> {
  const byKey = new Map<string, T>();
  for (const entry of entries) {
    if (byKey.has(entry.key)) throw new Error(`${kind} ${entry.key} is registered twice`);
    if (!Number.isSafeInteger(entry.version) || entry.version < 1)
      throw new Error(`${kind} ${entry.key} has version ${entry.version}; versions are positive integers`);
    byKey.set(entry.key, entry);
  }
  const keys = entries.map((entry) => entry.key);
  return {
    kind,
    entries,
    keys,
    has: (key) => byKey.has(key),
    get(key) {
      const entry = byKey.get(key);
      if (entry === undefined)
        throw new RangeError(`${kind} ${key} is not registered (registered: ${keys.join(", ")})`);
      return entry;
    },
  };
}

/** 出关骨架的版本（B2-0010 §3）：操作集、约束的组合语义、停止规则、挑选规则任一处输出变化即 +1。 */
export const SKELETON_VERSION = 3;
