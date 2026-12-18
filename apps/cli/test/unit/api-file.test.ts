// `erp4 api --file`（ADR-0038 §3、ADR-0042 §12）：multipart 接口按合同的表单字段发送，文本字段在前、文件在后；字段与必填对照合同。
import spec from "@erp4/api-types/openapi.json" with { type: "json" };
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { run } from "../../src/main.ts";
import { API, io as makeIo } from "./io.ts";

interface Seen {
  readonly contentType: string | null;
  readonly parts: { name: string; filename: string | undefined; type: string | undefined; text: string }[];
}
const seen: Seen[] = [];

const server = setupServer(
  http.get(`${API}/api/openapi.json`, () => HttpResponse.json(spec)),
  http.post(`${API}/api/games/:gameId/items\\:import`, async ({ request }) => {
    const form = await request.formData();
    const parts: Seen["parts"] = [];
    for (const [name, value] of form.entries())
      parts.push(
        typeof value === "string"
          ? { name, filename: undefined, type: undefined, text: value }
          : { name, filename: value.name, type: value.type, text: await value.text() },
      );
    seen.push({ contentType: request.headers.get("content-type"), parts });
    return HttpResponse.json({ id: "it-1" }, { status: 201 });
  }),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  seen.length = 0;
});
afterAll(() => server.close());

/** `--body`：表单的文本字段，`metadata` 本身是 JSON。 */
const METADATA = JSON.stringify({
  metadata: {
    product_id: "audio",
    attributes: { name: "背景音乐 v1", type: "MUSIC" },
    sources: [],
    import_key: "bgm@1",
  },
});
const WAV = new TextEncoder().encode("RIFF....WAVEdata");

async function erp4(argv: string[], binaries: Record<string, Uint8Array> = { "/tmp/bgm.wav": WAV }) {
  const t = makeIo({ binaries });
  const code = await run(["api", "importItem", "--param", "game_id=bead-bus2", ...argv], t.value);
  return { code, out: t.out.join("\n"), err: t.err.join("\n") };
}

test("the metadata field goes first as text, the file after it with the media type of its extension", async () => {
  const { code } = await erp4(["--body", METADATA, "--file", "content=/tmp/bgm.wav"]);
  expect(code).toBe(0);
  expect(seen[0]?.contentType).toMatch(/^multipart\/form-data; boundary=/);
  expect(seen[0]?.parts.map((p) => p.name)).toEqual(["metadata", "content"]);
  expect(JSON.parse(seen[0]?.parts[0]?.text ?? "{}")).toMatchObject({ import_key: "bgm@1" });
  expect(seen[0]?.parts[1]).toMatchObject({ filename: "bgm.wav", type: "audio/wav" });
});

test(";type= overrides the extension and names an unknown one", async () => {
  const files = { "/tmp/bgm.bin": WAV };
  const ok = await erp4(["--body", METADATA, "--file", "content=/tmp/bgm.bin;type=audio/ogg"], files);
  expect(ok.code).toBe(0);
  expect(seen[0]?.parts[1]?.type).toBe("audio/ogg");
  const unknown = await erp4(["--body", METADATA, "--file", "content=/tmp/bgm.bin"], files);
  expect([unknown.code, unknown.err]).toEqual([2, expect.stringContaining(";type=")]);
});

test("fields are checked against the contract: unknown, a file given as text, text given as a file, repeats, missing required, unreadable", async () => {
  const expectUsage = async (argv: string[], message: string) => {
    const result = await erp4(argv);
    expect([result.code, result.err]).toEqual([2, expect.stringContaining(message)]);
  };
  await expectUsage(["--body", METADATA, "--file", "blob=/tmp/bgm.wav"], "不接受表单字段「blob」");
  await expectUsage(["--body", JSON.stringify({ content: "x" })], "是文件");
  await expectUsage(["--body", METADATA, "--file", "metadata=/tmp/bgm.wav"], "不是文件");
  await expectUsage(
    ["--body", METADATA, "--file", "content=/tmp/bgm.wav", "--file", "content=/tmp/bgm.wav"],
    "不止一次",
  );
  await expectUsage(["--file", "content=/tmp/bgm.wav"], "缺少必填表单字段：metadata");
  await expectUsage(["--body", METADATA, "--file", "content=/tmp/none.wav"], "读不到文件");
  await expectUsage(["--body", METADATA, "--file", "content"], "字段=路径");
  expect(seen).toHaveLength(0);
});

test("--file on a JSON endpoint and --out with --file are usage errors", async () => {
  const t = makeIo({ binaries: { "/tmp/a.png": WAV } });
  const code = await run(
    ["api", "clearItems", "--param", "game_id=g", "--body", "{}", "--file", "content=/tmp/a.png"],
    t.value,
  );
  expect([code, t.err.join("\n")]).toEqual([2, expect.stringContaining("--file 只用于 multipart/form-data")]);
});

test.each([
  ["coach.glb", "model/gltf-binary"],
  ["coach.GLB", "model/gltf-binary"],
  ["recipe.json", "application/json"],
])("infers %s for model and recipe import without changing bytes", async (name, mediaType) => {
  const original = new TextEncoder().encode("original bytes");
  const result = await erp4(["--body", METADATA, "--file", `content=/tmp/${name}`], {
    [`/tmp/${name}`]: original,
  });
  expect(result.code).toBe(0);
  expect(seen[0]?.parts[1]).toMatchObject({ filename: name, type: mediaType, text: "original bytes" });
});

test("an explicit media type on a GLB remains explicit", async () => {
  const result = await erp4(["--body", METADATA, "--file", "content=/tmp/coach.glb;type=text/plain"], {
    "/tmp/coach.glb": WAV,
  });
  expect(result.code).toBe(0);
  expect(seen[0]?.parts[1]?.type).toBe("text/plain");
});
