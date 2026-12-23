import type { GameDeclaration } from "@erp4/sdk";
import { ASSET_PACK } from "./asset-pack.ts";
import type { AlbumRecord } from "./ports.ts";

export function releasePolicy(game: GameDeclaration, album: AlbumRecord) {
  if (album.manifest?.contract_digest) return { version: "asset-pack/1", formats: [ASSET_PACK] };
  return game.exporters?.find((e) => e.format === album.exporter)?.release;
}

export function releaseFormats(game: GameDeclaration, album: AlbumRecord) {
  if (album.archives.length) return album.archives.map((a) => a.format);
  return [...(releasePolicy(game, album)?.formats ?? [])];
}

/** 缺少归档的历史发布不能导出或直接撤回，允许复制、按修订移入回收站。 */
export function frozenRelease(game: GameDeclaration, album: AlbumRecord) {
  return album.state === "PUBLISHED" && !album.archives.length && releasePolicy(game, album)
    ? { code: "ALBUM_CHANGED", reason: "该发布没有归档包，请复制成新草稿后重新发布" }
    : null;
}
