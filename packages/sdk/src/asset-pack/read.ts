// 跨运行时的素材包读取器（ADR-0044 §2、§7、§8）：给它包里的文件（路径 → 字节），按版本规则读出索引、逐个核对文件的
// 大小与 SHA-256、检查跨条目规则，返回可用的条目。不解压 ZIP（解压是调用方的事）、不用 `node:*`；SHA-256 默认用纯实现，
// 调用方可以注入更快的哈希。整包不合格（格式、major、必需扩展、跨条目规则、文件对不上）抛 `AssetPackError`，一次列全问题；
// 单条目的 schema 不合格（如认识的字段取到不认识的枚举值）只拒收该条目；不认识的种类跳过并告警。

import {
  ASSET_PACK_FILE_NAME,
  ASSET_PACK_FORMAT,
  ASSET_PACK_MAJOR,
  type AssetPackDocument,
  AssetPackHeader,
  AudioEntry,
  ENTRY_KINDS,
  ImageEntry,
  JsonEntry,
  type ResolvedEntry,
  resolveEntry,
} from "./schema.ts";
import { sha256Hex } from "./sha256.ts";
import { type AssetPackProblem, extensionProblems, selectionProblems, validateEntries } from "./validate.ts";

export type { AssetPackProblem } from "./validate.ts";

export type PackFiles = ReadonlyMap<string, Uint8Array> | Readonly<Record<string, Uint8Array>>;

export interface ReadOptions {
  /** 读者认得的扩展命名空间；`extensions_required` 里有别的就整包拒绝。默认一个也不认得。 */
  readonly extensions?: readonly string[];
  /** 接受投影（`projection` 为真）或不来自交付导出器（`delivery` 为假）的包；默认拒绝（§8 第 1 条）。 */
  readonly allowProjection?: boolean;
  /** 注入的 SHA-256（返回小写十六进制）；默认用纯实现。 */
  readonly sha256?: (bytes: Uint8Array) => string;
}

export interface RejectedEntry {
  /** 条目的键；连键都读不出时为 null。 */
  readonly key: string | null;
  readonly problems: readonly AssetPackProblem[];
}

export interface SkippedEntry {
  readonly key: string;
  readonly kind: string;
}

export interface ReadAssetPack {
  readonly asset_contract?: NonNullable<AssetPackDocument["asset_contract"]>;
  readonly selections?: NonNullable<AssetPackDocument["selections"]>;
  readonly version: string;
  readonly generator: { readonly name: string; readonly contract: string };
  readonly game_id: string;
  readonly pack: string | null;
  readonly album: {
    readonly id: string;
    readonly name: string;
    readonly revision: number;
    readonly published_at: string;
  };
  readonly manifest_digest: string | null;
  readonly delivery: boolean;
  readonly projection: boolean;
  readonly extensions_used: readonly string[];
  /** 文件齐全、核对过的条目，补全了缺省值，按 key 排序。 */
  readonly entries: readonly ResolvedEntry[];
  /** 不认识的种类（已跳过）。 */
  readonly skipped: readonly SkippedEntry[];
  /** schema 不合格的条目（已拒收）。 */
  readonly rejected: readonly RejectedEntry[];
  /** 给人看的告警（跳过的种类、拒收的条目）。 */
  readonly warnings: readonly string[];
  /** 条目的文件字节，按 `path`。 */
  readonly files: ReadonlyMap<string, Uint8Array>;
}

export class AssetPackError extends Error {
  readonly code: string;
  readonly problems: readonly AssetPackProblem[];
  constructor(problems: readonly AssetPackProblem[]) {
    const first = problems[0] as AssetPackProblem;
    super(`${first.code}：${first.message}${problems.length > 1 ? `（另有 ${problems.length - 1} 处问题）` : ""}`);
    this.name = "AssetPackError";
    this.code = first.code;
    this.problems = problems;
  }
}

const fail = (code: string, message: string): never => {
  throw new AssetPackError([{ code, message }]);
};

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function fileOf(files: PackFiles, path: string): Uint8Array | undefined {
  return files instanceof Map
    ? files.get(path)
    : Object.hasOwn(files, path)
      ? (files as Record<string, Uint8Array>)[path]
      : undefined;
}

function parseIndex(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, ""));
  } catch (error) {
    return fail("INDEX_UNREADABLE", `${ASSET_PACK_FILE_NAME} 不是合法的 UTF-8 JSON：${(error as Error).message}`);
  }
}

const issueText = (issue: { path: PropertyKey[]; message: string }) =>
  `${issue.path.length === 0 ? "" : `${issue.path.map(String).join(".")}：`}${issue.message}`;

/** 读出索引并校验包头与版本，条目原样留着。 */
function readHeader(index: unknown) {
  const object = index !== null && typeof index === "object" ? (index as Record<string, unknown>) : {};
  if (object.format !== ASSET_PACK_FORMAT) fail("NOT_AN_ASSET_PACK", `format 不是 ${ASSET_PACK_FORMAT}`);
  const version = object.version;
  const match = typeof version === "string" ? /^(\d+)\.(\d+)$/.exec(version) : null;
  if (match === null) return fail("VERSION_INVALID", `version「${String(version)}」不是 major.minor`);
  if (Number(match[1]) !== ASSET_PACK_MAJOR)
    return fail("UNSUPPORTED_MAJOR", `这个读取器只认 major ${ASSET_PACK_MAJOR}，包是 ${String(version)}`);
  const parsed = AssetPackHeader.safeParse(index);
  if (!parsed.success)
    throw new AssetPackError(parsed.error.issues.map((i) => ({ code: "HEADER_INVALID", message: issueText(i) })));
  return parsed.data;
}

export function readAssetPack(files: PackFiles, options: ReadOptions = {}): ReadAssetPack {
  const hash = options.sha256 ?? sha256Hex;
  const indexBytes = fileOf(files, ASSET_PACK_FILE_NAME);
  if (indexBytes === undefined) return fail("INDEX_MISSING", `包里没有 ${ASSET_PACK_FILE_NAME}`);
  const header = readHeader(parseIndex(indexBytes));

  const known = new Set(options.extensions ?? []);
  const unknown = header.extensions_required.filter((e) => !known.has(e));
  if (unknown.length > 0)
    throw new AssetPackError(
      unknown.map((e) => ({ code: "EXTENSION_REQUIRED_UNKNOWN", message: `包要求的扩展「${e}」这个读取器不认识` })),
    );
  if (options.allowProjection !== true && (!header.delivery || header.projection))
    fail("NOT_A_DELIVERY", "只收来自册的交付导出器、且不是投影的包（delivery 为真、projection 为假）");

  const accepted: ResolvedEntry[] = [];
  const skipped: SkippedEntry[] = [];
  const rejected: RejectedEntry[] = [];
  const warnings: string[] = [];
  for (const [index, raw] of header.entries.entries()) {
    const object = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const key = typeof object.key === "string" ? object.key : null;
    const kind = object.kind;
    if (typeof kind === "string" && !(ENTRY_KINDS as readonly string[]).includes(kind)) {
      skipped.push({ key: key ?? `#${index}`, kind });
      warnings.push(`条目「${key ?? `#${index}`}」的种类「${kind}」不认识，已跳过`);
      continue;
    }
    const parsed = (kind === "audio" ? AudioEntry : kind === "json" ? JsonEntry : ImageEntry).safeParse(raw);
    if (!parsed.success) {
      const problems = parsed.error.issues.map((i) => ({
        code: "ENTRY_INVALID",
        message: issueText(i),
        ...(key === null ? {} : { key }),
      }));
      rejected.push({ key, problems });
      warnings.push(`条目「${key ?? `#${index}`}」不合格，已拒收：${problems[0]?.message}`);
      continue;
    }
    accepted.push(resolveEntry(parsed.data));
  }

  const problems: AssetPackProblem[] = [
    ...validateEntries(accepted),
    ...selectionProblems(header, accepted),
    ...extensionProblems(accepted, header.extensions_used, header.extensions_required),
  ];
  const bytes = new Map<string, Uint8Array>();
  for (const entry of accepted) {
    const content = fileOf(files, entry.path);
    if (content === undefined) {
      problems.push({ code: "FILE_MISSING", key: entry.key, message: `包里没有文件「${entry.path}」` });
      continue;
    }
    if (content.byteLength !== entry.size_bytes)
      problems.push({
        code: "FILE_SIZE_MISMATCH",
        key: entry.key,
        message: `文件「${entry.path}」${content.byteLength} 字节，索引写的是 ${entry.size_bytes}`,
      });
    else if (hash(content) !== entry.sha256)
      problems.push({
        code: "FILE_SHA256_MISMATCH",
        key: entry.key,
        message: `文件「${entry.path}」的 SHA-256 与索引不符`,
      });
    bytes.set(entry.path, content);
  }
  if (problems.length > 0) throw new AssetPackError(problems);

  return {
    ...(header.asset_contract && { asset_contract: header.asset_contract }),
    ...(header.selections && { selections: header.selections }),
    version: header.version,
    generator: header.generator,
    game_id: header.game_id,
    pack: header.pack,
    album: header.album,
    manifest_digest: header.manifest_digest,
    delivery: header.delivery,
    projection: header.projection,
    extensions_used: header.extensions_used,
    entries: [...accepted].sort((a, b) => compare(a.key, b.key)),
    skipped,
    rejected,
    warnings,
    files: bytes,
  };
}
