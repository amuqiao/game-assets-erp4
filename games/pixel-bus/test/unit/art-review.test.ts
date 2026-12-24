import { encodePng } from "@erp4/sdk/png";
import { expect, test } from "vitest";
import { collectReview, parseRuns } from "../../scripts/art-review.ts";

const png = encodePng({ width: 1, height: 1, data: new Uint8Array([23, 42, 37, 255]) });
const api = {
  job: async (id: string) => ({
    id,
    type: "pixel_bus.art_pixel_openai",
    state: "FAILED",
    params: { size: "s17x18", seed: 11 },
    basis: { fingerprint: "version1" },
    failure: { code: "ART_REJECTED", detail: "too fine" },
    cost: { status: "CONFIRMED", micros: { USD: 6500 } },
    result: null,
  }),
  children: async () => [
    {
      id: "c",
      type: "texts.generate",
      state: "SUCCEEDED",
      params: {},
      result: { output: { title: "创意名", summary_zh: "创意说明" } },
    },
    {
      id: "d",
      type: "texts.generate",
      state: "SUCCEEDED",
      params: { messages: ["intent"] },
      result: { output: { title: "瓢虫", design_zh: "画面设计" } },
    },
    {
      id: "g",
      type: "images.generate",
      state: "SUCCEEDED",
      params: { prompt: "image" },
      result: { evidence_id: "ev" },
    },
  ],
  evidence: async (id: string) => {
    expect(id).toEqual("ev");
    return png;
  },
  item: async () => {
    throw Error("no item");
  },
  content: async () => {
    throw Error("no item");
  },
};
test("review retains the original and both model calls on a rejected image", async () => {
  const row = await collectReview({ round: "A", job: "1" }, api);
  expect(row).toMatchObject({
    image: null,
    source: expect.stringMatching(/^data:image\/png/),
    seed: 11,
    title: "瓢虫",
    size: "17×18",
    failure: expect.stringContaining("too fine"),
    cost: 0.0065,
    hit: null,
  });
  expect(JSON.stringify(row.details)).toContain("intent");
});
test("a replay reads its specified evidence; missing scores are not zeroes", async () => {
  const row = await collectReview(
    { round: "B", job: "2" },
    {
      ...api,
      job: async (id) => ({
        ...(await api.job(id)),
        params: { size: "s24x28", evidence: "ev" },
        state: "SUCCEEDED",
        failure: null,
        result: { items: [{ item_id: "i" }] },
        cost: null,
      }),
      children: async () => [],
      item: async () => ({ attributes: { picture_hit: false } }),
      content: async () => png,
    },
  );
  expect(row).toMatchObject({
    source: expect.any(String),
    image: expect.any(String),
    hit: false,
    fidelity: null,
    cost: null,
    seed: null,
  });
});
test("run selection refuses duplicate jobs including across rounds", () => {
  expect(() => parseRuns(["A=a", "B=b"], () => [{ job_id: "same" }])).toThrow(/same/);
  expect(parseRuns(["A=a", "B=b"], (p) => [{ job_id: p }])).toEqual([
    { round: "A", job: "a" },
    { round: "B", job: "b" },
  ]);
});
