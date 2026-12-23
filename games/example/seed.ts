// example 的种子（ADR-0038 §4）：只用 `@erp4/sdk/seed`。
import { outputAt as at, type GameSeed, type SeedClient } from "@erp4/sdk/seed";

/**
 * example: a few notes, one continuing an earlier note, and a collection of three (a many-role source); one drawing
 * (example.art_draw: two optional image children) and one batch of drawings (example.arts_draw: the three-level tree).
 */
export async function seedExample(client: SeedClient): Promise<void> {
  const game = "example";
  const write = async (key: string, params: Record<string, unknown>) =>
    client.outputs(game, await client.run(game, key, "example.notes_write", params));
  const morning = await write("note-morning", { title: "晨会记录", lines: 6, mood: "CALM", count: 2 });
  const idea = await write("note-idea", { title: "灵感速记", lines: 12, mood: "BRIGHT" });
  const weekend = await write("note-weekend", { title: "周末计划", lines: 3 });
  await write("note-morning-next", { title: "晨会记录·续", lines: 4, previous: at(morning, 0, "晨会记录") });
  await client.run(game, "collection-week", "example.notes_collect", {
    title: "本周合集",
    notes: [at(morning, 1, "晨会记录"), at(idea, 0, "灵感速记"), at(weekend, 0, "周末计划")],
  });
  await client.run(game, "art-sunrise", "example.art_draw", { title: "日出", prompt: "a sunrise over the sea" });
  await client.run(game, "arts-seasons", "example.arts_draw", {
    titles: ["春", "夏", "秋"],
    prompt: "a season landscape",
  });
}

export const SEED: GameSeed = { seed: seedExample };
