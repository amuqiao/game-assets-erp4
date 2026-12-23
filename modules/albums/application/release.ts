// 正式发布分为受理、生成候选和短事务提交。归档独立于有时限的 Job 文件。
import { AppError, type ObjectStorage, sha256Hex, type Tx } from "@erp4/platform";
import { checkDraft, markPublished } from "./commands/publish-album.ts";
import { type AlbumsDeps, albumEtag, notFound, refusalError, requireGame } from "./deps.ts";
import { type ExportIo, readContents, runExport } from "./export.ts";
import type { AlbumRecord, Archive } from "./ports.ts";
import { archiveKey } from "./reclaim-archives.ts";
import { frozenRelease, releasePolicy } from "./release-formats.ts";
import { type AlbumReview, lockReview, reviewAlbum } from "./review.ts";

export const PUBLISH_JOB_TYPE = "albums.publish";
export type ArchiveStorage = Pick<ObjectStorage, "putIfAbsent" | "readBytes" | "delete">;
export interface PublishParams {
  album_id: string;
  review_digest: string;
}
const changed = () => new AppError("ALBUM_CHANGED", { detail: "审核后内容或规则已变更，请刷新草稿并重新审核" });

/**
 * 撤回或移入回收站：删除当前修订的发布记录。返回它登记的归档，调用方在改完册之后用 `unreferenceArchives` 处理台账。
 * 没有发布记录（草稿）时返回空。
 */
export async function revokeRelease(
  tx: Tx,
  deps: AlbumsDeps,
  album: AlbumRecord,
  ifMatch: string | undefined,
  action: "trash" | "withdraw",
): Promise<readonly Archive[]> {
  const frozen = frozenRelease(requireGame(deps, album.game_id), album);
  if (frozen && action === "withdraw") throw refusalError(frozen);
  if (!frozen && !album.archives.length) return [];
  if (ifMatch !== albumEtag(album)) throw new AppError("PRECONDITION_FAILED", { detail: "请指定当前发布修订的 ETag" });
  if (!album.archives.length) return [];
  await deps.store.withdrawRelease(tx, album);
  return album.archives;
}

/** 发布记录已删：锁台账行统计引用，再无修订引用的记下时刻（ADR-0026，顺序同 ADR-0018 §1）。 */
export async function unreferenceArchives(tx: Tx, deps: AlbumsDeps, archives: readonly Archive[]) {
  await deps.archives.unreference(
    tx,
    archives.map((a) => a.sha256),
  );
}

export function reviewTag(header: string | undefined) {
  if (!header) throw new AppError("PRECONDITION_REQUIRED");
  const match = /^"([a-f0-9]{64})"$/.exec(header);
  if (!match)
    throw new AppError("PRECONDITION_FAILED", { detail: "请提交已审核的 /cells 中的 review_digest，带双引号" });
  return match[1] as string;
}

async function reviewed(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  params: PublishParams,
  phase: "admit" | "prepare" | "commit",
) {
  const album =
    phase === "commit"
      ? await deps.store.lock(tx, gameId, params.album_id, "UPDATE")
      : await deps.store.find(tx, gameId, params.album_id);
  if (!album) throw notFound(params.album_id);
  const policy = releasePolicy(requireGame(deps, gameId), album);
  if (
    !policy ||
    !policy.version ||
    !policy.formats.includes(album.exporter) ||
    new Set(policy.formats).size !== policy.formats.length
  )
    throw changed();
  const review = await reviewAlbum(tx, deps, album);
  if (review.digest !== params.review_digest) {
    if (phase === "admit") throw new AppError("PRECONDITION_FAILED", { detail: "草稿或选件已变化，请重新审核" });
    throw changed();
  }
  // 交付校验可能读取原件。最终持锁阶段只重验数据库快照，绝不等待对象存储。
  if (phase !== "commit") await checkDraft(tx, deps, album);
  else if (album.deleted_at || album.state !== "DRAFT") throw changed();
  return { album, policy, review };
}

export async function admitPublish(tx: Tx, deps: AlbumsDeps, gameId: string, params: PublishParams) {
  const { album, policy } = await reviewed(tx, deps, gameId, params, "admit");
  return {
    album_revision: album.revision + 1,
    published_at: new Date().toISOString(),
    rule_version: policy.version,
    formats: [...policy.formats],
  };
}

export async function readCandidate(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  params: PublishParams,
  basis: Readonly<Record<string, unknown>>,
) {
  await deps.store.snapshot(tx);
  const { album, policy, review } = await reviewed(tx, deps, gameId, params, "prepare");
  if (album.revision + 1 !== basis.album_revision || policy.version !== basis.rule_version) throw changed();
  const next: AlbumRecord = {
    ...album,
    state: "PUBLISHED",
    revision: album.revision + 1,
    published_at: new Date(String(basis.published_at)),
  };
  const contents = [];
  for (const format of policy.formats) contents.push(await readContents(tx, deps, next, format));
  return { review, contents };
}

export async function archiveBytes(storage: ArchiveStorage, archive: Archive) {
  const bytes = await storage.readBytes(archiveKey(archive.sha256));
  if (!bytes || bytes.byteLength !== archive.size || sha256Hex(bytes) !== archive.sha256)
    throw new AppError("EXPORT_OUTPUT_INVALID", { detail: `已登记的 ${archive.format} 归档缺失或校验失败` });
  return bytes;
}

export async function prepareRelease(
  deps: AlbumsDeps,
  storage: ArchiveStorage,
  io: Omit<ExportIo, "writeFile">,
  candidate: Awaited<ReturnType<typeof readCandidate>>,
  /** 独立小事务里登记台账行；必须先于写对象（ADR-0018 §1）。 */
  register: (sha256: string, sizeBytes: number) => Promise<void>,
) {
  const archives: Archive[] = [];
  for (const read of candidate.contents) {
    io.signal.throwIfAborted();
    await runExport(
      deps,
      {
        ...io,
        writeFile: async (name, media_type, bytes) => {
          const archive = { format: read.format, size: bytes.byteLength, sha256: sha256Hex(bytes) };
          await register(archive.sha256, archive.size);
          await storage.putIfAbsent(archiveKey(archive.sha256), bytes, media_type);
          await archiveBytes(storage, archive);
          archives.push(archive);
          return { name, media_type, size_bytes: bytes.byteLength };
        },
      },
      read,
      undefined,
    );
  }
  io.signal.throwIfAborted();
  return { review: candidate.review, archives };
}

export async function commitRelease(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  params: PublishParams,
  basis: Readonly<Record<string, unknown>>,
  candidate: { review: AlbumReview; archives: Archive[] },
) {
  await lockReview(tx, deps, gameId, candidate.review);
  const { album, review, policy } = await reviewed(tx, deps, gameId, params, "commit");
  const { archives } = candidate;
  if (
    candidate.review.digest !== review.digest ||
    JSON.stringify(review.itemIds) !== JSON.stringify(candidate.review.itemIds) ||
    JSON.stringify(review.productIds) !== JSON.stringify(candidate.review.productIds) ||
    basis.album_revision !== album.revision + 1 ||
    basis.rule_version !== policy.version ||
    archives.length !== policy.formats.length ||
    archives.some(
      (a, i) =>
        a.format !== policy.formats[i] ||
        !/^[a-f0-9]{64}$/.test(a.sha256) ||
        !Number.isSafeInteger(a.size) ||
        a.size <= 0,
    )
  )
    throw changed();
  const published_at = new Date(String(basis.published_at));
  // 锁台账行并置空，再登记修订：回收复核引用时不会漏掉本修订（行已被回收则抛错）。
  await deps.archives.claim(
    tx,
    archives.map((a) => a.sha256),
  );
  await deps.store.recordRelease(tx, album, {
    review_digest: review.digest,
    rule_version: policy.version,
    item_ids: review.itemIds,
    archives,
    published_at,
  });
  const published = await markPublished(tx, deps, album, published_at);
  return { album_revision: published.revision, archives };
}
