// GLB 的同步准入边界。仅检查自包含容器和几何引用，不代替隔离导入或完整 glTF 验证器。
import { z } from "zod";

export const GLB_MAX_BYTES = 64 * 1024 * 1024;
const JSON_MAX_BYTES = 4 * 1024 * 1024;
const COUNT_MAX = 4096;
const index = z.int().nonnegative();
const offset = index.default(0);
const entries = <T extends z.ZodType>(schema: T) => z.array(schema).max(COUNT_MAX);
const object = z.record(z.string(), z.unknown());
const schema = z.looseObject({
  asset: z.looseObject({ version: z.literal("2.0"), minVersion: z.literal("2.0").optional() }),
  buffers: z.tuple([z.looseObject({ byteLength: z.int().positive() })]),
  bufferViews: entries(
    z.looseObject({
      buffer: z.literal(0),
      byteOffset: offset,
      byteLength: z.int().positive(),
      byteStride: z.int().min(4).max(252).multipleOf(4).optional(),
    }),
  ).min(1),
  accessors: entries(
    z.looseObject({
      bufferView: index,
      byteOffset: offset,
      componentType: z.literal([5120, 5121, 5122, 5123, 5125, 5126]),
      count: z.int().positive().max(4_000_000),
      type: z.enum(["SCALAR", "VEC2", "VEC3", "VEC4", "MAT2", "MAT3", "MAT4"]),
      normalized: z.boolean().optional(),
      sparse: z.never().optional(),
    }),
  ).min(1),
  meshes: entries(
    z.looseObject({
      primitives: entries(
        z.looseObject({
          attributes: z.record(z.string(), index),
          indices: index.optional(),
          material: index.optional(),
          mode: z.int().min(0).max(6).optional(),
          targets: entries(z.record(z.string(), index)).optional(),
        }),
      ).min(1),
    }),
  ).min(1),
  materials: entries(object).default([]),
  images: entries(z.looseObject({ bufferView: index, mimeType: z.enum(["image/png", "image/jpeg"]) })).default([]),
  extensionsUsed: z.array(z.never()).optional(),
  extensionsRequired: z.array(z.never()).optional(),
});

export class GlbError extends Error {}
function refuse(message: string): never {
  throw new GlbError(message);
}

/** 避免递归栈耗尽，提前限制对象总量、深度并拒绝任何资源 URI 和扩展。 */
function checkTree(root: unknown): void {
  const pending: { value: unknown; depth: number }[] = [{ value: root, depth: 0 }];
  let count = 0;
  while (pending.length > 0) {
    const next = pending.pop();
    if (next === undefined) break;
    if (++count > 65_536 || next.depth > 64) refuse("模型 JSON 超过对象数量或深度上限");
    const value = next.value;
    if (typeof value === "number" && !Number.isFinite(value)) refuse("模型包含非有限数值");
    if (value === null || typeof value !== "object") continue;
    if (Array.isArray(value) && value.length > 65_536) refuse("模型 JSON 数组超过数量上限");
    for (const [key, child] of Object.entries(value)) {
      if (key === "uri") refuse("模型资源必须内嵌，不能包含 URI");
      if (key === "extensions" && (child === null || typeof child !== "object" || Object.keys(child).length > 0))
        refuse("首期不接受 glTF 扩展");
      pending.push({ value: child, depth: next.depth + 1 });
      if (pending.length > 65_536) refuse("模型 JSON 超过对象数量上限");
    }
  }
}

function readContainer(bytes: Uint8Array): { json: unknown; binLength: number } {
  if (bytes.length < 28 || bytes.length > GLB_MAX_BYTES) refuse("GLB 文件大小不符合准入上限");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== bytes.length
  )
    refuse("GLB 文件头、版本或总长不正确");
  const jsonLength = view.getUint32(12, true);
  if (
    view.getUint32(16, true) !== 0x4e4f534a ||
    jsonLength === 0 ||
    jsonLength > JSON_MAX_BYTES ||
    jsonLength % 4 !== 0 ||
    20 + jsonLength + 8 > bytes.length
  )
    refuse("GLB JSON 区块类型、长度或对齐不正确");
  const binStart = 20 + jsonLength;
  const binLength = view.getUint32(binStart, true);
  if (
    view.getUint32(binStart + 4, true) !== 0x004e4942 ||
    binLength % 4 !== 0 ||
    binStart + 8 + binLength !== bytes.length
  )
    refuse("GLB BIN 区块类型、长度或对齐不正确");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(20, binStart));
  } catch (error) {
    if (error instanceof TypeError) return refuse("GLB JSON 不是有效 UTF-8");
    throw error;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return refuse("GLB JSON 格式无效");
    throw error;
  }
  checkTree(json);
  return { json, binLength };
}

/** 仅返回可从原件确定的计数，不运行脚本、不读外部资源。 */
export function inspectGlb(bytes: Uint8Array): { mesh_count: number; material_count: number; primitive_count: number } {
  const container = readContainer(bytes);
  const parsed = schema.safeParse(container.json);
  if (!parsed.success) refuse("模型声明不符合自包含 GLB 静态准入范围");
  const data = parsed.data;
  const bufferLength = data.buffers[0].byteLength;
  if (bufferLength > container.binLength || container.binLength - bufferLength > 3) refuse("GLB 内嵌缓冲区长度不正确");
  for (const view of data.bufferViews) {
    if (view.byteOffset + view.byteLength > bufferLength) refuse("模型缓冲视图越界");
  }
  for (const accessor of data.accessors) {
    const view = data.bufferViews[accessor.bufferView];
    if (view === undefined) refuse("模型访问器引用了不存在的缓冲视图");
    const size =
      accessor.componentType === 5120 || accessor.componentType === 5121
        ? 1
        : accessor.componentType === 5122 || accessor.componentType === 5123
          ? 2
          : 4;
    const dimension = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 }[accessor.type];
    // 小整型矩阵的列需单独补齐，首期不接受，避免误判为紧密排列。
    if (accessor.type.startsWith("MAT") && accessor.componentType !== 5126) refuse("首期矩阵访问器仅接受浮点分量");
    const element = size * dimension;
    const stride = view.byteStride ?? element;
    if (
      stride < element ||
      accessor.byteOffset % size !== 0 ||
      (view.byteOffset + accessor.byteOffset) % size !== 0 ||
      accessor.byteOffset + stride * (accessor.count - 1) + element > view.byteLength
    )
      refuse("模型访问器长度、步长或对齐不正确");
    if (accessor.normalized && (accessor.componentType === 5126 || accessor.componentType === 5125))
      refuse("模型访问器不能归一化浮点或无符号整型分量");
  }
  let primitiveCount = 0;
  for (const mesh of data.meshes)
    for (const primitive of mesh.primitives) {
      if (++primitiveCount > COUNT_MAX) refuse("模型图元数量超过上限");
      const position = data.accessors[primitive.attributes.POSITION ?? -1];
      if (position === undefined || position.type !== "VEC3" || position.componentType !== 5126 || position.normalized)
        refuse("模型 POSITION 必须引用浮点 VEC3 访问器");
      for (const reference of Object.values(primitive.attributes)) {
        const attribute = data.accessors[reference];
        if (attribute === undefined || attribute.count !== position.count) refuse("模型顶点属性引用或数量不一致");
      }
      if (primitive.indices !== undefined) {
        const indices = data.accessors[primitive.indices];
        if (
          indices === undefined ||
          indices.type !== "SCALAR" ||
          ![5121, 5123, 5125].includes(indices.componentType) ||
          indices.normalized
        )
          refuse("模型索引访问器不正确");
      }
      if (primitive.material !== undefined && data.materials[primitive.material] === undefined)
        refuse("模型材质引用越界");
      for (const target of primitive.targets ?? [])
        for (const reference of Object.values(target)) {
          if (data.accessors[reference]?.count !== position.count) refuse("模型形变访问器引用或数量不一致");
        }
    }
  for (const image of data.images) if (data.bufferViews[image.bufferView] === undefined) refuse("模型内嵌贴图引用越界");
  return { mesh_count: data.meshes.length, material_count: data.materials.length, primitive_count: primitiveCount };
}
