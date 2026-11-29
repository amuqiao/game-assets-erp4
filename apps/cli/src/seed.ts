// `erp4 dev seed` (ADR-0038 §3): fills the development database through the api only — every item comes from a free
// Job submitted over HTTP (J3) and read back with `items:search` (I2), never written to the database directly. Each
// submission carries a fixed `Idempotency-Key`, so running the seed again replays the same Jobs (same params, same
// items) instead of producing more. Later steps take their input items from the outputs of earlier ones. Every game's
// image provider is set to the free FAKE one first (M4, under If-Match), so no seed step can buy a real image.
// card-lab gets one album (found again by name), partly filled by hand, allocated once and the plan applied once;
// bead-bus runs its whole chain (theme → artwork → levels → album allocated by the level curve → applied → published).
import type { components } from "@erp4/api-types";

type Job = components["schemas"]["Job"];
type ItemRowPage = components["schemas"]["ItemRowPage"];
type Album = components["schemas"]["Album"];
type AlbumRowPage = components["schemas"]["AlbumRowPage"];
type AlbumCells = components["schemas"]["AlbumCells"];
type ImageSettings = components["schemas"]["ImageSettings"];
type Slot = { readonly name: string; readonly requirements: { product_id: string; count: number }[] };

export type SeedMethod = "GET" | "POST" | "PUT";

/** One api answer: the parsed body and the entity tag when there is one. */
export interface SeedResponse {
  readonly body: unknown;
  readonly etag: string | null;
}

export interface SeedClient {
  /** Submits a Job under `key` and waits until it finishes; a failed or canceled Job throws. */
  readonly run: (game: string, key: string, type: string, params: Record<string, unknown>) => Promise<Job>;
  /** The ids of the items a Job produced, oldest first. */
  readonly outputs: (game: string, job: Job) => Promise<string[]>;
  /** One request of the game (`path` after `/api/games/<game>`); a refusal throws. */
  readonly request: (
    game: string,
    method: SeedMethod,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) => Promise<SeedResponse>;
  /** Waits until an accepted Job finishes; a failed or canceled one throws. */
  readonly wait: (game: string, job: Job) => Promise<Job>;
  /** One progress line. */
  readonly log: (text: string) => void;
}

export interface SeedOptions {
  readonly base: string;
  /** Waits between two reads of a running Job. */
  readonly sleep: (ms: number) => Promise<void>;
  readonly log: (text: string) => void;
  /** Reads of one Job before giving up. */
  readonly maxPolls?: number;
}

const POLL_MS = 500;
const DEFAULT_MAX_POLLS = 240;
const KEY_PREFIX = "seed-v1";

async function call(
  base: string,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<SeedResponse> {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      Accept: "application/json, application/problem+json",
      "X-Request-Id": crypto.randomUUID(),
      ...(method === "GET" ? {} : { "X-Client": "CLI" }),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const parsed: unknown = await response.json();
  if (!response.ok) {
    const problem = parsed as { code?: string; title?: string };
    throw new Error(`${method} ${path} 失败（HTTP ${response.status} ${problem.code ?? ""}）：${problem.title ?? ""}`);
  }
  return { body: parsed, etag: response.headers.get("etag") };
}

export function httpSeedClient({ base, sleep, log, maxPolls = DEFAULT_MAX_POLLS }: SeedOptions): SeedClient {
  const wait = async (game: string, submitted: Job): Promise<Job> => {
    let job = submitted;
    for (let poll = 0; job.state === "QUEUED" || job.state === "RUNNING"; poll++) {
      if (poll >= maxPolls) throw new Error(`Job ${job.id}（${job.type}）在 ${maxPolls} 次查询后仍未结束`);
      await sleep(POLL_MS);
      job = (await call(base, "GET", `/api/games/${game}/jobs/${job.id}`)).body as Job;
    }
    if (job.state !== "SUCCEEDED")
      throw new Error(`Job ${job.id}（${job.type}）${job.state}：${job.failure?.title ?? "没有失败说明"}`);
    return job;
  };
  return {
    async run(game, key, type, params) {
      const submitted = (
        await call(base, "POST", `/api/games/${game}/jobs`, { type, params }, { "Idempotency-Key": seedKey(game, key) })
      ).body as Job;
      const job = await wait(game, submitted);
      log(`  ${game} ${key}：${type} 完成，产出 ${job.outputs.count} 件`);
      return job;
    },
    async outputs(game, job) {
      const page = (
        await call(base, "POST", `/api/games/${game}/items:search`, {
          producer_job_id: [job.id],
          sort: ["created_at"],
          page_size: 200,
        })
      ).body as ItemRowPage;
      return page.items.map((item) => item.id);
    },
    request: (game, method, path, body, headers) => call(base, method, `/api/games/${game}${path}`, body, headers),
    wait,
    log,
  };
}

/** The idempotency key of a seed step: running the seed again replays it. */
export const seedKey = (game: string, key: string) => `${KEY_PREFIX}:${game}:${key}`;

const at = (ids: readonly string[], index: number, what: string): string => {
  const id = ids[index];
  if (id === undefined) throw new Error(`${what}只产出了 ${ids.length} 件，缺第 ${index + 1} 件`);
  return id;
};

/** card-lab: draws of every element, combos of two cards, decks with and without an extra card, one batch draw. */
export async function seedCardLab(client: SeedClient): Promise<void> {
  const game = "card-lab";
  const draw = async (key: string, params: Record<string, unknown>) =>
    client.outputs(game, await client.run(game, key, "card.draw", params));
  const mixed = await draw("draw-mixed", { seed: 11, count: 5 });
  const fire = await draw("draw-fire", { seed: 21, count: 5, element: "fire" });
  const water = await draw("draw-water", { seed: 31, count: 5, element: "water" });
  const earth = await draw("draw-earth", { seed: 41, count: 4, element: "earth" });
  const air = await draw("draw-air", { seed: 51, count: 4, element: "air" });

  const combo = async (key: string, title: string, lead: string, support: string) =>
    at(await client.outputs(game, await client.run(game, key, "combo.make", { title, lead, support })), 0, title);
  const tide = await combo("combo-tide", "烈焰潮汐", at(fire, 0, "火"), at(water, 0, "水"));
  const twin = await combo("combo-twin", "双焰", at(fire, 1, "火"), at(fire, 2, "火"));
  await combo("combo-gale", "风岩", at(earth, 0, "土"), at(air, 0, "风"));
  await combo("combo-mist", "迷雾", at(mixed, 0, "混抽"), at(water, 1, "水"));

  await client.run(game, "deck-storm", "deck.make", {
    title: "元素风暴",
    themes: ["fire", "water"],
    core: tide,
    extra: at(air, 1, "风"),
  });
  await client.run(game, "deck-blaze", "deck.make", { title: "纯焰", themes: ["fire"], core: twin });

  await client.run(game, "batch-casual", "card.draw_batch", {
    seed: 100,
    draws: [
      { element: "fire", count: 3 },
      { element: "earth", count: 3 },
      { element: "water", count: 2 },
    ],
    target_grade: "casual",
  });

  await seedCurveAlbum(client, [at(mixed, 1, "混抽"), at(mixed, 2, "混抽")]);
}

export const SEED_ALBUM = "种子册·档位曲线";

export interface SeedAlbum {
  readonly game: string;
  readonly name: string;
  readonly slots: readonly Slot[];
  /** Items for the first cells, set by hand while every cell is empty. */
  readonly byHand?: readonly string[];
  /** The allocator; the game's default when absent. */
  readonly allocator?: string;
  /** Publish the album once the plan is applied. */
  readonly publish?: boolean;
}

/**
 * One album, idempotent step by step: found again by name or created; the first cells filled by hand while every cell
 * is empty; one allocation under a fixed key (by album), whose plan is applied only while the album is still at the
 * plan's revision; then published when asked. An album already published is left as it is.
 */
export async function seedAlbum(client: SeedClient, spec: SeedAlbum): Promise<string> {
  const { game, name } = spec;
  const found = (await client.request(game, "GET", `/albums?q=${encodeURIComponent(name)}&page_size=50`))
    .body as AlbumRowPage;
  const existing = found.items.find((row) => row.name === name);
  const albumId =
    existing?.id ?? ((await client.request(game, "POST", "/albums", { name, slots: spec.slots })).body as Album).id;
  client.log(`  ${game} 册「${name}」${existing === undefined ? "已新建" : "已存在"}`);

  const head = await client.request(game, "GET", `/albums/${albumId}`);
  if ((head.body as Album).state === "PUBLISHED") {
    client.log(`  ${game} 册「${name}」已发布，跳过分配`);
    return albumId;
  }

  const byHand = spec.byHand ?? [];
  if (byHand.length > 0) {
    const { cells } = (await client.request(game, "GET", `/albums/${albumId}/cells`)).body as AlbumCells;
    if (cells.length >= byHand.length && cells.every((c) => c.item === null))
      await client.request(game, "POST", `/albums/${albumId}:set-cells`, {
        changes: byHand.map((item_id, i) => ({ cell_id: cells[i]?.id, expected_item_id: null, item_id })),
      });
  }

  const before = await client.request(game, "GET", `/albums/${albumId}`);
  const submitted = (
    await client.request(
      game,
      "POST",
      `/albums/${albumId}:allocate`,
      { mode: "EMPTY_ONLY", ...(spec.allocator === undefined ? {} : { allocator: spec.allocator }) },
      { "Idempotency-Key": seedKey(game, `album-allocate:${albumId}`), "If-Match": before.etag ?? "" },
    )
  ).body as Job;
  const plan = await client.wait(game, submitted);
  const revision = (plan.result as { album_revision: number }).album_revision;

  let now = await client.request(game, "GET", `/albums/${albumId}`);
  const album = now.body as Album;
  if (album.state !== "DRAFT" || album.revision !== revision)
    client.log(`  ${game} 方案 ${plan.id} 已应用过或册已变化，跳过应用`);
  else {
    now = await client.request(
      game,
      "POST",
      `/albums/${albumId}:apply-plan`,
      { job_id: plan.id },
      { "If-Match": now.etag ?? "" },
    );
    client.log(`  ${game} 方案 ${plan.id} 已应用`);
  }

  if (spec.publish === true) {
    await client.request(game, "POST", `/albums/${albumId}:publish`, undefined, { "If-Match": now.etag ?? "" });
    client.log(`  ${game} 册「${name}」已发布`);
  }
  return albumId;
}

/** card-lab's album: two slots of three cards, the first two by hand, the rest by the card's default grade curve. */
export async function seedCurveAlbum(client: SeedClient, byHand: readonly [string, string]): Promise<void> {
  await seedAlbum(client, {
    game: "card-lab",
    name: SEED_ALBUM,
    slots: [
      { name: "第 1 关", requirements: [{ product_id: "card", count: 3 }] },
      { name: "第 2 关", requirements: [{ product_id: "card", count: 3 }] },
    ],
    byHand,
  });
}

export const FAKE_IMAGE_PROVIDER = { provider: "FAKE", default_model: "fake-flat" } as const;

/** Sets the game's image provider to the free FAKE one (M4 under If-Match); left alone when it already is. */
export async function seedFakeImageProvider(client: SeedClient, game: string): Promise<void> {
  const current = await client.request(game, "GET", "/image-settings");
  const settings = current.body as ImageSettings;
  if (
    settings.provider === FAKE_IMAGE_PROVIDER.provider &&
    settings.default_model === FAKE_IMAGE_PROVIDER.default_model
  ) {
    client.log(`  ${game} 生图供应商已是 FAKE`);
    return;
  }
  if (current.etag === null) throw new Error(`GET /api/games/${game}/image-settings 没有 ETag`);
  await client.request(game, "PUT", "/image-settings", FAKE_IMAGE_PROVIDER, { "If-Match": current.etag });
  client.log(`  ${game} 生图供应商设为 FAKE（原为 ${settings.provider ?? "未设置"}）`);
}

export const BEAD_BUS_ALBUM = "种子册·难度曲线";

/** The bead-bus themes, each drawn at a side that fits the curve row of its level (p1 6–8, p2 8–12, p3 10–16). */
const BEAD_BUS_THEMES = [
  { key: "cat", theme: "小猫", theme_en: "a cat", side: 8 },
  { key: "lighthouse", theme: "灯塔", theme_en: "a lighthouse", side: 10 },
  { key: "mushroom", theme: "蘑菇", theme_en: "a mushroom", side: 12 },
] as const;

/**
 * bead-bus: three themes → one artwork each (art.generate, the FAKE provider) → levels for positions 1–3 in one batch
 * (levels.make) → an album of three one-level slots, allocated by the level curve, applied and published.
 */
export async function seedBeadBus(client: SeedClient): Promise<void> {
  const game = "bead-bus";
  const artworks: string[] = [];
  for (const t of BEAD_BUS_THEMES) {
    const themeId = at(
      await client.outputs(
        game,
        await client.run(game, `theme-${t.key}`, "theme.record", { theme: t.theme, theme_en: t.theme_en }),
      ),
      0,
      t.theme,
    );
    const art = await client.run(game, `art-${t.key}`, "art.generate", { theme: themeId, side: t.side });
    artworks.push(at(await client.outputs(game, art), 0, `${t.theme}的画作`));
  }
  await client.run(game, "levels-1-3", "levels.make", {
    entries: artworks.map((artwork, i) => ({ artwork, position: i + 1, seed: 1000 + i })),
    candidates: 16,
    count: 2,
  });
  await seedAlbum(client, {
    game,
    name: BEAD_BUS_ALBUM,
    slots: [1, 2, 3].map((n) => ({ name: `第 ${n} 关`, requirements: [{ product_id: "level", count: 1 }] })),
    allocator: "level_curve",
    publish: true,
  });
}

/**
 * example: a few notes, one continuing an earlier note, and a collection of three (a many-role source); one drawing
 * (art.draw: two optional image children) and one batch of drawings (arts.draw: the three-level tree).
 */
export async function seedExample(client: SeedClient): Promise<void> {
  const game = "example";
  const write = async (key: string, params: Record<string, unknown>) =>
    client.outputs(game, await client.run(game, key, "notes.write", params));
  const morning = await write("note-morning", { title: "晨会记录", lines: 6, mood: "CALM", count: 2 });
  const idea = await write("note-idea", { title: "灵感速记", lines: 12, mood: "BRIGHT" });
  const weekend = await write("note-weekend", { title: "周末计划", lines: 3 });
  await write("note-morning-next", { title: "晨会记录·续", lines: 4, previous: at(morning, 0, "晨会记录") });
  await client.run(game, "collection-week", "notes.collect", {
    title: "本周合集",
    notes: [at(morning, 1, "晨会记录"), at(idea, 0, "灵感速记"), at(weekend, 0, "周末计划")],
  });
  await client.run(game, "art-sunrise", "art.draw", { title: "日出", prompt: "a sunrise over the sea" });
  await client.run(game, "arts-seasons", "arts.draw", { titles: ["春", "夏", "秋"], prompt: "a season landscape" });
}

/** Each game's seed, run after its image provider is set to FAKE. */
export const SEEDS: Readonly<Record<string, (client: SeedClient) => Promise<void>>> = Object.fromEntries(
  Object.entries({ "card-lab": seedCardLab, example: seedExample, "bead-bus": seedBeadBus }).map(([game, seed]) => [
    game,
    async (client: SeedClient) => {
      await seedFakeImageProvider(client, game);
      await seed(client);
    },
  ]),
);
