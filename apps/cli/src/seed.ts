// `erp4 dev seed` (ADR-0038 §4): fills the development database through the api only — every item comes from a free
// Job submitted over HTTP (J3) and read back with `items:search` (I2), never written to the database directly. Each
// submission carries a fixed `Idempotency-Key`, so running the seed again replays the same Jobs (same params, same
// items) instead of producing more. The seeds themselves belong to the games (`games/<game>/seed.ts`, only
// `@erp4/sdk/seed`); this file is the HTTP client and the one manifest that lists them. Every game's image provider
// is set to the free FAKE one first (M4, under If-Match), so no seed step can buy a real image.
import { SEED as cardLab } from "@erp4/game-card-lab/seed";
import { SEED as example } from "@erp4/game-example/seed";
import { SEED as pixelBus } from "@erp4/game-pixel-bus/seed";
import {
  type GameSeed,
  type SeedClient,
  type SeedJob,
  type SeedResponse,
  seedFakeImageProvider,
  seedFakeTextProvider,
  seedKey,
} from "@erp4/sdk/seed";

type Job = SeedJob;
type ItemRowPage = { readonly items: readonly { readonly id: string }[] };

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

/** The games that have a seed, by id (the single manifest; a unit test compares it with the host's `GAMES`). */
export const GAME_SEEDS: Readonly<Record<string, GameSeed>> = {
  "card-lab": cardLab,
  example,
  "pixel-bus": pixelBus,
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
