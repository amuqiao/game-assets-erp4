// 归档台账的写入、撤回与回收顺序（ADR-0026「正式发布与撤回」，顺序同 ADR-0018 §1）。台账与发布记录用同一个内存世界模拟，
// 假实现的判断与 SQL 一致（引用 = 发布记录里的摘要），所以顺序一错，断言就会失败。行锁与并发在 integration 测试里验证。
import type { Tx } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import { afterEach, expect, test, vi } from "vitest";
import { withdrawAlbum } from "../../application/commands/withdraw-album.ts";
import { type AlbumsDeps, albumEtag } from "../../application/deps.ts";
import * as exporting from "../../application/export.ts";
import type { AlbumRecord, Archive, ArchiveLedger } from "../../application/ports.ts";
import { archiveKey, reclaimArchives } from "../../application/reclaim-archives.ts";
import { prepareRelease } from "../../application/release.ts";
import { albumsJobTypes, RECLAIM_ARCHIVES_JOB_TYPE, RECLAIM_ARCHIVES_SCHEDULE } from "../../interface/jobs.ts";

const tx = {} as Tx;
const DAY = 24 * 60 * 60 * 1000;
const sha = (c: string) => c.repeat(64);

afterEach(() => vi.restoreAllMocks());

/** 台账、发布记录与对象存储的内存模型；`log` 按发生顺序记录。 */
function world(start: Date) {
  let now = start;
  const log: string[] = [];
  const rows = new Map<string, { size: number; since: Date | null }>();
  const releases: { album: string; revision: number; archives: Archive[] }[] = [];
  const objects = new Map<string, Uint8Array>();
  const referenced = (hash: string) => releases.some((r) => r.archives.some((a) => a.sha256 === hash));
  const row = (hash: string, action: string) => {
    const found = rows.get(hash);
    if (found === undefined) throw new Error(`missing ledger row at ${action}: ${hash}`);
    return found;
  };
  const archives: ArchiveLedger = {
    register: async (_tx, hash, size) => {
      log.push(`register:${hash[0]}`);
      const found = rows.get(hash);
      if (found === undefined) rows.set(hash, { size, since: now });
      else if (found.since !== null) found.since = now;
    },
    claim: async (_tx, hashes) => {
      log.push(`claim:${[...hashes].map((h) => h[0]).join("")}`);
      for (const hash of hashes) row(hash, "claim").since = null;
    },
    unreference: async (_tx, hashes) => {
      log.push(`unreference:${[...hashes].map((h) => h[0]).join("")}`);
      for (const hash of hashes) {
        const found = row(hash, "unreference");
        if (found.since === null && !referenced(hash)) found.since = now;
      }
    },
    lockExpired: async (_tx, cutoff, limit) => {
      const expired = [...rows]
        .filter(([, r]) => r.since !== null && r.since < cutoff)
        .slice(0, limit)
        .map(([hash]) => hash);
      for (const hash of expired) if (referenced(hash)) throw new Error("referenced archive marked unreferenced");
      return expired;
    },
    remove: async (_tx, hashes) => {
      for (const hash of hashes) rows.delete(hash);
    },
  };
  const storage = {
    putIfAbsent: async (key: string, body: Uint8Array) => {
      log.push(`put:${key.slice(-64)[0]}`);
      if (objects.has(key)) return "exists" as const;
      objects.set(key, body);
      return "created" as const;
    },
    readBytes: async (key: string) => objects.get(key) ?? null,
    delete: async (key: string) => {
      log.push(`delete:${key.slice(-64)[0]}`);
      objects.delete(key);
    },
  };
  return {
    log,
    rows,
    releases,
    objects,
    archives,
    storage,
    setNow: (value: Date) => {
      now = value;
    },
    /** 一个已发布的修订：台账行已置空、记录在、对象在。 */
    publish: (album: string, revision: number, hashes: string[]) => {
      const list = hashes.map((h) => ({ format: "f", size: 1, sha256: h }));
      for (const h of hashes) {
        rows.set(h, { size: 1, since: null });
        objects.set(archiveKey(h), new Uint8Array(1));
      }
      releases.push({ album, revision, archives: list });
      return list;
    },
  };
}

const game = { id: "g", products: [], exporters: [] } as unknown as GameDeclaration;

function withdrawFixture(w: ReturnType<typeof world>) {
  const albums = new Map<string, AlbumRecord>();
  const audited: string[] = [];
  const deps = {
    registry: { game: () => game },
    archives: w.archives,
    store: {
      lock: async (_tx: Tx, _g: string, id: string) => albums.get(id),
      withdrawRelease: async (_tx: Tx, album: AlbumRecord) => {
        w.log.push(`delete-release:${album.id}`);
        const at = w.releases.findIndex((r) => r.album === album.id && r.revision === album.revision);
        if (at < 0) throw new Error("Missing release to withdraw");
        w.releases.splice(at, 1);
      },
      update: async (_tx: Tx, id: string, change: { state?: "DRAFT" }) => {
        w.log.push(`draft:${id}`);
        const old = albums.get(id) as AlbumRecord;
        const next = { ...old, state: change.state ?? old.state, revision: old.revision + 1, archives: [] };
        albums.set(id, next);
        return next;
      },
    },
    audit: { record: async (_tx: Tx, entry: { action: string }) => void audited.push(entry.action) },
  } as unknown as AlbumsDeps;
  const add = (id: string, revision: number, list: Archive[]) => {
    albums.set(id, {
      id,
      game_id: "g",
      name: id,
      exporter: "zip",
      manifest: null,
      state: "PUBLISHED",
      content_version: 0,
      archives: list,
      revision,
      published_at: new Date(),
      created_at: new Date(),
      updated_at: new Date(),
      deleted_at: null,
    });
    return albumEtag({ id, revision });
  };
  return { deps, add, audited, album: (id: string) => albums.get(id) as AlbumRecord };
}

test("publishing registers the ledger row before the object is written, and a failed write still leaves the row", async () => {
  const w = world(new Date("2026-12-01T00:00:00Z"));
  vi.spyOn(exporting, "runExport").mockImplementation((async (_deps: unknown, io: exporting.ExportIo) => {
    await io.writeFile("a.zip", "application/zip", new Uint8Array([1, 2, 3]));
    return { value: {}, files: [] };
  }) as unknown as typeof exporting.runExport);
  const candidate = { review: {}, contents: [{ format: "f" }] } as unknown as Parameters<typeof prepareRelease>[3];
  const io = { signal: new AbortController().signal } as unknown as Parameters<typeof prepareRelease>[2];
  const register = (hash: string, size: number) => w.archives.register(tx, hash, size);
  const prepared = await prepareRelease({} as AlbumsDeps, w.storage, io, candidate, register);
  const hash = prepared.archives[0]?.sha256 as string;
  expect(w.log).toEqual([`register:${hash[0]}`, `put:${hash[0]}`]);
  expect(w.rows.get(hash)?.since).not.toBeNull();

  // 写对象失败：台账已登记，期满后照常回收，不会成为孤儿。
  const failing = world(new Date("2026-12-01T00:00:00Z"));
  failing.storage.putIfAbsent = async () => {
    throw new Error("storage down");
  };
  await expect(
    prepareRelease({} as AlbumsDeps, failing.storage, io, candidate, (h, s) => failing.archives.register(tx, h, s)),
  ).rejects.toThrow("storage down");
  expect([...failing.rows.values()]).toHaveLength(1);
});

test("registering never clears a referenced row and refreshes an unreferenced one", async () => {
  const w = world(new Date("2026-12-01T00:00:00Z"));
  w.publish("a", 1, [sha("a")]);
  w.rows.set(sha("b"), { size: 1, since: new Date("2026-11-01T00:00:00Z") });
  w.setNow(new Date("2026-12-10T00:00:00Z"));
  await w.archives.register(tx, sha("a"), 1);
  await w.archives.register(tx, sha("b"), 1);
  expect(w.rows.get(sha("a"))?.since).toBeNull();
  expect(w.rows.get(sha("b"))?.since).toEqual(new Date("2026-12-10T00:00:00Z"));
});

test("withdrawing deletes the release, restores the draft, then marks the archive unreferenced; audit is ALBUM_WITHDRAW", async () => {
  const w = world(new Date("2026-12-02T00:00:00Z"));
  const f = withdrawFixture(w);
  const list = w.publish("a", 3, [sha("a"), sha("b")]);
  const etag = f.add("a", 3, list);
  w.log.length = 0;
  const result = await withdrawAlbum(tx, f.deps, "g", "a", etag);
  expect(result).toMatchObject({ state: "DRAFT", archives: [] });
  expect(w.releases).toEqual([]);
  expect(w.log).toEqual(["delete-release:a", "draft:a", "unreference:ab"]);
  expect(w.rows.get(sha("a"))?.since).toEqual(new Date("2026-12-02T00:00:00Z"));
  expect(w.rows.get(sha("b"))?.since).toEqual(new Date("2026-12-02T00:00:00Z"));
  expect(f.audited).toEqual(["ALBUM_WITHDRAW"]);
});

test("an archive shared by two revisions is not marked until the last one is withdrawn", async () => {
  const w = world(new Date("2026-12-02T00:00:00Z"));
  const f = withdrawFixture(w);
  const first = w.publish("a", 3, [sha("a"), sha("b")]);
  const second = w.publish("b", 5, [sha("a")]);
  const etagA = f.add("a", 3, first);
  const etagB = f.add("b", 5, second);
  await withdrawAlbum(tx, f.deps, "g", "a", etagA);
  expect(w.rows.get(sha("a"))?.since).toBeNull();
  expect(w.rows.get(sha("b"))?.since).not.toBeNull();
  w.setNow(new Date("2026-12-03T00:00:00Z"));
  await withdrawAlbum(tx, f.deps, "g", "b", etagB);
  expect(w.rows.get(sha("a"))?.since).toEqual(new Date("2026-12-03T00:00:00Z"));
});

test("reclaim deletes only the expired unreferenced archives (object, then row)", async () => {
  const w = world(new Date("2026-12-10T00:00:00Z"));
  w.publish("a", 1, [sha("a")]);
  for (const [hash, since] of [
    [sha("b"), new Date("2026-12-08T00:00:00Z")],
    [sha("c"), new Date("2026-12-09T12:00:00Z")],
  ] as const) {
    w.rows.set(hash, { size: 1, since });
    w.objects.set(archiveKey(hash), new Uint8Array(1));
  }
  const cutoff = new Date(new Date("2026-12-10T00:00:00Z").getTime() - DAY);
  const reclaimed = await reclaimArchives(tx, w, { unreferencedBefore: cutoff, limit: 500 });
  expect(reclaimed).toEqual([sha("b")]);
  expect(w.log).toEqual(["delete:b"]);
  expect([...w.rows.keys()].sort()).toEqual([sha("a"), sha("c")]);
  expect([...w.objects.keys()].sort()).toEqual([archiveKey(sha("a")), archiveKey(sha("c"))]);
});

test("the reclaim Job works batch by batch until a short one, one day back from the accepted time", async () => {
  const cutoffs: Date[] = [];
  const sizes = [500, 7];
  let transactions = 0;
  const deleted: string[] = [];
  const archives = {
    lockExpired: async (_tx: Tx, cutoff: Date, limit: number) => {
      expect(limit).toBe(500);
      cutoffs.push(cutoff);
      const batch = cutoffs.length * 1000;
      return Array.from({ length: sizes.shift() ?? 0 }, (_, i) => (batch + i).toString(16).padStart(64, "0"));
    },
    remove: async () => {},
  } as unknown as ArchiveLedger;
  const { types } = albumsJobTypes({
    deps: { archives } as unknown as AlbumsDeps,
    database: {
      transaction: async <T>(work: (t: Tx) => Promise<T>) => {
        transactions += 1;
        return work(tx);
      },
    },
    storage: {
      putIfAbsent: async () => "created",
      readBytes: async () => null,
      delete: async (k: string) => void deleted.push(k),
    },
    zip: async () => new Uint8Array(),
    encodeImage: (() => {
      throw new Error("unused");
    }) as never,
  });
  const reclaim = types.find((t) => t.type === RECLAIM_ARCHIVES_JOB_TYPE);
  if (reclaim === undefined || reclaim.execution !== "LEAF") throw new Error("reclaim type missing");
  expect(reclaim.visibility).toBe("INTERNAL");
  const accepted = new Date("2026-12-10T00:00:00Z");
  const execute = reclaim.execute as (ctx: unknown, params: { retention_days: number }) => Promise<unknown>;
  expect(await execute({ now: () => accepted }, { retention_days: 1 })).toEqual({ reclaimed: 507 });
  expect(transactions).toBe(2);
  expect(deleted).toHaveLength(507);
  expect(deleted[0]).toBe(archiveKey((1000).toString(16).padStart(64, "0")));
  expect(new Set(cutoffs.map((c) => c.toISOString()))).toEqual(new Set(["2026-12-09T00:00:00.000Z"]));
  expect(RECLAIM_ARCHIVES_SCHEDULE).toMatchObject({
    scope: "PLATFORM",
    job: { type: RECLAIM_ARCHIVES_JOB_TYPE, params: { retention_days: 1 } },
  });
});
