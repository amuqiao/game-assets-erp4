// 程序画实测的汇总，只读任务和落件事实。
import { createHash } from "node:crypto";
import { CHAIN_INFOS } from "../src/server/art/index.ts";
import type { Job } from "./api.ts";

export interface ArtResult {
  readonly chain: string;
  readonly configuration: Record<string, unknown>;
  readonly name: string;
  readonly job: Job;
  readonly items: Record<string, { id: string; title: unknown; file: string; attributes: Record<string, unknown> }>;
}

/** 链路的算法版本，计入幂等键，改算法后不取回旧结果。 */
export function bakeVersion(type: string): string {
  const chain = CHAIN_INFOS.find((c) => c.key === type && c.source_kind === "procedural");
  if (!chain) throw new Error(`Unknown procedural chain: ${type}`);
  return String(chain.version);
}

export function bakeIdentity(type: string, seed: number, full: Record<string, unknown>, version: string) {
  const digest = createHash("sha256")
    .update(JSON.stringify([full, version]))
    .digest("hex")
    .slice(0, 10);
  return { name: `${type}-${seed}-${digest}`, key: `bake-${type}-${seed}-${digest}` };
}

/** 按链路与参数分组计数；同一任务、同一件只算一次。 */
export function artResults(input: readonly ArtResult[]) {
  const groups = new Map<string, ArtResult[]>();
  for (const row of new Map(input.map((r) => [r.job.id, r])).values()) {
    const key = JSON.stringify([row.chain, row.configuration]);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()].map((rows) => {
    const first = rows[0] as ArtResult;
    const items = [...new Map(rows.flatMap((r) => Object.values(r.items)).map((item) => [item.id, item])).values()];
    return {
      chain: first.chain,
      configuration: first.configuration,
      jobs: rows.length,
      failed: rows.filter((r) => r.job.state === "FAILED").length,
      artworks: items.length,
      picture_hit: items.filter((item) => item.attributes.picture_hit === true).length,
    };
  });
}
