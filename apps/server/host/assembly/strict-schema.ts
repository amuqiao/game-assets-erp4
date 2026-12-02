// Job schema 严格性（ADR-0027 §7，ADR-0008）：参数与结果里每个对象都拒绝未知字段。在已生成的 JSON Schema（input 模式）
// 上递归检查：`type: object` 节点须带 `additionalProperties: false`；`z.record` 生成的节点（带 `propertyNames`）除外，
// 它的键本来就是开放的。

/** 返回不严格的对象节点的路径（JSON Pointer，根为空串）。 */
export function nonStrictObjectPaths(schema: unknown, path = ""): string[] {
  if (Array.isArray(schema)) return schema.flatMap((entry, i) => nonStrictObjectPaths(entry, `${path}/${i}`));
  if (typeof schema !== "object" || schema === null) return [];
  const node = schema as Record<string, unknown>;
  const found: string[] = [];
  if (node.type === "object" && node.additionalProperties !== false && node.propertyNames === undefined)
    found.push(path === "" ? "(root)" : path);
  for (const [key, value] of Object.entries(node))
    found.push(...nonStrictObjectPaths(value, `${path}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`));
  return found;
}
