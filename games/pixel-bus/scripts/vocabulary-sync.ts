// 离线词库同步。固定上游版本和原始校验和，按官方分类裁出所用的 CLDR 标注。
// --sync 下载并重建快照，--check 只校验本地。两种操作均不调用模型。
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "@erp4/sdk";

const ROOT = new URL("../src/server/data/vocabulary/", import.meta.url);
const sourceSchema = z.object({
  id: z.string(),
  url: z.url(),
  file: z.string().regex(/^[a-zA-Z0-9.-]+$/),
  revision: z.string(),
  upstream_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  projection: z.enum(["copy", "emoji", "annotations"]),
});
const declaration = z
  .object({ subgroups: z.record(z.string(), z.string()), sources: z.array(sourceSchema).min(1) })
  .parse(JSON.parse(readFileSync(new URL("sources.json", ROOT), "utf8")));
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const mode = process.argv.slice(2);
if (mode.length !== 1 || !["--sync", "--check"].includes(mode[0] ?? ""))
  throw Error("usage: node scripts/vocabulary-sync.ts --sync | --check");

function selectedEmoji(source: string): { text: string; keys: Set<string> } {
  let subgroup = "";
  const keys = new Set<string>();
  const lines = source.split("\n").filter((line) => {
    if (line.startsWith("# subgroup: ")) subgroup = line.slice(12);
    if (line.startsWith("#")) return true;
    if (!declaration.subgroups[subgroup]) return false;
    const match = /^([\dA-F ]+); fully-qualified\s*#/.exec(line);
    if (!match) return false;
    const points = (match[1] as string)
      .trim()
      .split(/\s+/)
      .map((point) => Number.parseInt(point, 16));
    if (points.some((point) => (point >= 0x1f3fb && point <= 0x1f3ff) || [0x2640, 0x2642].includes(point)))
      return false;
    if (points.length > 1 && points.some((point) => [0x1f468, 0x1f469].includes(point))) return false;
    keys.add(String.fromCodePoint(...points).replaceAll("\ufe0f", ""));
    return true;
  });
  return { text: lines.join("\n") + "\n", keys };
}

if (mode[0] === "--sync") {
  const downloaded = await Promise.all(
    declaration.sources.map(async (source) => {
      const response = await fetch(source.url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw Error(`${source.id}: HTTP ${response.status}`);
      const text = await response.text();
      if (sha(text) !== source.upstream_sha256) throw Error(`${source.id}: upstream digest changed`);
      return { source, text };
    }),
  );
  const emoji = downloaded.find(({ source }) => source.projection === "emoji");
  if (!emoji) throw Error("missing Unicode emoji taxonomy source");
  const selected = selectedEmoji(emoji.text);
  const snapshots = downloaded.map(({ source, text }) => {
    let content = text;
    if (source.projection === "emoji") content = selected.text;
    if (source.projection === "annotations") {
      const data = z
        .object({ annotations: z.object({ identity: z.unknown(), annotations: z.record(z.string(), z.unknown()) }) })
        .parse(JSON.parse(text));
      const entries = Object.fromEntries(
        Object.entries(data.annotations.annotations).filter(([key]) => selected.keys.has(key)),
      );
      content = JSON.stringify({ annotations: { identity: data.annotations.identity, annotations: entries } }) + "\n";
    }
    return { source, content, sha256: sha(content) };
  });
  mkdirSync(ROOT, { recursive: true });
  // 所有下载与校验完成后才落盘，任一上游失败不会覆盖现有词库。
  for (const row of snapshots) writeFileSync(new URL(row.source.file, ROOT), row.content);
  writeFileSync(
    new URL("snapshots.json", ROOT),
    JSON.stringify(
      snapshots.map(({ source, sha256 }) => ({
        id: source.id,
        file: source.file,
        upstream_sha256: source.upstream_sha256,
        sha256,
      })),
      null,
      2,
    ) + "\n",
  );
}
const { VOCABULARY, VOCAB_VERSION } = await import("../src/server/card/vocabulary.ts");
const counts = Object.fromEntries(
  [...new Set(VOCABULARY.map((term) => term.category))].map((category) => [
    category,
    VOCABULARY.filter((term) => term.category === category).length,
  ]),
);
console.log(
  JSON.stringify({ directory: fileURLToPath(ROOT), version: VOCAB_VERSION, terms: VOCABULARY.length, counts }),
);
