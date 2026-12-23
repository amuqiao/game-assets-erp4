// Album fixtures for the editor (ADR-0037 §1): an album head of N slots (each wanting cards), its cells filled by a
// rule, and the ids of both. Checked against the contract with `satisfies`. Shared by the jsdom tests (msw) and the
// Playwright layout checks.
import type { components } from "@erp4/api-types";
import { CARD_ITEM, itemId } from "./item-fixtures.ts";

type Schemas = components["schemas"];
type ItemSummary = Extract<Schemas["ItemSummary"], { purged: false }>;

const uuid = (group: string, n: number) => `01b00000-0000-7000-${group}-${String(n).padStart(12, "0")}`;

export const ALBUM_ID = uuid("8000", 1);
export const slotId = (index: number) => uuid("8001", index);
/** The cell `position` (from 0) of slot `slot` (from 0). */
export const cellId = (slot: number, position: number) => uuid("8002", slot * 100 + position);

/** Cells per slot in these fixtures. */
export const CELLS_PER_SLOT = 3;

const ALLOWED = { allowed: true } as const;

export const NOT_PUBLISHED = {
  allowed: false,
  reason_code: "ALBUM_NOT_PUBLISHED",
  reason: "册还没有发布",
} satisfies Schemas["ActionState"];

export const PUBLISHED_EDIT = {
  allowed: false,
  reason_code: "ALBUM_PUBLISHED",
  reason: "册已发布，先撤回再修改",
} satisfies Schemas["ActionState"];

/** A draft of `slotCount` slots named 「第 N 关」, each wanting three cards. */
export const albumHead = (slotCount: number, extra: Partial<Schemas["Album"]> = {}): Schemas["Album"] => ({
  id: ALBUM_ID,
  name: "新手册",
  exporter: "zip",
  manifest: null,
  release_formats: [],
  archives: [],
  state: "DRAFT",
  revision: 1,
  slots: Array.from({ length: slotCount }, (_, index) => ({
    id: slotId(index),
    name: `第 ${index + 1} 关`,
    requirements: [{ product_id: "card", count: CELLS_PER_SLOT }],
    spec: null,
    conditions: [],
    state: "ACTIVE" as const,
    title: null,
    brief: null,
    target: `第 ${index + 1} 关`,
    part: null,
    variant: 1,
  })),
  published_at: null,
  created_at: "2026-11-29T03:00:00.000Z",
  deleted_at: null,
  actions: { edit: ALLOWED, withdraw: NOT_PUBLISHED, allocate: ALLOWED, copy: ALLOWED, delete: ALLOWED },
  ...extra,
});

/** A card item's summary as a cell holds it. */
export const cardSummary = (n: number, title = `card-${n}`): ItemSummary => ({
  id: itemId(n),
  product_id: "card",
  title,
  grade: "starter",
  recommended: false,
  thumbnail: null,
  deleted_at: null,
  purged: false,
});

/** 册格选中后读取的卡片详情，与格里的摘要使用同一身份。 */
export const cardItem = (n: number): Schemas["Item"] => ({
  ...CARD_ITEM,
  ...cardSummary(n),
  attributes: { ...CARD_ITEM.attributes, title: `card-${n}` },
});

/**
 * The cells of `album`: `fill(slot, position)` says which card fills a cell (its number), or null for an empty cell.
 * The default fills nothing.
 */
export const albumCells = (
  album: Schemas["Album"],
  fill: (slot: number, position: number) => number | null = () => null,
  actions: Partial<Schemas["AlbumCells"]["actions"]> = {},
  problems: Schemas["AlbumCells"]["problems"] = [],
): Schemas["AlbumCells"] => ({
  problems,
  review_digest: "review-fixture",
  review_album: { name: album.name, notes: [], slots: album.slots.map(({ id, name }) => ({ id, name })) },
  cells: album.slots.flatMap((slot, index) =>
    Array.from({ length: CELLS_PER_SLOT }, (_, position) => {
      const n = fill(index, position);
      return {
        id: cellId(index, position),
        slot_id: slot.id,
        product_id: "card",
        item: n === null ? null : cardSummary(n),
      };
    }),
  ),
  actions: {
    publish: { allowed: false, reason_code: "ALBUM_NOT_FULL", reason: "还有格未填" },
    export: NOT_PUBLISHED,
    ...actions,
  },
});

/** Slot 1 empty, slot 2 partial (one of three), slot 3 full, the rest empty. */
export const MIXED_FILL = (slot: number, position: number): number | null =>
  slot === 1 && position === 0 ? 1 : slot === 2 ? 10 + position : null;

/** A page of album rows for the list. */
export const albumRow = (extra: Partial<Schemas["AlbumRow"]> = {}): Schemas["AlbumRow"] => ({
  id: ALBUM_ID,
  name: "新手册",
  state: "DRAFT",
  revision: 1,
  slot_count: 3,
  fill: { cell_count: 9, filled_count: 4 },
  cover: null,
  created_at: "2026-11-29T03:00:00.000Z",
  updated_at: "2026-11-29T03:10:00.000Z",
  actions: { copy: ALLOWED, delete: ALLOWED },
  ...extra,
});

/** The platform's allocator first (every product), then card-lab's curve allocator, the default for cards. */
export const ALLOCATORS = {
  items: [
    {
      id: "recommended_first",
      title: "推荐优先",
      description: "推荐的件优先，再按最新",
      origin: "PLATFORM",
      product_ids: [],
      default: false,
    },
    {
      id: "card.curve",
      title: "档位曲线",
      description: "按档位曲线逐格挑卡",
      origin: "GAME",
      product_ids: ["card"],
      default: true,
    },
    {
      id: "deck.only",
      title: "卡组专用",
      description: "只给卡组用",
      origin: "GAME",
      product_ids: ["deck"],
      default: true,
    },
  ],
  total: 3,
  page: 1,
  page_size: 200,
} satisfies Schemas["AllocatorPage"];

/** The platform's generic ZIP first, then card-lab's exporter. */
export const EXPORTERS = {
  items: [
    { album_kind: "GENERAL", format: "zip", title: "通用 ZIP", description: "清单与原件", origin: "PLATFORM" },
    { album_kind: "LEVELS", format: "card.levels", title: "关卡包", description: "card-lab 的关卡包", origin: "GAME" },
  ],
  total: 2,
  page: 1,
  page_size: 200,
} satisfies Schemas["ExporterPage"];
