// card-lab 的种子（ADR-0038 §4）：经 HTTP 提交免费 Job、建册，只用 `@erp4/sdk/seed`。draws of every element、combos、decks、
// 一批抽卡、档位曲线册；M5 起还写回收站数据（删除的件与册）与定时（补货定时立即执行一次、一次性定时），按名称或库内状态判断是否已写过。
import { outputAt as at, type GameSeed, type SeedClient, type SeedJob, seedAlbum, seedKey } from "@erp4/sdk/seed";

type Id = { readonly id: string };
type Album = Id & { readonly state: string; readonly revision: number };
type AlbumRowPage = { readonly items: readonly (Id & { readonly name: string })[] };
type AlbumCells = { readonly cells: readonly (Id & { readonly item: unknown })[] };
type Schedule = Id;
type SchedulePage = { readonly items: readonly (Id & { readonly name: string })[] };
type TrashEntryPage = { readonly items: readonly { readonly title: string }[] };
type BatchResult = {
  readonly results: readonly {
    readonly id: string;
    readonly status: number;
    readonly problem?: { readonly code?: string } | null;
  }[];
};
type ScheduleInput = {
  readonly name: string;
  readonly rule: Record<string, unknown>;
  readonly job: { readonly type: string; readonly params: Record<string, unknown> };
  readonly condition?: Record<string, unknown>;
};
type Job = SeedJob;

/**
 * card-lab: draws of every element, combos of two cards, decks with and without an extra card, one batch draw, the
 * curve album; then the trash (M5: a deleted album and deleted items) and the schedules (M5: a restocking schedule
 * triggered once, and a one-off schedule).
 */
export async function seedCardLab(client: SeedClient, now: Date = new Date()): Promise<void> {
  const game = "card-lab";
  const draw = async (key: string, params: Record<string, unknown>) =>
    client.outputs(game, await client.run(game, key, "card_lab.card_draw", params));
  const mixed = await draw("draw-mixed", { seed: 11, count: 5 });
  const fire = await draw("draw-fire", { seed: 21, count: 5, element: "fire" });
  const water = await draw("draw-water", { seed: 31, count: 5, element: "water" });
  const earth = await draw("draw-earth", { seed: 41, count: 4, element: "earth" });
  const air = await draw("draw-air", { seed: 51, count: 4, element: "air" });

  const combo = async (key: string, title: string, lead: string, support: string) =>
    at(
      await client.outputs(game, await client.run(game, key, "card_lab.combo_make", { title, lead, support })),
      0,
      title,
    );
  const tide = await combo("combo-tide", "烈焰潮汐", at(fire, 0, "火"), at(water, 0, "水"));
  const twin = await combo("combo-twin", "双焰", at(fire, 1, "火"), at(fire, 2, "火"));
  await combo("combo-gale", "风岩", at(earth, 0, "土"), at(air, 0, "风"));
  await combo("combo-mist", "迷雾", at(mixed, 0, "混抽"), at(water, 1, "水"));

  await client.run(game, "deck-storm", "card_lab.deck_make", {
    title: "元素风暴",
    themes: ["fire", "water"],
    core: tide,
    extra: at(air, 1, "风"),
  });
  await client.run(game, "deck-blaze", "card_lab.deck_make", { title: "纯焰", themes: ["fire"], core: twin });

  await client.run(game, "batch-casual", "card_lab.card_draw_batch", {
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
  const cards = await client.outputs(
    game,
    await client.run(game, "draw-trash", "card_lab.card_draw", { seed: 61, count: 3 }),
  );
  if (cards.length === 0) {
    client.log(`  ${game} 待删的卡已不在库里，跳过回收站数据`);
    return;
  }
  const combo = await client.outputs(
    game,
    await client.run(game, "combo-trash", "card_lab.combo_make", {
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
          exporter: "zip",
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
    job: { type: "card_lab.card_draw", params: { seed: 71, count: 5 } },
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
    job: { type: "card_lab.card_draw", params: { seed: 81, count: 3, element: "fire" } },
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

/** card-lab 用默认的 FAKE 图像模型。 */
export const SEED: GameSeed = { seed: seedCardLab };
