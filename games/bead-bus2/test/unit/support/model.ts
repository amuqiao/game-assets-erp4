/** 自包含三角形模型，供建模任务的接入合同验证，不启动 Blender。 */
export function modelGlb(): Uint8Array {
  const json = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: 36 }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  };
  const raw = new TextEncoder().encode(JSON.stringify(json));
  const length = Math.ceil(raw.length / 4) * 4;
  const bytes = new Uint8Array(length + 64);
  const view = new DataView(bytes.buffer);
  const fields = [
    [0, 0x46546c67],
    [4, 2],
    [8, bytes.length],
    [12, length],
    [16, 0x4e4f534a],
    [20 + length, 36],
    [24 + length, 0x004e4942],
  ] as const;
  for (const [offset, value] of fields) view.setUint32(offset, value, true);
  bytes.fill(32, 20, 20 + length);
  bytes.set(raw, 20);
  return bytes;
}
