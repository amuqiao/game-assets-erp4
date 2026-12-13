// `pnpm contract:export` 的一部分：写 JSON Schema 与示例包（ADR-0044 §7）。目录里不在生成结果中的旧文件会删掉。
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ASSET_PACK_SCHEMA_FILE, assetPackJsonSchemaText } from "../../src/asset-pack/json-schema.ts";
import { buildExamples } from "./build.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const examples = join(root, "examples/asset-pack");

mkdirSync(dirname(join(root, ASSET_PACK_SCHEMA_FILE)), { recursive: true });
writeFileSync(join(root, ASSET_PACK_SCHEMA_FILE), assetPackJsonSchemaText());

for (const group of ["positive", "negative"]) rmSync(join(examples, group), { recursive: true, force: true });
for (const example of buildExamples())
  for (const [path, bytes] of example.files) {
    mkdirSync(dirname(join(examples, path)), { recursive: true });
    writeFileSync(join(examples, path), bytes);
  }
process.stdout.write(
  `wrote ${ASSET_PACK_SCHEMA_FILE} and ${readdirSync(join(examples, "positive")).length + readdirSync(join(examples, "negative")).length} example packs\n`,
);
