// 导出器曾用名（ADR-0043 §8）：启动时把册上的旧导出器换成新名并写审计；旧名仍被发布记录引用时不换，改列为配置问题。
import { type Audit, requireContext, runInContext, type Tx } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import {
  type BlockedAlbum,
  type ExporterStore,
  exporterRenameBlockedChecker,
  formerNames,
  migrateExporters,
  type RenameAlbum,
} from "../../application/exporter-rename.ts";

const tx = {} as Tx;
const startup = <T>(work: () => T) => runInContext({ request_id: "r1", source: "STARTUP" }, work);
const game = (formerly: Record<string, string[]>) => ({
  id: "g",
  exporters: Object.entries(formerly).map(([format, old]) => ({ format, formerly: old })),
});

function harness(albums: RenameAlbum[], blocked: BlockedAlbum[] = []) {
  const exporters = new Map(albums.map((a) => [a.id, a.exporter]));
  const audits: { game_id: string | undefined; entry: unknown }[] = [];
  const store: ExporterStore = {
    lockWithExporter: async (_t, _g, formats) =>
      albums
        .filter((a) => formats.includes(exporters.get(a.id) as string))
        .map((a) => ({ ...a, exporter: exporters.get(a.id) as string })),
    setExporter: async (_t, id, exporter) => void exporters.set(id, exporter),
    releasesUsing: async (_t, _g, formats) => blocked.filter((b) => formats.includes(b.format)),
  };
  const audit = {
    record: async (_t: Tx, entry: unknown) => void audits.push({ game_id: requireContext().game_id, entry }),
  } as unknown as Audit;
  return { store, audit, exporters, audits };
}

const registryOf = (g: ReturnType<typeof game>) =>
  ({ games: [g], game: (id: string) => (id === g.id ? g : undefined) }) as never;

describe("formerNames", () => {
  test("maps each former name to the exporter that declares it", () => {
    expect([...formerNames(game({ "a.pack": ["a.old", "a.older"], "b.pack": [] }) as never)]).toEqual([
      ["a.old", "a.pack"],
      ["a.older", "a.pack"],
    ]);
  });
});

describe("migrateExporters", () => {
  const albums: RenameAlbum[] = [
    { id: "1", name: "一", exporter: "a.old" },
    { id: "2", name: "二", exporter: "a.pack" },
    { id: "3", name: "三", exporter: "a.older" },
  ];

  test("renames albums on a former name, leaves the others, and audits each with before and after", async () => {
    const h = harness(albums);
    const migrated = await startup(() =>
      migrateExporters(tx, {
        registry: registryOf(game({ "a.pack": ["a.old", "a.older"] })),
        store: h.store,
        audit: h.audit,
      }),
    );
    expect([...h.exporters]).toEqual([
      ["1", "a.pack"],
      ["2", "a.pack"],
      ["3", "a.pack"],
    ]);
    expect([...migrated]).toEqual([["g", 2]]);
    expect(h.audits.map((a) => a.game_id)).toEqual(["g", "g"]);
    expect(h.audits.map((a) => a.entry)).toMatchObject([
      {
        object: { id: "1" },
        action: "ALBUM_MIGRATE_EXPORTER",
        before: { exporter: "a.old" },
        after: { exporter: "a.pack" },
      },
      {
        object: { id: "3" },
        action: "ALBUM_MIGRATE_EXPORTER",
        before: { exporter: "a.older" },
        after: { exporter: "a.pack" },
      },
    ]);
  });

  test("a former name still referenced by a release is not renamed; the other former name still is", async () => {
    const h = harness(albums, [{ album_id: "1", album_name: "一", format: "a.old" }]);
    await startup(() =>
      migrateExporters(tx, {
        registry: registryOf(game({ "a.pack": ["a.old", "a.older"] })),
        store: h.store,
        audit: h.audit,
      }),
    );
    expect(h.exporters.get("1")).toBe("a.old");
    expect(h.exporters.get("3")).toBe("a.pack");
    expect(h.audits).toHaveLength(1);
  });

  test("is idempotent: a second start finds nothing to rename", async () => {
    const h = harness(albums);
    const deps = { registry: registryOf(game({ "a.pack": ["a.old", "a.older"] })), store: h.store, audit: h.audit };
    await startup(() => migrateExporters(tx, deps));
    h.audits.length = 0;
    expect([...(await startup(() => migrateExporters(tx, deps)))]).toEqual([]);
    expect(h.audits).toEqual([]);
  });

  test("a game without `formerly` touches nothing", async () => {
    const h = harness(albums);
    expect([
      ...(await startup(() =>
        migrateExporters(tx, { registry: registryOf(game({ "a.pack": [] })), store: h.store, audit: h.audit }),
      )),
    ]).toEqual([]);
  });
});

describe("exporterRenameBlockedChecker", () => {
  const blocked: BlockedAlbum[] = [{ album_id: "1", album_name: "一", format: "a.old" }];

  test("lists the albums whose release records keep the former name alive", async () => {
    const h = harness([], blocked);
    const issues = await exporterRenameBlockedChecker({
      registry: registryOf(game({ "a.pack": ["a.old"] })),
      store: h.store,
    }).check(tx, "g");
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ object: { kind: "ALBUM", id: "1" } });
    expect(issues[0]?.detail).toContain("a.old");
    expect(issues[0]?.detail).toContain("a.pack");
  });

  test("reports nothing for a game without former names or one unknown to the registry", async () => {
    const h = harness([], blocked);
    const checker = exporterRenameBlockedChecker({ registry: registryOf(game({ "a.pack": [] })), store: h.store });
    expect(await checker.check(tx, "g")).toEqual([]);
    expect(await checker.check(tx, "other")).toEqual([]);
  });
});
