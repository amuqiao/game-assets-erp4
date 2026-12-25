// What the items integration tests share: a migrated database and a bucket of their own, a small card game (every
// attribute type, single and many source roles, a two-level path, a default ladder) and the module wired as the host
// wires it, with a fake games service for deactivated products.
import { randomUUID } from "node:crypto";
import { GAMES_ERRORS, type LeftProduct } from "@erp4/mod-games";
import {
  createAudit,
  createDatabase,
  createErrorRegistry,
  createLogger,
  createPlatformRegistries,
  createS3Storage,
  type Database,
  type FrozenRegistry,
  newId,
  PLATFORM_ERRORS,
  runInContext,
  type S3Storage,
  sha256Hex,
  type Tx,
} from "@erp4/platform";
import { defineGame, defineProduct, type GameDeclaration, type GradeDeclaration } from "@erp4/sdk";
import { createTestDatabase, migrateDatabase, type TestDatabase, testServices, uniqueBucketName } from "@erp4/testkit";
import type { NewItemRow } from "../../application/ports.ts";
import { ITEMS_ERRORS } from "../../contract/errors.ts";
import type { NewItem } from "../../contract/index.ts";
import { type ItemsPartsOptions, itemsParts } from "../../module.ts";

export const GAME = "cards";

export const DEFAULT_GRADES: readonly GradeDeclaration[] = [
  { id: "epic", title: "史诗", groups: [[{ attribute: "rarity", op: "EQ", value: "SR" }]] },
  {
    id: "rare",
    title: "稀有",
    groups: [[{ attribute: "cost", op: "RANGE", value: { min: 5 } }], [{ attribute: "foil", op: "EQ", value: true }]],
  },
];

export function cardProduct(grades: readonly GradeDeclaration[] | undefined = DEFAULT_GRADES) {
  return defineProduct({
    id: "card",
    title: "卡",
    attributes: [
      { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true },
      { name: "cost", title: "费用", type: "INTEGER", constraints: { min: 0 }, required: false, source: "GIVEN" },
      { name: "power", title: "战力", type: "DECIMAL", required: false, source: "MEASURED" },
      { name: "foil", title: "闪卡", type: "BOOLEAN", required: false, source: "GIVEN" },
      {
        name: "rarity",
        title: "稀有度",
        type: "ENUM",
        enum_values: [
          { value: "N", title: "普通" },
          { value: "R", title: "稀有" },
          { value: "SR", title: "超稀有" },
        ],
        required: false,
        source: "GIVEN",
      },
      { name: "note", title: "备注", type: "STRING", required: false, source: "GIVEN" },
      { name: "tags", title: "标签", type: "LIST", item_type: "STRING", required: false, source: "GIVEN" },
      { name: "scores", title: "分数", type: "LIST", item_type: "INTEGER", required: false, source: "MEASURED" },
    ],
    title_attribute: "name",
    media: { content: ["image/png", "text/plain"] },
    ...(grades === undefined ? {} : { default_grades: grades }),
    validate_content: (content) => (content.byteLength === 0 ? ["原件为空"] : []),
  });
}

export const deckProduct = defineProduct({
  id: "deck",
  title: "卡组",
  attributes: [
    { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true },
    { name: "size", title: "张数", type: "INTEGER", required: false, source: "MEASURED" },
  ],
  title_attribute: "name",
  media: { content: ["application/json"], report: ["application/vnd.erp4.report+json"] },
  sources: [
    { role: "lead", title: "主卡", product: "card", required: false },
    { role: "extra", title: "副卡", product: "card", required: false, many: { min: 1, max: 3 } },
    { role: "art", title: "插画", product: "card", required: false },
  ],
});

export const boxProduct = defineProduct({
  id: "box",
  title: "卡盒",
  attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true }],
  title_attribute: "name",
  media: { content: ["application/json"] },
  sources: [{ role: "core", title: "卡组", product: "deck", required: false }],
});

export function cardGame(grades: readonly GradeDeclaration[] | undefined = DEFAULT_GRADES): GameDeclaration {
  return defineGame({
    id: GAME,
    title: "卡牌",
    products: [cardProduct(grades), deckProduct, boxProduct],
    jobs: [],
  });
}

export function registryOf(games: readonly GameDeclaration[]): FrozenRegistry {
  return {
    games,
    game: (id) => games.find((g) => g.id === id),
    errors: createErrorRegistry([...PLATFORM_ERRORS, ...GAMES_ERRORS, ...ITEMS_ERRORS]),
  };
}

/** The platform's `references` frozen with no other module's checker (items alone: only its own holders count). */
export function frozenReferences() {
  const registries = createPlatformRegistries();
  registries.freeze({ referenceCheckers: [], trashKinds: [], configCheckers: [], gameData: [], upgradeContracts: [] });
  return registries.references;
}

export interface Harness {
  readonly testDb: TestDatabase;
  readonly database: Database;
  readonly storage: S3Storage;
  /** Products the fake games service reports as deactivated. */
  readonly deactivated: LeftProduct[];
  /** What items asked the images service (ADR-0018 §4); ids listed in `missing` are reported not found. */
  readonly pins: {
    pinned: { item_id: string; ids: readonly string[] }[];
    unpinned: string[];
    audioPinned: { item_id: string; ids: readonly string[] }[];
    audioUnpinned: string[];
    missing: string[];
  };
  readonly images: ItemsPartsOptions["images"];
  readonly audio: ItemsPartsOptions["audio"];
  parts(games?: readonly GameDeclaration[]): ReturnType<typeof itemsParts>;
  close(): Promise<void>;
}

export async function openHarness(options: { poolMax?: number } = {}): Promise<Harness> {
  const testDb = await createTestDatabase();
  await migrateDatabase(testDb.url);
  const database = createDatabase({
    url: testDb.url,
    poolMax: options.poolMax ?? 8,
    logger: createLogger({ level: "fatal" }),
  });
  const { s3 } = testServices();
  const storage = createS3Storage({ ...s3, forcePathStyle: true, bucket: uniqueBucketName() });
  await storage.ensureBucket();
  const deactivated: LeftProduct[] = [];
  /** What items asked the images service: evidence pinned per item, items unpinned (ADR-0018 §4). */
  const pins = {
    pinned: [] as { item_id: string; ids: readonly string[] }[],
    unpinned: [] as string[],
    /** The same asked of the audio service. */
    audioPinned: [] as { item_id: string; ids: readonly string[] }[],
    audioUnpinned: [] as string[],
    missing: [] as string[],
  };
  const images = {
    pinEvidence: async (_tx: Tx, _gameId: string, itemId: string, ids: readonly string[]) => {
      pins.pinned.push({ item_id: itemId, ids });
      return ids.filter((id) => pins.missing.includes(id));
    },
    unpinItems: async (_tx: Tx, itemIds: readonly string[]) => {
      pins.unpinned.push(...itemIds);
    },
  };
  const audio = {
    pinEvidence: async (_tx: Tx, _gameId: string, itemId: string, ids: readonly string[]) => {
      pins.audioPinned.push({ item_id: itemId, ids });
      return ids.filter((id) => pins.missing.includes(id));
    },
    unpinItems: async (_tx: Tx, itemIds: readonly string[]) => {
      pins.audioUnpinned.push(...itemIds);
    },
  };
  return {
    testDb,
    database,
    storage,
    deactivated,
    pins,
    images,
    audio,
    parts: (games = [cardGame()]) => {
      const registry = registryOf(games);
      return itemsParts({
        registry,
        errors: registry.errors,
        database,
        storage,
        audit: createAudit(),
        games: {
          leftProducts: async (_tx, gameId) => (gameId === GAME ? deactivated : []),
          lockProducts: async () => undefined,
        },
        references: frozenReferences(),
        jobs: {} as never,
        images,
        audio,
        importMaxBytes: 1024 * 1024,
      });
    },
    async close() {
      storage.close();
      await database.close();
      await testDb.drop();
    },
  };
}

/** Runs `work` as a CLI request of the game (audited writes need a source). */
export function asCli<T>(work: () => Promise<T>): Promise<T> {
  return runInContext({ request_id: randomUUID(), source: "CLI", game_id: GAME }, work);
}

/** A content reference whose bytes are `text` (the object itself is not written). */
export function fileOf(text: string, mediaType = "image/png") {
  const bytes = new TextEncoder().encode(text);
  return { sha256: sha256Hex(bytes), size_bytes: bytes.byteLength, media_type: mediaType };
}

/** Registers the files in the ledger (own transaction), then creates the items through the service. */
export async function create(
  h: Harness,
  parts: ReturnType<typeof itemsParts>,
  productId: string,
  items: readonly (Partial<NewItem> & { attributes: NewItem["attributes"] })[],
  producerJobId: string | null = null,
): Promise<string[]> {
  const full = items.map((item, index) => ({
    content: fileOf(`${productId}-${index}-${randomUUID()}`, productId === "card" ? "image/png" : "application/json"),
    report: null,
    sources: [],
    recommended: false,
    ...item,
  }));
  await h.database.transaction(async (tx) => {
    for (const item of full) await parts.service.registerBlob(tx, item.content);
  });
  return asCli(() =>
    h.database.transaction(
      async (tx) =>
        await parts.service.createItems(tx, {
          game_id: GAME,
          product_id: productId,
          producer_job_id: producerJobId,
          items: full,
        }),
    ),
  ).then((ids) => [...ids]);
}

/** Inserts rows straight into the store, bypassing every check (old items, wrong JSON types). */
export async function insertRaw(
  parts: ReturnType<typeof itemsParts>,
  tx: Tx,
  productId: string,
  attributes: Record<string, unknown>,
  links: readonly { role: string; position: number; source_item_id: string }[] = [],
  mediaType = "image/png",
): Promise<string> {
  const row: NewItemRow = {
    review_status: "PENDING",
    id: newId(),
    game_id: GAME,
    product_id: productId,
    attributes,
    content: fileOf(randomUUID(), mediaType),
    report: null,
    recommended: false,
    producer_job_id: null,
    import_key: null,
  };
  await parts.items.insert(
    tx,
    [row],
    links.map((l) => ({ ...l, item_id: row.id })),
  );
  return row.id;
}
