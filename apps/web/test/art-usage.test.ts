import { expect, test } from "vitest";
import { artworkUsage } from "../src/pages/production-new/art-usage.tsx";
import { DRAW } from "./job-fixtures.ts";

const role = (name: string) => ({ "x-parameter-role": name });
const job = {
  ...DRAW,
  paid: true,
  params_schema: {
    properties: {
      brief: role("ART_BRIEF"),
      concept: role("ART_CONCEPT"),
      theme: role("SCENE_THEME"),
      scene: role("SCENE_EVIDENCE"),
      original: role("REPLAY_EVIDENCE"),
      blueprint: role("ART_DESIGN"),
    },
  },
};
test("layered image counts share creative planning and design between layers", () => {
  expect(artworkUsage(job, { scene: "" })).toBeNull();
  expect(artworkUsage(job, { concept: "" })).toBeNull();
  expect(artworkUsage(job, { original: "" })).toBeNull();
  expect(artworkUsage(job, {})).toEqual({ images: 2, texts: 2 });
  expect(artworkUsage(job, { theme: "clouds" })).toEqual({ images: 1, texts: 2 });
  expect(artworkUsage(job, { concept: "card" })).toEqual({ images: 2, texts: 1 });
  expect(artworkUsage(job, { scene: "ref", blueprint: {} })).toEqual({ images: 1, texts: 0 });
  expect(artworkUsage(job, { theme: "garden", original: "ref" })).toEqual({ images: 0, texts: 0 });
  expect(artworkUsage(job, { scene: "ref", original: "ref" })).toEqual({ images: 0, texts: 0 });
  expect(artworkUsage(job, { original: "ref" })).toEqual({ images: 1, texts: 2 });
  expect(artworkUsage(DRAW, {})).toBeNull();
});

test("single images reuse concepts, designs and evidence by declared role", () => {
  const entry = {
    ...job,
    params_schema: {
      properties: {
        request: role("ART_BRIEF"),
        idea: role("ART_CONCEPT"),
        blueprint: role("ART_DESIGN"),
        image: role("REPLAY_EVIDENCE"),
      },
    },
  };
  expect(artworkUsage(entry, {})).toEqual({ images: 1, texts: 2 });
  expect(artworkUsage(entry, { idea: "card" })).toEqual({ images: 1, texts: 1 });
  expect(artworkUsage(entry, { blueprint: { focus: "a panda" } })).toEqual({ images: 1, texts: 0 });
  expect(artworkUsage(entry, { image: "saved" })).toEqual({ images: 0, texts: 0 });
  expect(artworkUsage({ ...entry, kind: "BATCH" }, { n: 4 })).toEqual({ images: 4, texts: 8 });
  expect(artworkUsage({ ...entry, kind: "BATCH" }, { n: 0 })).toBeNull();
});

test("standalone creative production uses text only for single and batch outputs", () => {
  const creative = { ...job, params_schema: { properties: { brief: role("CREATIVE_BRIEF") } } };
  expect(artworkUsage(creative, {})).toEqual({ images: 0, texts: 1 });
  expect(artworkUsage({ ...creative, kind: "BATCH" }, { n: 3 })).toEqual({ images: 0, texts: 3 });
  expect(artworkUsage({ ...creative, kind: "BATCH" }, {})).toBeNull();
});
