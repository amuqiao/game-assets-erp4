// 导出器曾用名（ADR-0043 §8）：导出器声明可带 `formerly`，api 启动时把册上登记的旧导出器换成新名，每本册写一条审计
// `ALBUM_MIGRATE_EXPORTER`。发布记录与归档内容按格式名寻址、不可改写，所以旧名只要还被任一发布记录引用，这个旧名的
// 改名就不生效，并作为配置问题（`EXPORTER_RENAME_BLOCKED`）列在首页「待处理」：先撤回这些发布，再重新发布。
import { type Audit, type ConfigChecker, type FrozenRegistry, type Tx, withContext } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import type { AlbumsService } from "../contract/index.ts";

export interface RenameAlbum {
  readonly id: string;
  readonly name: string;
  readonly exporter: string;
}

export interface BlockedAlbum {
  readonly album_id: string;
  readonly album_name: string;
  readonly format: string;
}

export interface ExporterStore {
  /** 册（删除了的也算）上登记的导出器在 `formats` 里的，按 id 序 FOR UPDATE 锁住。 */
  lockWithExporter(tx: Tx, gameId: string, formats: readonly string[]): Promise<RenameAlbum[]>;
  setExporter(tx: Tx, albumId: string, exporter: string): Promise<void>;
  /** 仍引用这些格式名的发布记录（撤回了的不算）所属的册与格式名。 */
  releasesUsing(tx: Tx, gameId: string, formats: readonly string[]): Promise<BlockedAlbum[]>;
}

type Deps = {
  readonly registry: Pick<FrozenRegistry, "games" | "game">;
  readonly store: ExporterStore;
  readonly audit: Audit;
};

/** 声明了曾用名的导出器：旧名到新名，按声明顺序。 */
export function formerNames(game: GameDeclaration): Map<string, string> {
  const renames = new Map<string, string>();
  for (const exporter of game.exporters ?? [])
    for (const old of exporter.formerly ?? []) renames.set(old, exporter.format);
  return renames;
}

/** 启动时换名；返回换了几本册（`<游戏>`→册数），被发布记录挡住的旧名不动。 */
export async function migrateExporters(tx: Tx, deps: Deps): Promise<ReadonlyMap<string, number>> {
  const migrated = new Map<string, number>();
  for (const game of deps.registry.games) {
    const renames = formerNames(game);
    if (renames.size === 0) continue;
    // 发布也要锁册。等在途发布提交后，再用独立查询读取最新的归档引用。
    const formats = [...renames.keys()];
    const albums = await deps.store.lockWithExporter(tx, game.id, formats);
    const blocked = new Set((await deps.store.releasesUsing(tx, game.id, formats)).map((b) => b.format));
    const movable = albums.filter((album) => !blocked.has(album.exporter));
    for (const album of movable) {
      const to = renames.get(album.exporter) as string;
      await deps.store.setExporter(tx, album.id, to);
      await withContext({ game_id: game.id }, () =>
        deps.audit.record(tx, {
          object: { kind: "ALBUM", id: album.id, name: album.name },
          action: "ALBUM_MIGRATE_EXPORTER",
          before: { exporter: album.exporter },
          after: { exporter: to },
        }),
      );
    }
    if (movable.length > 0) migrated.set(game.id, movable.length);
  }
  return migrated;
}

/** 旧名仍被发布记录引用、改名因此不生效：列出册与旧名，不修复、不拦截。 */
export function exporterRenameBlockedChecker(deps: Pick<Deps, "registry" | "store">): ConfigChecker {
  return {
    code: "EXPORTER_RENAME_BLOCKED",
    async check(tx, gameId) {
      const game = deps.registry.game(gameId);
      if (game === undefined) return [];
      const renames = formerNames(game);
      if (renames.size === 0) return [];
      return (await deps.store.releasesUsing(tx, gameId, [...renames.keys()])).map((b) => ({
        title: "导出器改名被已发布的册挡住",
        detail: `册「${b.album_name}」的发布记录仍用旧格式名 ${b.format}（现名 ${renames.get(b.format)}）：先撤回这些发布，再重新发布`,
        object: { kind: "ALBUM" as const, id: b.album_id, name: b.album_name },
      }));
    },
  };
}

export type ExporterMigration = AlbumsService["migrateExporters"];
