// 自造小 GLB 验证准入，不读取文件、网络或 Blender。
import { describe, expect, test } from "vitest";
import { modelAsset } from "../../src/model-asset.ts";

const identity = { name: "小巴", origin: "自建", license: "原创" };
const validJson = () => ({
  asset: { version: "2.0" },
  buffers: [{ byteLength: 36 }],
  bufferViews: [{ buffer: 0, byteLength: 36 }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
});
function glb(json: unknown = validJson(), bin = new Uint8Array(36)) {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = Math.ceil(text.length / 4) * 4;
  const binLength = Math.ceil(bin.length / 4) * 4;
  const bytes = new Uint8Array(12 + 8 + jsonLength + 8 + binLength);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, bytes.length, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  bytes.fill(32, 20, 20 + jsonLength);
  bytes.set(text, 20);
  view.setUint32(20 + jsonLength, binLength, true);
  view.setUint32(24 + jsonLength, 0x004e4942, true);
  bytes.set(bin, 28 + jsonLength);
  return bytes;
}
const check = (bytes: Uint8Array) => modelAsset.validate_content?.(bytes, identity);

describe("model asset", () => {
  test("declares an import-only reusable product and measures geometry", () => {
    expect(modelAsset).toMatchObject({
      id: "model_asset",
      importable: true,
      media: { content: ["model/gltf-binary"] },
    });
    expect(modelAsset.delivery).toBeUndefined();
    expect(check(glb())).toEqual([]);
    expect(modelAsset.measure_content?.(glb())).toEqual({ mesh_count: 1, material_count: 0, primitive_count: 1 });
    const backing = new Uint8Array(glb().length + 8);
    backing.set(glb(), 4);
    expect(check(backing.subarray(4, -4))).toEqual([]);
  });

  test.each([0, 4, 8, 12, 16])("refuses corrupt container word %s", (offset) => {
    const bytes = glb();
    new DataView(bytes.buffer).setUint32(offset, 0xffffffff, true);
    expect(check(bytes)?.length).toBeGreaterThan(0);
  });

  test("refuses truncation, trailing data and malformed UTF-8", () => {
    const bytes = glb();
    expect(check(bytes.slice(0, -1))?.length).toBeGreaterThan(0);
    const trailing = new Uint8Array(bytes.length + 4);
    trailing.set(bytes);
    expect(check(trailing)?.length).toBeGreaterThan(0);
    const invalid = glb();
    invalid[20] = 0xff;
    expect(check(invalid)?.length).toBeGreaterThan(0);
    expect(check(new TextEncoder().encode("not a model"))?.length).toBeGreaterThan(0);
  });

  test.each(["https://example.com/a.bin", "../a.bin", "file:///tmp/a", "data:;base64,AA=="])(
    "refuses any URI including %s",
    (uri) => expect(check(glb({ ...validJson(), extras: { nested: [{ uri }] } }))?.length).toBeGreaterThan(0),
  );

  test.each([
    { asset: { version: "1.0" } },
    { meshes: [] },
    { buffers: [{ byteLength: 40 }] },
    { buffers: [{ byteLength: 36, uri: "model.bin" }] },
    { images: [{ bufferView: 0, mimeType: "image/png", uri: "https://example.com/texture.png" }] },
    { bufferViews: [{ buffer: 1, byteLength: 36 }] },
    { bufferViews: [{ buffer: 0, byteOffset: 32, byteLength: 36 }] },
    { accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: "VEC3" }] },
    { accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC2" }] },
    { accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", sparse: {} }] },
    { accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", byteOffset: 1 }] },
    { meshes: [{ primitives: [{ attributes: { POSITION: 4 } }] }] },
    { meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 4 }] }] },
    { extensionsUsed: ["KHR_materials_unlit"] },
    { extras: { extensions: { unknown: {} } } },
  ])("refuses invalid or unsupported structure %#", (fields) => {
    expect(check(glb({ ...validJson(), ...fields }))?.length).toBeGreaterThan(0);
  });

  test("accepts embedded textures and rejects missing image buffer views", () => {
    const json = { ...validJson(), images: [{ bufferView: 0, mimeType: "image/png" }], materials: [{}] };
    expect(check(glb(json))).toEqual([]);
    expect(modelAsset.measure_content?.(glb(json))).toMatchObject({ material_count: 1 });
    expect(check(glb({ ...json, images: [{ bufferView: 5, mimeType: "image/png" }] }))?.length).toBeGreaterThan(0);
  });

  test("refuses deeply nested, oversized JSON and non-finite numbers", () => {
    let extras: unknown = {};
    for (let i = 0; i < 100; i++) extras = { nested: extras };
    expect(check(glb({ ...validJson(), extras }))?.length).toBeGreaterThan(0);
    expect(check(glb({ ...validJson(), extras: "x".repeat(4 * 1024 * 1024) }))?.length).toBeGreaterThan(0);
    const bytes = glb({ ...validJson(), extras: "bad-number" });
    const text = new TextDecoder().decode(bytes);
    const start = text.indexOf('"bad-number"');
    bytes.set(new TextEncoder().encode("1e999      "), start);
    expect(check(bytes)?.length).toBeGreaterThan(0);
  });
  test("rejects empty attribution, excessive arrays and integer matrix accessors", () => {
    expect(modelAsset.validate_content?.(glb(), { ...identity, license: "  " })?.length).toBeGreaterThan(0);
    expect(check(glb({ ...validJson(), extras: Array.from({ length: 65_537 }, () => null) }))?.length).toBeGreaterThan(
      0,
    );
    expect(
      check(
        glb({
          ...validJson(),
          accessors: [...validJson().accessors, { bufferView: 0, componentType: 5125, count: 1, type: "MAT2" }],
        }),
      )?.length,
    ).toBeGreaterThan(0);
  });
});
