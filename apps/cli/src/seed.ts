// `erp4 dev seed` (ADR-0038 §3): fills the development database through the api only — every item comes from a free
// Job submitted over HTTP (J3) and read back with `items:search` (I2), never written to the database directly. Each
// submission carries a fixed `Idempotency-Key`, so running the seed again replays the same Jobs (same params, same
// items) instead of producing more. Later steps take their input items from the outputs of earlier ones. Every game's
// image provider is set to the free FAKE one first (M4, under If-Match), so no seed step can buy a real image.
// card-lab gets one album (found again by name), partly filled by hand, allocated once and the plan applied once;
// bead-bus runs its whole chain (theme → artwork → levels → album allocated by the level curve → applied → published).
// bead-bus2 同样走完整条链（预设主题 → 17×18 画作 → 按规格预设批量与单关出关 → 曲线分配 → 应用 → 发布），生图模型用
// fake-multi；画作先扩写提示词（B2-0005 §3.2），文本模型设为假供应商 fake-schema（ADR-0019 §11）。
// M5 起 card-lab 还写回收站数据（删除的件与册）与定时（补货定时立即执行一次、一次性定时），按名称或库内状态判断是否已写过。
import type { components } from "@erp4/api-types";

type Job = components["schemas"]["Job"];
type ItemRowPage = components["schemas"]["ItemRowPage"];
type Album = components["schemas"]["Album"];
type AlbumRowPage = components["schemas"]["AlbumRowPage"];
type AlbumCells = components["schemas"]["AlbumCells"];
type ImageSettings = components["schemas"]["ImageSettings"];
type TextSettings = components["schemas"]["TextSettings"];
type Schedule = components["schemas"]["Schedule"];
type ScheduleInput = components["schemas"]["ScheduleInput"];
type SchedulePage = components["schemas"]["SchedulePage"];
type TrashEntryPage = components["schemas"]["TrashEntryPage"];
type PresetPage = components["schemas"]["PresetPage"];
type BatchResult = components["schemas"]["BatchResult"];
type Slot = { readonly name: string; readonly requirements: { product_id: string; count: number }[] };

export type SeedMethod = "GET" | "POST" | "PUT" | "DELETE";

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
  // 204（删除成功）没有响应体。
  const parsed: unknown = response.status === 204 ? null : await response.json();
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

/**
 * card-lab: draws of every element, combos of two cards, decks with and without an extra card, one batch draw, the
 * curve album; then the trash (M5: a deleted album and deleted items) and the schedules (M5: a restocking schedule
 * triggered once, and a one-off schedule).
 */
export async function seedCardLab(client: SeedClient, now: Date = new Date()): Promise<void> {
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
  await seedCardLabTrash(client);
  await seedCardLabSchedules(client, now);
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

export const TRASH_ALBUM = "种子册·已删除";

/**
 * card-lab 的回收站数据（M5）：抽 3 张卡、用前两张做一个组合；建一册把第 3 张放进格里，删册；再一批删掉组合与 3 张卡
 * （I9，服务端先删产物后删来源）。于是回收站里有一册（单独恢复时列出被清空的格）和一条来源链。可重复运行：这批卡已不在
 * 库里（已删或已清除）就整步跳过；册已在回收站就不再建。用户从回收站恢复过的，再跑一次会重新删掉。
 */
export async function seedCardLabTrash(client: SeedClient): Promise<void> {
  const game = "card-lab";
  const cards = await client.outputs(game, await client.run(game, "draw-trash", "card.draw", { seed: 61, count: 3 }));
  if (cards.length === 0) {
    client.log(`  ${game} 待删的卡已不在库里，跳过回收站数据`);
    return;
  }
  const combo = await client.outputs(
    game,
    await client.run(game, "combo-trash", "combo.make", {
      title: "待删双卡",
      lead: at(cards, 0, "待删的卡"),
      support: at(cards, 1, "待删的卡"),
    }),
  );
  // 先删册：册不再持有第 3 张卡，这批件才能删。
  await seedTrashAlbum(client, at(cards, 2, "待删的卡"));
  const ids = [...combo, ...cards];
  const { results } = (await client.request(game, "POST", "/items:batch-delete", { item_ids: ids }))
    .body as BatchResult;
  const refused = results.filter((r) => r.status !== 204);
  if (refused.length > 0)
    throw new Error(
      `批量删除有 ${refused.length} 件失败：${refused.map((r) => `${r.id} ${r.problem?.code ?? r.status}`).join("、")}`,
    );
  client.log(`  ${game} 已删除 ${ids.length} 件进回收站`);
}

/** 回收站里的那一册：已在回收站则跳过；否则找回或新建，空册时把 `item` 放进第一格，再删除（If-Match）。 */
async function seedTrashAlbum(client: SeedClient, item: string): Promise<void> {
  const game = "card-lab";
  const name = TRASH_ALBUM;
  const trashed = (await client.request(game, "GET", `/trash-entries?kind=ALBUM&q=${encodeURIComponent(name)}`))
    .body as TrashEntryPage;
  if (trashed.items.some((entry) => entry.title === name)) {
    client.log(`  ${game} 册「${name}」已在回收站`);
    return;
  }
  const found = (await client.request(game, "GET", `/albums?q=${encodeURIComponent(name)}&page_size=50`))
    .body as AlbumRowPage;
  const albumId =
    found.items.find((row) => row.name === name)?.id ??
    (
      (
        await client.request(game, "POST", "/albums", {
          name,
          slots: [{ name: "第 1 关", requirements: [{ product_id: "card", count: 2 }] }],
        })
      ).body as Album
    ).id;
  const { cells } = (await client.request(game, "GET", `/albums/${albumId}/cells`)).body as AlbumCells;
  const first = cells[0];
  if (first !== undefined && cells.every((c) => c.item === null))
    await client.request(game, "POST", `/albums/${albumId}:set-cells`, {
      changes: [{ cell_id: first.id, expected_item_id: null, item_id: item }],
    });
  const head = await client.request(game, "GET", `/albums/${albumId}`);
  if (head.etag === null) throw new Error(`GET /api/games/${game}/albums/${albumId} 没有 ETag`);
  await client.request(game, "DELETE", `/albums/${albumId}`, undefined, { "If-Match": head.etag });
  client.log(`  ${game} 册「${name}」已删除进回收站`);
}

export const RESTOCK_SCHEDULE = "种子定时·卡牌补货";
export const ONCE_SCHEDULE = "种子定时·一次性抽卡";

/** 一次性定时的执行时刻：`now` 之后 7 天，取整到分钟（ONCE 须是整分钟、在一年内）。 */
export function onceAt(now: Date): string {
  const at = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  at.setUTCSeconds(0, 0);
  return at.toISOString();
}

/**
 * card-lab 的定时（M5）：补货定时（每天 9 点，卡少于 40 张时抽 5 张），立即执行一次（S10，固定防重键，重跑只重放），
 * 让执行记录与 Job 有数据；一次性定时（7 天后抽 3 张火卡）。按名称找回，已存在就不再建。
 */
export async function seedCardLabSchedules(client: SeedClient, now: Date): Promise<void> {
  const game = "card-lab";
  const restock = await seedSchedule(client, game, {
    name: RESTOCK_SCHEDULE,
    rule: { kind: "RECURRING", cron: "0 9 * * *", timezone: "Asia/Shanghai" },
    job: { type: "card.draw", params: { seed: 71, count: 5 } },
    condition: { kind: "ITEMS_STOCK_BELOW", product_id: "card", threshold: 40 },
  });
  const triggered = (
    await client.request(game, "POST", `/schedules/${restock}:trigger`, undefined, {
      "Idempotency-Key": seedKey(game, `schedule-trigger:${restock}`),
    })
  ).body as Job;
  const job = await client.wait(game, triggered);
  client.log(`  ${game} 定时「${RESTOCK_SCHEDULE}」立即执行：Job ${job.id} 产出 ${job.outputs.count} 件`);
  await seedSchedule(client, game, {
    name: ONCE_SCHEDULE,
    rule: { kind: "ONCE", at: onceAt(now) },
    job: { type: "card.draw", params: { seed: 81, count: 3, element: "fire" } },
  });
}

/** 一个用户定时：按名称找回或新建，返回 id。 */
async function seedSchedule(client: SeedClient, game: string, input: ScheduleInput): Promise<string> {
  const found = (await client.request(game, "GET", `/schedules?q=${encodeURIComponent(input.name)}&page_size=50`))
    .body as SchedulePage;
  const existing = found.items.find((row) => row.name === input.name);
  if (existing !== undefined) {
    client.log(`  ${game} 定时「${input.name}」已存在`);
    return existing.id;
  }
  const created = (await client.request(game, "POST", "/schedules", input)).body as Schedule;
  client.log(`  ${game} 定时「${input.name}」已新建`);
  return created.id;
}

export const FAKE_PROVIDER = "FAKE";
/** 假供应商的默认模型；bead-bus2 用多色主体图 `fake-multi`（画作按预设尺寸的颜色区间准入）。 */
export const FAKE_MODEL = "fake-flat";

/** Sets the game's image provider to the free FAKE one with `model` (M4 under If-Match); left alone when it already is. */
export async function seedFakeImageProvider(
  client: SeedClient,
  game: string,
  model: string = FAKE_MODEL,
): Promise<void> {
  const current = await client.request(game, "GET", "/image-settings");
  const settings = current.body as ImageSettings;
  if (settings.provider === FAKE_PROVIDER && settings.default_model === model) {
    client.log(`  ${game} 生图供应商已是 FAKE（${model}）`);
    return;
  }
  if (current.etag === null) throw new Error(`GET /api/games/${game}/image-settings 没有 ETag`);
  await client.request(
    game,
    "PUT",
    "/image-settings",
    { provider: FAKE_PROVIDER, default_model: model },
    { "If-Match": current.etag },
  );
  client.log(`  ${game} 生图供应商设为 FAKE（${model}，原为 ${settings.provider ?? "未设置"}）`);
}

/** 假文本模型（ADR-0019 §11）：按请求的 JSON Schema 造确定性实例。 */
export const FAKE_TEXT_MODEL = "fake-schema";

/** Sets the game's text provider to the free FAKE one (X2 under If-Match); left alone when it already is. */
export async function seedFakeTextProvider(client: SeedClient, game: string): Promise<void> {
  const current = await client.request(game, "GET", "/text-settings");
  const settings = current.body as TextSettings;
  if (settings.provider === FAKE_PROVIDER && settings.default_model === FAKE_TEXT_MODEL) {
    client.log(`  ${game} 文本模型已是 FAKE（${FAKE_TEXT_MODEL}）`);
    return;
  }
  if (current.etag === null) throw new Error(`GET /api/games/${game}/text-settings 没有 ETag`);
  await client.request(
    game,
    "PUT",
    "/text-settings",
    { provider: FAKE_PROVIDER, default_model: FAKE_TEXT_MODEL },
    { "If-Match": current.etag },
  );
  client.log(`  ${game} 文本模型设为 FAKE（${FAKE_TEXT_MODEL}，原为 ${settings.provider ?? "未设置"}）`);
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

export const BEAD_BUS2_ALBUM = "种子册·珠车 2";

/** bead-bus2 的主题：三条预设，各出一张 17×18 画作（fake-multi 画的是白底单主体，只有留空构图的 17×18 能准入）。 */
const BEAD_BUS2_THEMES = [
  { key: "fox", preset: "theme_fox_firetruck" },
  { key: "unicorn", preset: "theme_unicorn_umbrella" },
  { key: "pig", preset: "theme_pig_submarine" },
] as const;
const BEAD_BUS2_SIZE = "s17x18";

/**
 * bead-bus2：三条预设主题 → 每条一张 17×18 画作（假供应商 fake-multi）→ 三张画作按规格预设 `easy` 一次批量出关（显式
 * 批量种子）、独角兽再按 `regular` 单关出关 → 一册一关（曲线第 1 行：入门 17×18）按难度曲线分配、应用、发布。出关按规格 +
 * 种子生产，档位由阶梯在建件时判（B2-0011）；批量的产出取自结果的 `selected`（件由各条目的出关产出，不挂在批量上）。
 */
export async function seedBeadBus2(client: SeedClient): Promise<void> {
  const game = "bead-bus2";
  const presets = ((await client.request(game, "GET", "/presets?page_size=200")).body as PresetPage).items;
  const artworks = new Map<string, string>();
  for (const t of BEAD_BUS2_THEMES) {
    const preset = presets.find((p) => p.key === t.preset);
    if (preset === undefined) throw new Error(`${game} 没有预设 ${t.preset}`);
    const theme = at(
      await client.outputs(game, await client.run(game, `theme-${t.key}`, preset.job_type, preset.params)),
      0,
      preset.title,
    );
    const art = await client.run(game, `art-${t.key}-${BEAD_BUS2_SIZE}`, "bead_bus2.art_generate", {
      theme,
      size: BEAD_BUS2_SIZE,
    });
    artworks.set(t.key, at(await client.outputs(game, art), 0, `${preset.title}的画作`));
  }
  const artworkOf = (key: string) => {
    const id = artworks.get(key);
    if (id === undefined) throw new Error(`${game} 缺 ${key} 的画作`);
    return id;
  };

  const batch = await client.run(game, "levels-easy", "bead_bus2.levels_make", {
    entries: BEAD_BUS2_THEMES.map((t) => ({ artwork: artworkOf(t.key), spec: "easy" })),
    seed: 2026,
  });
  const selected = (batch.result as { selected: string[] }).selected;
  client.log(`  ${game} 批量出关（easy）选中 ${selected.length} 件`);
  await client.run(game, "level-unicorn-regular", "bead_bus2.level_make", {
    artwork: artworkOf("unicorn"),
    spec: "regular",
    seed: 9,
  });

  await seedAlbum(client, {
    game,
    name: BEAD_BUS2_ALBUM,
    slots: [{ name: "第一章", requirements: [{ product_id: "level", count: 1 }] }],
    allocator: "level_curve",
    publish: true,
  });
}

/** Each game's seed, the FAKE image model it needs and whether it asks a text model, set before its first Job. */
const GAME_SEEDS: Readonly<
  Record<string, { seed: (client: SeedClient) => Promise<void>; model?: string; texts?: true }>
> = {
  "card-lab": { seed: seedCardLab },
  example: { seed: seedExample },
  "bead-bus": { seed: seedBeadBus },
  "bead-bus2": { seed: seedBeadBus2, model: "fake-multi", texts: true },
};

/** Each game's seed, run after its image provider (and its text provider, when it asks one) is set to FAKE. */
export const SEEDS: Readonly<Record<string, (client: SeedClient) => Promise<void>>> = Object.fromEntries(
  Object.entries(GAME_SEEDS).map(([game, { seed, model, texts }]) => [
    game,
    async (client: SeedClient) => {
      await seedFakeImageProvider(client, game, model);
      if (texts === true) await seedFakeTextProvider(client, game);
      await seed(client);
    },
  ]),
);
