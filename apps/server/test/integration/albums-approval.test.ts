// 改判与发布的真实链路：格内的件或它的来源画作未采用时草稿不能发布并定位到格，已发布的册不随改判变化。
import { defineGame, defineProduct } from "@erp4/sdk";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  type AlbumsHarness,
  call,
  cellsOf,
  createAlbum,
  createItems,
  etagOf,
  openAlbumsHarness,
  place,
} from "./albums-harness.ts";

const named = { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true } as const;
const artwork = defineProduct({
  id: "artwork",
  title: "画作",
  attributes: [named],
  title_attribute: "name",
  media: { content: ["image/png"] },
  review_required: true,
});
const level = defineProduct({
  id: "level",
  title: "关卡",
  attributes: [named],
  title_attribute: "name",
  media: { content: ["image/png"] },
  sources: [{ role: "artwork", title: "来源", product: "artwork", required: false }],
});

let h: AlbumsHarness;
beforeAll(async () => {
  h = await openAlbumsHarness({
    games: [defineGame({ id: "shelf", title: "审核", products: [artwork, level], jobs: [] })],
  });
});
afterAll(() => h.close());

const decide = async (id: string, status: "APPROVED" | "REJECTED") => {
  const item = await call(h, "GET", `/items/${id}`);
  const saved = await call(h, "PUT", `/items/${id}/review`, {
    body: { status, revision: item.body.review.revision },
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(204);
};
const publish = async (id: string) => call(h, "POST", `/albums/${id}:publish`, { ifMatch: await etagOf(h, id) });

test("a rejected picture blocks publishing directly or through a level, and leaves a published album as it is", async () => {
  const [picture] = (await createItems(h, "artwork", [{ name: "picture" }])) as [string];
  const [made] = (await createItems(h, "level", [{ name: "made" }])) as [string];
  await h.sql.query(
    "INSERT INTO items.item_sources (item_id, role, position, source_item_id) VALUES ($1, 'artwork', 0, $2)",
    [made, picture],
  );
  await decide(picture, "APPROVED");
  const album = await createAlbum(h, "approval", [
    { name: "画作", requirements: [{ product_id: "artwork", count: 1 }] },
    { name: "关卡", requirements: [{ product_id: "level", count: 1 }] },
  ]);
  const cells = await cellsOf(h, album.id);
  const placed = await place(h, album.id, [
    [cells[0]?.id as string, picture],
    [cells[1]?.id as string, made],
  ]);
  expect(placed.status, JSON.stringify(placed.body)).toBe(200);

  await decide(picture, "REJECTED");
  const located = [
    expect.objectContaining({ slot_index: 0, cell_id: cells[0]?.id, code: "ITEM_NOT_APPROVED" }),
    expect.objectContaining({ slot_index: 1, cell_id: cells[1]?.id, code: "ITEM_NOT_APPROVED" }),
  ];
  const view = await call(h, "GET", `/albums/${album.id}/cells`);
  expect(view.body.actions.publish).toMatchObject({ allowed: false, reason_code: "ALBUM_ITEMS_NOT_APPROVED" });
  expect(view.body.problems).toEqual(located);
  expect(view.body.problems.map((p: { unapproved_item_ids: string[] }) => p.unapproved_item_ids)).toEqual([
    [picture],
    [picture],
  ]);
  const refused = await publish(album.id);
  expect(refused).toMatchObject({ status: 409, body: { code: "ALBUM_ITEMS_NOT_APPROVED" } });
  expect(refused.body.problems).toEqual(located);

  await decide(picture, "APPROVED");
  expect((await publish(album.id)).status).toBe(200);
  await decide(picture, "REJECTED");
  expect((await call(h, "GET", `/albums/${album.id}`)).body.state).toBe("PUBLISHED");
  expect((await cellsOf(h, album.id)).map((c) => c.item?.id)).toEqual([picture, made]);
  const marked = await call(h, "GET", `/albums/${album.id}/cells`);
  expect(marked.body.problems).toEqual(located);

  // 撤回后清空涉及的格，草稿不再被未采用的素材拦住，只剩未填满。
  const withdrawn = await call(h, "POST", `/albums/${album.id}:withdraw`, { ifMatch: await etagOf(h, album.id) });
  expect(withdrawn.status, JSON.stringify(withdrawn.body)).toBe(200);
  const cleared = await call(h, "POST", `/albums/${album.id}:set-cells`, {
    body: {
      changes: [
        { cell_id: cells[0]?.id, expected_item_id: picture, item_id: null },
        { cell_id: cells[1]?.id, expected_item_id: made, item_id: null },
      ],
    },
  });
  expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
  const emptied = await call(h, "GET", `/albums/${album.id}/cells`);
  expect(emptied.body.problems).toEqual([]);
  expect(emptied.body.actions.publish.reason_code).toBe("ALBUM_NOT_FULL");
});
