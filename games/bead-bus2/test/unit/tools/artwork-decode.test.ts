// 工具「解码画作」（B2-0006 §9）：调色板 PNG 读回同一张网格并认出预设尺寸；非预设尺寸 size 为空；读不了的 PNG 是入参错误。
import { invokeTool } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { artworkPng } from "../../../src/server/art/artwork-file.ts";
import { artworkDecodeTool } from "../../../src/server/tools/artwork-decode.ts";

const encode = (rows: string[]) =>
  Buffer.from(artworkPng({ width: rows[0]?.length ?? 0, height: rows.length, rows })).toString("base64");

describe("artwork_decode", () => {
  test("round-trips a preset-size grid and names its size", () => {
    const rows = Array.from({ length: 18 }, (_, y) => (y < 9 ? ".jjjjjjjooooooo.." : ".uuuuqqqqquuuuu.."));
    expect(invokeTool(artworkDecodeTool, { data: encode(rows) })).toEqual({
      kind: "OK",
      output: { width: 17, height: 18, rows, size: "s17x18", colors: 4, empty: 54 },
    });
  });

  test("a grid of no preset size decodes with no size", () => {
    const result = invokeTool(artworkDecodeTool, { data: encode(["jo", "oj", "jj"]) });
    expect(result).toMatchObject({ kind: "OK", output: { width: 2, height: 3, size: null } });
  });

  test("bytes that are not a palette PNG are an input error", () => {
    expect(invokeTool(artworkDecodeTool, { data: Buffer.from("not a png").toString("base64") }).kind).toBe(
      "INPUT_INVALID",
    );
  });
});
