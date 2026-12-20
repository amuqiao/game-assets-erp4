// 只注入隔离执行器与 CLI 取数，不运行 Docker、Blender 或服务写操作。
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodePng } from "@erp4/sdk/png";
import { afterEach, expect, test, vi } from "vitest";

const artworkUrl = new URL("../../infrastructure/artwork.mjs", import.meta.url).href;
const rebakeUrl = new URL("../../infrastructure/rebake.mjs", import.meta.url).href;
const { produceArtwork, readArtworkPackage } = await import(artworkUrl);
const { rebake } = await import(rebakeUrl);
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const image = `sha256:${"a".repeat(64)}`;
const modelId = "11111111-1111-4111-8111-111111111111";
const renderId = "22222222-2222-4222-8222-222222222222";
const originalPngId = "33333333-3333-4333-8333-333333333333";
const png = encodePng({ width: 2, height: 1, data: Uint8Array.of(255, 0, 0, 255, 0, 0, 0, 0) });
function modelBytes() {
  const json = JSON.stringify({
    asset: { version: "2.0" },
    buffers: [{ byteLength: 36 }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  });
  const padded = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
  const bytes = Buffer.alloc(28 + padded.length + 36);
  [0x46546c67, 2, bytes.length, padded.length, 0x4e4f534a].forEach((value, i) => {
    bytes.writeUInt32LE(value, i * 4);
  });
  padded.copy(bytes, 20);
  bytes.writeUInt32LE(36, 20 + padded.length);
  bytes.writeUInt32LE(0x004e4942, 24 + padded.length);
  return bytes;
}
function setup() {
  const root = mkdtempSync(join(tmpdir(), "erp4-rebake-test-"));
  roots.push(root);
  const archive = join(root, "sealed");
  const output = join(root, "output");
  mkdirSync(join(archive, "package"), { recursive: true });
  const spec = {
    game_id: "demo",
    builder_id: "coach",
    version: 1,
    entry: "entry.py",
    files: ["entry.py"],
    outputs: {
      DRIVE: { size: [2, 1], model: true },
      PORTRAIT: { size: [2, 1], model: true },
    },
  };
  const seal = () => {
    writeFileSync(join(archive, "package/builder.json"), JSON.stringify(spec));
    writeFileSync(join(archive, "package/entry.py"), "# sealed input\n");
    const entries = readdirSync(join(archive, "package"))
      .sort()
      .map((name) => {
        const bytes = readFileSync(join(archive, "package", name));
        return [name, bytes.length, sha(bytes)];
      });
    const source_sha256 = sha(JSON.stringify(entries));
    writeFileSync(join(archive, "manifest.json"), JSON.stringify({ source_sha256, entries }));
    return source_sha256;
  };
  const recipe = {
    purpose: "BAKE",
    builder_id: "coach",
    version: 1,
    source_sha256: seal(),
    operation: "DRIVE",
    pixel_width: 2,
    pixel_height: 1,
    original_item_id: originalPngId,
  };
  const record = {
    id: renderId,
    model_id: modelId,
    recipe,
    image_id: image,
    model_sha256: sha(modelBytes()),
    content: { sha256: sha(png) },
  };
  const execute = vi.fn(async (..._args: unknown[]) => png);
  const calls: string[][] = [];
  const call = async (args: string[]) => {
    calls.push(args);
    if (args[0] === "listModelRenders") return JSON.stringify({ items: [record], page: 1, page_size: 100, total: 1 });
    if (args[0] !== "getItemContent") throw new Error("Unexpected API operation");
    writeFileSync(args[args.indexOf("--out") + 1] as string, modelBytes());
    return "{}";
  };
  const log = vi.fn();
  const bake = (options: object) => produceArtwork(options, execute);
  const args = ["demo", modelId, renderId, image, archive, output];
  return { root, archive, output, spec, seal, recipe, record, execute, calls, call, log, bake, args };
}

test("inspection paginates without downloads or execution", async () => {
  const f = setup();
  const call = vi.fn(async (args: string[]) => {
    const page = args.includes("page=1") ? 1 : 2;
    return JSON.stringify({
      items: page === 1 ? [{ ...f.record, id: originalPngId }] : [f.record],
      page,
      page_size: 100,
      total: 101,
    });
  });
  await rebake(f.args.slice(0, 3), { call, bake: f.bake, log: f.log });
  expect(call).toHaveBeenCalledTimes(2);
  expect(f.execute).not.toHaveBeenCalled();
  expect(existsSync(f.output)).toBe(false);
  expect(f.log.mock.calls.flat().join("\n")).toContain("<trusted-image-id> <sealed-directory> <new-output-dir>");
});

test("explicit trust rebakes only the selected operation and keeps the original receipt contract", async () => {
  const f = setup();
  await rebake(f.args, { call: f.call, bake: f.bake, log: f.log });
  expect(f.calls.map((args) => args[0])).toEqual(["listModelRenders", "getItemContent"]);
  expect(f.calls[1]).toContain(`item_id=${modelId}`);
  expect(f.calls[1]).not.toContain(`item_id=${originalPngId}`);
  expect(f.execute).toHaveBeenCalledTimes(1);
  expect(JSON.parse(Buffer.from(f.execute.mock.calls[0]?.[2] as Uint8Array).toString("utf8"))).toMatchObject({
    operation: "DRIVE",
    params: {},
  });
  expect(readdirSync(f.output).sort()).toEqual(["comparison.json", "drive.png", "model.glb", "receipt.json"]);
  const receipt = JSON.parse(readFileSync(join(f.output, "receipt.json"), "utf8"));
  expect(Object.keys(receipt).sort()).toEqual([
    "builder_id",
    "files",
    "game_id",
    "image_id",
    "model_sha256",
    "source_sha256",
    "version",
  ]);
  expect(JSON.parse(readFileSync(join(f.output, "comparison.json"), "utf8"))).toMatchObject({
    output_matches_original: true,
    render_id: renderId,
  });
});

test("the existing artwork call still generates every declared output", async () => {
  const f = setup();
  const modelPath = join(f.root, "source.glb");
  writeFileSync(modelPath, modelBytes());
  await produceArtwork({ image, archive: f.archive, modelPath, output: f.output }, f.execute);
  expect(f.execute).toHaveBeenCalledTimes(2);
  expect(readdirSync(f.output).sort()).toEqual(["drive.png", "portrait.png", "receipt.json"]);
});

test("invalid and partial command arguments fail before calling the API", async () => {
  const f = setup();
  const call = vi.fn();
  for (const args of [
    [],
    f.args.slice(0, 4),
    ["../demo", ...f.args.slice(1)],
    [...f.args.slice(0, 3), "erp4:latest", ...f.args.slice(4)],
  ])
    await expect(rebake(args, { call })).rejects.toThrow();
  expect(call).not.toHaveBeenCalled();
});

test.each(["image", "package", "operation", "dimensions", "model-required"])(
  "rejects %s mismatches before downloading the original",
  async (kind) => {
    const f = setup();
    if (kind === "image") f.args[3] = `sha256:${"b".repeat(64)}`;
    if (kind === "package") writeFileSync(join(f.archive, "package/entry.py"), "# changed\n");
    if (kind === "operation") f.recipe.operation = "MISSING";
    if (kind === "dimensions") f.recipe.pixel_width = 3;
    if (kind === "model-required") {
      f.spec.outputs.DRIVE.model = false;
      f.recipe.source_sha256 = f.seal();
    }
    await expect(rebake(f.args, { call: f.call, bake: f.bake, log: f.log })).rejects.toThrow();
    expect(f.calls).toHaveLength(1);
    expect(f.execute).not.toHaveBeenCalled();
    expect(existsSync(f.output)).toBe(false);
  },
);

test("rejects a mismatched model digest before creating output or executing", async () => {
  const f = setup();
  f.record.model_sha256 = "b".repeat(64);
  await expect(rebake(f.args, { call: f.call, bake: f.bake, log: f.log })).rejects.toThrow(
    "Original model digest mismatch",
  );
  expect(f.execute).not.toHaveBeenCalled();
  expect(existsSync(f.output)).toBe(false);
});

test("existing output and symlinked package content are refused", async () => {
  const f = setup();
  mkdirSync(f.output);
  const call = vi.fn();
  await expect(rebake(f.args, { call })).rejects.toThrow("already exists");
  expect(call).not.toHaveBeenCalled();
  rmSync(join(f.archive, "package/entry.py"));
  symlinkSync(join(f.archive, "package/builder.json"), join(f.archive, "package/entry.py"));
  expect(() => readArtworkPackage(f.archive)).toThrow("Symlink");
});

test("executor failure leaves no successful receipt or comparison", async () => {
  const f = setup();
  f.execute.mockRejectedValueOnce(new Error("BLENDER_EXECUTION_FAILED"));
  await expect(rebake(f.args, { call: f.call, bake: f.bake, log: f.log })).rejects.toThrow("BLENDER_EXECUTION_FAILED");
  expect(existsSync(join(f.output, "receipt.json"))).toBe(false);
  expect(existsSync(join(f.output, "comparison.json"))).toBe(false);
});

test("a changed PNG digest is reported separately without replacing the original", async () => {
  const f = setup();
  f.record.content.sha256 = "b".repeat(64);
  await rebake(f.args, { call: f.call, bake: f.bake, log: f.log });
  expect(JSON.parse(readFileSync(join(f.output, "comparison.json"), "utf8"))).toMatchObject({
    output_matches_original: false,
  });
  expect(f.log.mock.calls.flat().join("\n")).toContain("与原记录不同，请复核");
  expect(f.calls.every((args) => ["listModelRenders", "getItemContent"].includes(args[0] as string))).toBe(true);
});
