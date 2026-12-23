// `@erp4/sdk/seed`（ADR-0027 §2「本机工作台与种子」、ADR-0038 §4）：游戏种子 `games/<游戏>/seed.ts` 用的 HTTP 客户端
// 类型与通用步骤。种子只经 api（J3 提交、I2 读回），每次提交带固定的 `Idempotency-Key`，重跑只重放。客户端的 fetch 实现在
// CLI（`apps/cli/src/seed.ts`）；这里只有它的接口、种子读响应用到的最小结构类型（SDK 不依赖 `@erp4/api-types`，ADR-0003），
// 以及不属于某个游戏的步骤：防重键、取第 n 件、册（找回或新建、手填、分配、应用、发布）、免费假供应商。

/** The part of a Job a seed reads. */
export interface SeedJob {
  readonly id: string;
  readonly type: string;
  readonly state: string;
  readonly outputs: { readonly count: number };
  readonly result?: unknown;
  readonly failure?: { readonly title: string } | null;
}

export type SeedMethod = "GET" | "POST" | "PUT" | "DELETE";

/** One api answer: the parsed body and the entity tag when there is one. */
export interface SeedResponse {
  readonly body: unknown;
  readonly etag: string | null;
}

export interface SeedClient {
  /** Submits a Job under `key` and waits until it finishes; a failed or canceled Job throws. */
  readonly run: (game: string, key: string, type: string, params: Record<string, unknown>) => Promise<SeedJob>;
  /** The ids of the items a Job produced, oldest first. */
  readonly outputs: (game: string, job: SeedJob) => Promise<string[]>;
  /** One request of the game (`path` after `/api/games/<game>`); a refusal throws. */
  readonly request: (
    game: string,
    method: SeedMethod,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) => Promise<SeedResponse>;
  /** Waits until an accepted Job finishes; a failed or canceled one throws. */
  readonly wait: (game: string, job: SeedJob) => Promise<SeedJob>;
  /** One progress line. */
  readonly log: (text: string) => void;
}

/** A game's seed: runs after the CLI has set the game's image (and, when asked, text) provider to FAKE. */
export interface GameSeed {
  readonly seed: (client: SeedClient) => Promise<void>;
  /** The FAKE image model the seed needs; the platform's default FAKE model when absent. */
  readonly model?: string;
  /** Set the text provider to FAKE too (the game asks a text model). */
  readonly texts?: true;
}

export const SEED_KEY_PREFIX = "seed-v1";

/** The idempotency key of a seed step: running the seed again replays it. */
export const seedKey = (game: string, key: string) => `${SEED_KEY_PREFIX}:${game}:${key}`;

/** The `index`-th id of a Job's outputs; throws naming `what` when the Job produced fewer. */
export const outputAt = (ids: readonly string[], index: number, what: string): string => {
  const id = ids[index];
  if (id === undefined) throw new Error(`${what}只产出了 ${ids.length} 件，缺第 ${index + 1} 件`);
  return id;
};

interface AlbumHead {
  readonly id: string;
  readonly state: string;
  readonly revision: number;
}
interface AlbumRows {
  readonly items: readonly { readonly id: string; readonly name: string }[];
}
interface AlbumCells {
  readonly cells: readonly { readonly id: string; readonly item: unknown }[];
}

export interface SeedAlbum {
  readonly game: string;
  readonly name: string;
  readonly releaseExporter?: string;
  readonly slots: readonly {
    readonly name: string;
    readonly spec?: Record<string, unknown>;
    readonly requirements: { product_id: string; count: number }[];
  }[];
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
    .body as AlbumRows;
  const existing = found.items.find((row) => row.name === name);
  const albumId =
    existing?.id ??
    (
      (
        await client.request(game, "POST", "/albums", {
          name,
          exporter: spec.releaseExporter ?? "zip",
          slots: spec.slots,
        })
      ).body as AlbumHead
    ).id;
  client.log(`  ${game} 册「${name}」${existing === undefined ? "已新建" : "已存在"}`);

  const head = await client.request(game, "GET", `/albums/${albumId}`);
  if ((head.body as AlbumHead).state === "PUBLISHED") {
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
  ).body as SeedJob;
  const plan = await client.wait(game, submitted);
  const revision = (plan.result as { album_revision: number }).album_revision;

  let now = await client.request(game, "GET", `/albums/${albumId}`);
  const album = now.body as AlbumHead;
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
    if (spec.releaseExporter !== undefined) {
      const review = (await client.request(game, "GET", `/albums/${albumId}/cells`)).body as { review_digest: string };
      const publish = await client.request(game, "POST", `/albums/${albumId}:publish`, undefined, {
        "If-Match": JSON.stringify(review.review_digest),
      });
      await client.wait(game, publish.body as SeedJob);
    } else {
      await client.request(game, "POST", `/albums/${albumId}:publish`, undefined, { "If-Match": now.etag ?? "" });
    }
    client.log(`  ${game} 册「${name}」已发布`);
  }
  return albumId;
}

export const FAKE_PROVIDER = "FAKE";
/** 假供应商的默认图像模型。 */
export const FAKE_MODEL = "fake-flat";
/** 假文本模型（ADR-0019 §11）：按请求的 JSON Schema 造确定性实例。 */
export const FAKE_TEXT_MODEL = "fake-schema";

interface ProviderSettings {
  readonly provider?: string | null;
  readonly default_model?: string | null;
}

/** Sets the game's image provider to the free FAKE one with `model` (M4 under If-Match); left alone when it already is. */
export async function seedFakeImageProvider(
  client: SeedClient,
  game: string,
  model: string = FAKE_MODEL,
): Promise<void> {
  const current = await client.request(game, "GET", "/image-settings");
  const settings = current.body as ProviderSettings;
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

/** Sets the game's text provider to the free FAKE one (X2 under If-Match); left alone when it already is. */
export async function seedFakeTextProvider(client: SeedClient, game: string): Promise<void> {
  const current = await client.request(game, "GET", "/text-settings");
  const settings = current.body as ProviderSettings;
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
