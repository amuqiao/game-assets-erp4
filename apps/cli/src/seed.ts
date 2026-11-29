// `erp4 dev seed` (ADR-0038 §3): fills the development database through the api only — every item comes from a free
// Job submitted over HTTP (J3) and read back with `items:search` (I2), never written to the database directly. Each
// submission carries a fixed `Idempotency-Key`, so running the seed again replays the same Jobs (same params, same
// items) instead of producing more. Later steps take their input items from the outputs of earlier ones.
import type { components } from "@erp4/api-types";

type Job = components["schemas"]["Job"];
type ItemRowPage = components["schemas"]["ItemRowPage"];

export interface SeedClient {
  /** Submits a Job under `key` and waits until it finishes; a failed or canceled Job throws. */
  readonly run: (game: string, key: string, type: string, params: Record<string, unknown>) => Promise<Job>;
  /** The ids of the items a Job produced, oldest first. */
  readonly outputs: (game: string, job: Job) => Promise<string[]>;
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

async function call(base: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      Accept: "application/json, application/problem+json",
      "X-Request-Id": crypto.randomUUID(),
      ...(method === "GET" ? {} : { "X-Client": "CLI", "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const parsed: unknown = await response.json();
  if (!response.ok) {
    const problem = parsed as { code?: string; title?: string };
    throw new Error(`${method} ${path} 失败（HTTP ${response.status} ${problem.code ?? ""}）：${problem.title ?? ""}`);
  }
  return parsed;
}

export function httpSeedClient({ base, sleep, log, maxPolls = DEFAULT_MAX_POLLS }: SeedOptions): SeedClient {
  return {
    async run(game, key, type, params) {
      const submitted = (await call(
        base,
        "POST",
        `/api/games/${game}/jobs`,
        { type, params },
        {
          "Idempotency-Key": `${KEY_PREFIX}:${game}:${key}`,
        },
      )) as Job;
      let job = submitted;
      for (let poll = 0; job.state === "QUEUED" || job.state === "RUNNING"; poll++) {
        if (poll >= maxPolls) throw new Error(`Job ${job.id}（${type}）在 ${maxPolls} 次查询后仍未结束`);
        await sleep(POLL_MS);
        job = (await call(base, "GET", `/api/games/${game}/jobs/${job.id}`)) as Job;
      }
      if (job.state !== "SUCCEEDED")
        throw new Error(`Job ${job.id}（${type}）${job.state}：${job.failure?.title ?? "没有失败说明"}`);
      log(`  ${game} ${key}：${type} 完成，产出 ${job.outputs.count} 件`);
      return job;
    },
    async outputs(game, job) {
      const page = (await call(base, "POST", `/api/games/${game}/items:search`, {
        producer_job_id: [job.id],
        sort: ["created_at"],
        page_size: 200,
      })) as ItemRowPage;
      return page.items.map((item) => item.id);
    },
  };
}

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
}

/** example: a few notes, one continuing an earlier note, and a collection of three (a many-role source). */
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
}

export const SEEDS: Readonly<Record<string, (client: SeedClient) => Promise<void>>> = {
  "card-lab": seedCardLab,
  example: seedExample,
};
