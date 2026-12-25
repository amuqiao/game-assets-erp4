// pixel-bus 的种子（ADR-0038 §4）：走完整条链，只用 `@erp4/sdk/seed`；图像用 FAKE 的多色主体模型 `fake-multi`，
// 出画链路还会问文本模型，设为假供应商 `fake-schema`（ADR-0019 §11），手动试跑也不花钱。
import { readFileSync } from "node:fs";
import { outputAt as at, type GameSeed, type SeedClient, seedAlbum } from "@erp4/sdk/seed";

export const PIXEL_BUS_ALBUM = "种子册·Pixel Bus";

/**
 * pixel-bus 的画作：三张设计包画作放大到 17×18（一格一像素的调色板 PNG，在 `seed-assets/`），经「导入外部画作」免费、
 * 确定地进入素材库待审核，不依赖生图供应商。
 */
const PIXEL_BUS_PICTURES = [
  { key: "cat", title: "小猫" },
  { key: "balloon", title: "热气球" },
  { key: "tractor", title: "拖拉机" },
] as const;
const PIXEL_BUS_SIZE = "s17x18";
const seedPng = (key: string) =>
  readFileSync(new URL(`./seed-assets/pixel-bus-${key}-17x18.png`, import.meta.url)).toString("base64");

/**
 * pixel-bus：三张设计包画作 → 每张导入成一张 17×18 画作 → 人工采用后重跑 → 三张画作按规格预设 `starter` 一次批量出关（显式批量种子）、
 * 热气球再按 `regular` 单关出关 → 一册一关按 17×18 规格分配、应用、发布。出关按规格 + 种子
 * 生产，按册位条件挑选（B2-0011）；批量的产出取自结果的 `selected`（件由各条目的出关产出，不挂在批量上）。
 */
export async function seedPixelBus(client: SeedClient): Promise<void> {
  const game = "pixel-bus";
  const artworks = new Map<string, string>();
  for (const p of PIXEL_BUS_PICTURES) {
    const art = await client.run(game, `art-${p.key}-${PIXEL_BUS_SIZE}`, "pixel_bus.art_import", {
      size: PIXEL_BUS_SIZE,
      image: seedPng(p.key),
      title: p.title,
      source: "设计包画作（种子）",
      seed: 1,
    });
    artworks.set(p.key, at(await client.outputs(game, art), 0, `${p.title}的画作`));
  }
  const ids = [...artworks.values()];
  const response = await client.request(game, "POST", "/items:search", { id: ids, review_status: "APPROVED" });
  const approved = new Set((response.body as { items: { id: string }[] }).items.map((item) => item.id));
  const missing = PIXEL_BUS_PICTURES.filter((p) => !approved.has(artworks.get(p.key) as string));
  if (missing.length) {
    throw new Error(
      `请先在素材库审核并采用种子画作，再运行同一命令继续出关：${missing.map((p) => p.title).join("、")}`,
    );
  }
  const artworkOf = (key: string) => {
    const id = artworks.get(key);
    if (id === undefined) throw new Error(`${game} 缺 ${key} 的画作`);
    return id;
  };

  const batch = await client.run(game, "levels-starter", "pixel_bus.levels_make", {
    entries: PIXEL_BUS_PICTURES.map((p) => ({ artwork: artworkOf(p.key), spec: "starter" })),
    seed: 2026,
  });
  const selected = (batch.result as { selected: string[] }).selected;
  client.log(`  ${game} 批量出关（starter）选中 ${selected.length} 件`);
  await client.run(game, "level-balloon-regular", "pixel_bus.level_make", {
    artwork: artworkOf("balloon"),
    spec: "regular",
    seed: 9,
  });

  await seedAlbum(client, {
    game,
    name: PIXEL_BUS_ALBUM,
    releaseExporter: "pixel-bus.client",
    slots: [{ name: "第一章", spec: { sizes: ["s17x18"] }, requirements: [{ product_id: "level", count: 1 }] }],
    allocator: "level_requirements",
    publish: true,
  });
}

export const SEED: GameSeed = { seed: seedPixelBus, model: "fake-multi", texts: true };
