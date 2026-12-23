import { encodePng } from "@erp4/sdk/png";
import { expect, test } from "vitest";

const tool = new URL("../../builders/title.mjs", import.meta.url);
const { checkTitle, readTitle, titleOptions } = await import(tool.href);

test("game titles accept variable-length Chinese text but never substitute or silently trim characters", () => {
  for (const name of ["出发", "一起旅行吧", "小巴要开到哪里去呀"]) expect(readTitle(name)).toBe(name);
  for (const name of ["", " ", " 一路", "两行\n标题", "车/站", "a", null]) expect(() => readTitle(name)).toThrow();
});

test("a title needs visible ink and transparent padding at every edge", () => {
  const width = 100;
  const height = 50;
  const data = new Uint8Array(width * height * 4);
  const check = () => checkTitle(encodePng({ width, height, data }), [width, height]);
  expect(check).toThrow();
  for (let y = 6; y < 44; y++) for (let x = 5; x < 95; x++) data[(y * width + x) * 4 + 3] = 255;
  expect(check).not.toThrow();
  for (const pixel of [1, width, 2 * width - 1, width * height - 2]) {
    data[pixel * 4 + 3] = 255;
    expect(check).toThrow();
    data[pixel * 4 + 3] = 0;
  }
});

test("only supported title profiles may enter the offline builder", () => {
  expect(titleOptions(["来出发", "dest"])).toEqual({
    text: "来出发",
    dest: "dest",
    size: [768, 320],
    style: "marshmallow",
  });
  for (const style of ["toy", "candy", "marshmallow"]) {
    expect(titleOptions(["来出发", "dest", "--style", style])).toEqual({
      text: "来出发",
      dest: "dest",
      size: [768, 320],
      style,
    });
  }
  for (const args of [
    [],
    ["出发"],
    ["出发", "dest", "--style"],
    ["出发", "dest", "--style", "other"],
    ["出发", "dest", "--styles", "toy"],
  ])
    expect(() => titleOptions(args)).toThrow();
});

test("title canvas overrides are explicit, bounded and independent of style", () => {
  for (const size of ["512x512", "300x600", "1536x640"]) {
    const result = titleOptions(["旅行", "dest", "--size", size, "--style", "candy"]);
    expect(result.size).toEqual(size.split("x").map(Number));
    expect(result.style).toBe("candy");
  }
  for (const args of [
    ["--size", "0x100"],
    ["--size", "2049x800"],
    ["--size", "800x400!"],
    ["--size", "512x512", "--size", "600x600"],
  ])
    expect(() => titleOptions(["旅行", "dest", ...args])).toThrow();
});
