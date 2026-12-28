import { levelAllocator } from "@erp4/game-pixel-bus/module";
import { defineGame, defineProduct, defineSlotSpec, z } from "@erp4/sdk";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  type AlbumsHarness,
  allocate,
  call,
  cellsOf,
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
});
const level = defineProduct({
  id: "level",
  title: "关卡",
  attributes: [
    named,
    { name: "usage", title: "用途", type: "STRING", required: true, source: "GIVEN" },
    { name: "steps", title: "步数", type: "INTEGER", required: true, source: "GIVEN" },
  ],
  title_attribute: "name",
  media: { content: ["image/png"] },
  sources: [{ role: "artwork", title: "来源", product: "artwork", required: false }],
  slot_spec: defineSlotSpec({
    schema: z.strictObject({ max_steps: z.int().min(1) }),
    conditions: (s) => [{ attribute: "steps", op: "RANGE", value: { max: s.max_steps } }],
  }),
});
let h: AlbumsHarness;
beforeAll(async () => {
  h = await openAlbumsHarness({
    worker: true,
    games: [
      defineGame({
        id: "shelf",
        title: "来源分配",
        products: [artwork, level],
        jobs: [],
        allocators: [levelAllocator],
      }),
    ],
  });
});
afterAll(() => h.close());
const requirement = [{ product_id: "level", count: 1 }];

test("editable slot requirements qualify candidates, held origins are protected, and a preview applies only after confirmation", async () => {
  const origins = await createItems(h, "artwork", [{ name: "first" }, { name: "second" }, { name: "third" }]);
  const ids = await createItems(h, "level", [
    { name: "A short", attributes: { usage: "production", steps: 10 } },
    { name: "A long", attributes: { usage: "production", steps: 30 } },
    { name: "B long", attributes: { usage: "production", steps: 30 } },
    { name: "C short", attributes: { usage: "production", steps: 10 } },
  ]);
  for (const [index, source] of [origins[0], origins[0], origins[1], origins[2]].entries())
    await h.sql.query(
      "INSERT INTO items.item_sources (item_id, role, position, source_item_id) VALUES ($1, 'artwork', 0, $2)",
      [ids[index], source],
    );
  const created = await call(h, "POST", "/albums", {
    body: {
      name: "requirements",
      exporter: "zip",
      slots: [
        { name: "held", requirements: requirement, spec: { max_steps: 40 } },
        { name: "flexible", requirements: requirement, spec: { max_steps: 40 } },
        { name: "strict", requirements: requirement, spec: { max_steps: 12 } },
      ],
    },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const album = created.body;
  const cells = await cellsOf(h, album.id);
  expect((await place(h, album.id, [[cells[0]?.id as string, ids[3] as string]])).status).toBe(200);
  const preview = await allocate(h, album.id, { mode: "EMPTY_ONLY" });
  expect(preview.state, JSON.stringify(preview.failure)).toBe("SUCCEEDED");
  expect(preview.result.assignments.map((a: { item_id: string }) => a.item_id)).toEqual([ids[2], ids[0]]);
  expect((await cellsOf(h, album.id)).map((c) => c.item?.id)).toEqual([ids[3], undefined, undefined]);
  const applied = await call(h, "POST", `/albums/${album.id}:apply-plan`, {
    body: { job_id: preview.id },
    ifMatch: await etagOf(h, album.id),
  });
  expect(applied.status, JSON.stringify(applied.body)).toBe(200);
  expect((await cellsOf(h, album.id)).map((c) => c.item?.id)).toEqual([ids[3], ids[2], ids[0]]);

  const changed = await call(h, "POST", `/albums/${album.id}:set-slots`, {
    body: {
      slots: album.slots
        .map((s: { id: string; name: string }, index: number) => ({
          ...s,
          requirements: requirement,
          spec: { max_steps: index === 1 ? 5 : 40 },
        }))
        .map(
          ({
            id,
            name,
            requirements,
            spec,
          }: {
            id: string;
            name: string;
            requirements: typeof requirement;
            spec: object;
          }) => ({ id, name, requirements, spec }),
        ),
    },
    ifMatch: await etagOf(h, album.id),
  });
  expect(changed.status, JSON.stringify(changed.body)).toBe(200);
  const reviewed = await call(h, "GET", `/albums/${album.id}/cells`);
  expect(reviewed.body.problems.some((p: { code: string }) => p.code === "CELL_SPEC_MISMATCH")).toBe(true);
  const replace = await place(h, album.id, [[cells[1]?.id as string, ids[1] as string]]);
  expect(replace.status).toBe(409);
  const published = await call(h, "POST", `/albums/${album.id}:publish`, {
    ifMatch: await etagOf(h, album.id),
  });
  expect(published.status).toBe(409);
});

test("unknown and invalid slot specifications fail with field pointers before storage", async () => {
  for (const [product, spec] of [
    ["artwork", { max_steps: 2 }],
    ["level", { max_steps: 0 }],
  ] as const) {
    const result = await call(h, "POST", "/albums", {
      body: {
        name: "invalid",
        exporter: "zip",
        slots: [{ name: "one", requirements: [{ product_id: product, count: 1 }], spec }],
      },
    });
    expect(result.status).toBe(422);
    expect(result.body.errors[0].pointer).toMatch(/^\/slots\/0\/spec/);
  }
});
