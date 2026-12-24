import { expect, test } from "vitest";
import { artworkUsage } from "../src/pages/production-new/art-usage.tsx";
import { DRAW } from "./job-fixtures.ts";

const role = (name: string) => ({ "x-parameter-role": name });
const job = {
  ...DRAW,
  paid: true,
  params_schema: {
    properties: {
      card: role("ART_SUBJECTS"),
      theme: role("SCENE_THEME"),
      scene: role("SCENE_EVIDENCE"),
      original: role("REPLAY_EVIDENCE"),
      story: role("ART_STORY"),
    },
  },
};
test("image and text counts distinguish generated layers, reused inputs and batch entries", () => {
  expect(artworkUsage(job, { scene: "" })).toBeNull();
  expect(artworkUsage(job, {})).toEqual({ images: 2, texts: 1 });
  expect(artworkUsage(job, { theme: "clouds" })).toEqual({ images: 1, texts: 1 });
  expect(artworkUsage(job, { scene: "ref", story: {} })).toEqual({ images: 1, texts: 0 });
  expect(artworkUsage(job, { theme: "garden", original: "ref" })).toEqual({ images: 0, texts: 0 });
  expect(artworkUsage(job, { scene: "ref", original: "ref" })).toEqual({ images: 0, texts: 0 });
  expect(artworkUsage({ ...job, kind: "BATCH" }, { n: 4 })).toEqual({ images: 4, texts: 4 });
  expect(artworkUsage(DRAW, {})).toBeNull();
});
