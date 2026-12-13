// 素材包的合同（ADR-0044 §7）：提交的 JSON Schema 与示例包没有漂移；正样本过 schema，负样本按 `expect.json` 里 `schema_valid`
// 的标注过或不过；示例包的文件与索引一致（读取器已核对，这里只比对生成物）。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, test } from "vitest";
import { buildExamples } from "../../examples/asset-pack/build.ts";
import { ASSET_PACK_SCHEMA_FILE, assetPackJsonSchemaText } from "../../src/asset-pack/index.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string) => readFileSync(`${root}${path}`);

describe("generated files", () => {
  test("the committed JSON Schema is what the zod definition generates (run pnpm contract:export)", () => {
    expect(read(ASSET_PACK_SCHEMA_FILE).toString("utf8")).toBe(assetPackJsonSchemaText());
  });

  test("the committed example packs are what the builder generates, byte for byte", () => {
    for (const example of buildExamples())
      for (const [path, bytes] of example.files)
        expect(new Uint8Array(read(`examples/asset-pack/${path}`)), path).toEqual(bytes);
  });

  test("the schema is draft 2020-12 and its $id carries the major", () => {
    const schema = JSON.parse(read(ASSET_PACK_SCHEMA_FILE).toString("utf8"));
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.$id).toMatch(/:1$/);
  });
});

describe("the example indexes against the JSON Schema", () => {
  const ajv = new Ajv2020({ strict: false });
  const validate = ajv.compile(JSON.parse(read(ASSET_PACK_SCHEMA_FILE).toString("utf8")));
  const indexes = buildExamples().map((example) => ({
    dir: example.dir,
    expected: example.expect.schema_valid,
    index: JSON.parse(new TextDecoder().decode(example.files.get(`${example.dir}/asset-pack.json`))),
  }));

  test.each(indexes)("$dir is schema-valid: $expected", ({ index, expected }) => {
    expect(validate(index), JSON.stringify(validate.errors?.slice(0, 3))).toBe(expected);
  });
});
