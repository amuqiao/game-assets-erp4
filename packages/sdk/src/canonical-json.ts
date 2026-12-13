// 规范 JSON：对象的键逐层排序，同一个值总是同一段文本，与建对象时的键序无关。纯函数、不用 `node:*`，所以素材包的读写
// 两端与槽位清单的摘要共用它。排序按 UTF-16 码元；交付键与字段名都是 ASCII，与 UTF-8 字节序一致（ADR-0044 §2）。

/**
 * JSON with the keys of every object sorted, no whitespace and no trailing newline; `undefined` members are dropped
 * like JSON.stringify does. The same value always gives the same text, whatever order its keys were built in.
 */
export function canonicalJson(value: unknown, space?: number): string {
  const sorted = (v: unknown): unknown => {
    if (v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map(sorted);
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .filter(([, member]) => member !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, member]) => [key, sorted(member)]),
    );
  };
  return JSON.stringify(sorted(value), null, space);
}
