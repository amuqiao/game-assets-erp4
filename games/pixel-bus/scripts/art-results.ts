// 出画实测的汇总只读任务和落件事实。结构命中、可读性实测与费用状态各自计数。
import { createHash } from "node:crypto";
import type { Job } from "./api.ts";

export interface ArtResult {
  readonly chain: string;
  readonly configuration: Record<string, unknown>;
  readonly name: string;
  readonly job: Job;
  readonly items: Record<
    string,
    { id: string; title: unknown; file: string; product_id: unknown; attributes: Record<string, unknown> }
  >;
}

import { COMPOSE } from "../src/server/art/chains/compose/index.ts";
import { recipeId } from "../src/server/art/chains/pixel-openai/direction.ts";
import { SPLIT_KEY } from "../src/server/art/chains/pixel-openai/split.ts";
import {
  CHAIN_INFOS,
  OPENAI_BACKDROP,
  OPENAI_SPRITE_ASSET,
  PAID_CHAINS,
  PROCEDURAL_BACKDROP,
} from "../src/server/art/index.ts";
import { artSizeByKey } from "../src/server/art/sizes.ts";
import { CARDS } from "../src/server/card/index.ts";
import { DEFAULT_SIZE } from "../src/shared/sizes.ts";

export function bakeVersion(type: string, params: Record<string, unknown>): string {
  const paid = PAID_CHAINS.find((c) => c.info.key === type);
  const recipe = () => recipeId(artSizeByKey(params.size === undefined ? DEFAULT_SIZE : String(params.size)));
  if (paid) return JSON.stringify([paid.info.version, CARDS.version, recipe()]);
  if (type === SPLIT_KEY) {
    const background = params.backdrop_theme === undefined ? OPENAI_BACKDROP : PROCEDURAL_BACKDROP;
    return JSON.stringify([
      OPENAI_SPRITE_ASSET.version,
      background.key,
      background.version,
      COMPOSE.version,
      CARDS.version,
      recipe(),
    ]);
  }
  const craft = [...CHAIN_INFOS, PROCEDURAL_BACKDROP].find((c) => c.key === type);
  if (!craft) throw new Error(`Unknown single artwork or layer chain: ${type}`);
  return String(craft.version);
}

export function bakeIdentity(type: string, seed: number, full: Record<string, unknown>, version: string) {
  const digest = createHash("sha256")
    .update(JSON.stringify([full, version]))
    .digest("hex")
    .slice(0, 10);
  return { name: `${type}-${seed}-${digest}`, key: `bake-${type}-${seed}-${digest}` };
}

export function billedUsd(job: Job): number | null {
  return job.cost === null ? null : job.cost.status === "CONFIRMED" ? (job.cost.micros.USD ?? 0) / 1e6 : null;
}

export function artResults(input: readonly ArtResult[]) {
  const unique = [...new Map(input.map((row) => [row.job.id, row])).values()];
  const groups = new Map<
    string,
    {
      chain: string;
      configuration: Record<string, unknown>;
      jobs: number;
      succeeded: number;
      failed: number;
      canceled: number;
      items: number;
      artworks: number;
      structural_measured: number;
      structural_hit: number;
      readability_measured: number;
      readable: number;
      pending_costs: number;
      unbilled_jobs: number;
      confirmed_usd: number;
    }
  >();
  for (const row of unique) {
    const key = JSON.stringify([row.chain, row.configuration]);
    let group = groups.get(key);
    if (group === undefined) {
      group = {
        chain: row.chain,
        configuration: row.configuration,
        jobs: 0,
        succeeded: 0,
        failed: 0,
        canceled: 0,
        items: 0,
        artworks: 0,
        structural_measured: 0,
        structural_hit: 0,
        readability_measured: 0,
        readable: 0,
        pending_costs: 0,
        unbilled_jobs: 0,
        confirmed_usd: 0,
      };
      groups.set(key, group);
    }
    group.jobs++;
    if (row.job.state === "SUCCEEDED") group.succeeded++;
    else if (row.job.state === "FAILED") group.failed++;
    else if (row.job.state === "CANCELED") group.canceled++;
    if (row.job.cost === null) group.unbilled_jobs++;
    else if (row.job.cost.status === "PENDING") group.pending_costs++;
    else group.confirmed_usd += billedUsd(row.job) as number;
    const items = [...new Map(Object.values(row.items).map((item) => [item.id, item])).values()];
    group.items += items.length;
    for (const item of items) {
      if (item.product_id !== "artwork") continue;
      group.artworks++;
      const a = item.attributes;
      if (typeof a.picture_hit === "boolean") {
        group.structural_measured++;
        if (a.picture_hit) group.structural_hit++;
      }
      if (a.readable === "READABLE" || a.readable === "DOUBTFUL") {
        group.readability_measured++;
        if (a.readable === "READABLE") group.readable++;
      }
    }
  }
  return [...groups.values()].map((group) => ({
    ...group,
    cost_usd: group.pending_costs > 0 || group.unbilled_jobs > 0 ? null : group.confirmed_usd,
  }));
}
