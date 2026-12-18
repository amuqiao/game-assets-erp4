// The file convention of Job temporary files and exporter output (ADR-0014 §6, ADR-0018 §3, ADR-0026 §5): unique,
// single-segment names without `/`, `\`, `..` or control characters, at most 128 characters, the extension agreeing
// with the media type; ZIP entry paths are checked segment by segment with the same rule.
import { describe, expect, test } from "vitest";
import { exportFileProblems, zipEntryProblems } from "../../src/index.ts";

describe("exported file names", () => {
  test("well-formed names pass, including Chinese and several dots", () => {
    expect(
      exportFileProblems([
        { name: "关卡.json", media_type: "application/json" },
        { name: "levels.v2.zip", media_type: "application/zip" },
        { name: "cover.JPEG", media_type: "image/jpeg" },
        { name: "coach.glb", media_type: "model/gltf-binary" },
      ]),
    ).toEqual([]);
  });

  test("every problem is reported at once, by file index", () => {
    expect(
      exportFileProblems([
        { name: "a/b.json", media_type: "application/json" },
        { name: "..", media_type: "application/json" },
        { name: "x\u0007.csv", media_type: "text/csv" },
        { name: `${"长".repeat(126)}.png`, media_type: "image/png" },
        { name: "table.json", media_type: "text/csv" },
        { name: "data.json", media_type: "application/json" },
        { name: "data.json", media_type: "application/json" },
        { name: "blob.bin", media_type: "application/x-unknown" },
        { name: "noext", media_type: "application/json" },
        { name: "back\\slash.json", media_type: "application/json" },
      ]),
    ).toEqual([
      { index: 0, name: "a/b.json", message: "文件名含 / 或 \\" },
      { index: 1, name: "..", message: "文件名不能是 . 或 .. 或含 .." },
      { index: 2, name: "x\u0007.csv", message: "文件名含控制字符" },
      { index: 3, name: `${"长".repeat(126)}.png`, message: "文件名超过 128 个字符" },
      { index: 4, name: "table.json", message: "扩展名 .json 与媒体类型 text/csv 不一致" },
      { index: 6, name: "data.json", message: "文件名重复" },
      { index: 7, name: "blob.bin", message: "媒体类型 application/x-unknown 不在导出文件允许的列表中" },
      { index: 8, name: "noext", message: "文件名没有扩展名" },
      { index: 9, name: "back\\slash.json", message: "文件名含 / 或 \\" },
    ]);
  });
});

describe("ZIP entry paths", () => {
  test("segments are checked one by one; directories are allowed, escapes are not", () => {
    expect(zipEntryProblems("levels/001/关卡.json")).toEqual([]);
    expect(zipEntryProblems("../etc/passwd")).toEqual(["第 1 段：文件名不能是 . 或 .. 或含 .."]);
    expect(zipEntryProblems("/abs.json")).toEqual(["第 1 段：段为空"]);
    expect(zipEntryProblems("a\\b/c\u0000")).toEqual(["第 1 段：文件名含 / 或 \\", "第 2 段：文件名含控制字符"]);
  });
});

test("a GLB original cannot be exported under a different extension", () => {
  expect(exportFileProblems([{ name: "coach.bin", media_type: "model/gltf-binary" }])).toEqual([
    { index: 0, name: "coach.bin", message: "扩展名 .bin 与媒体类型 model/gltf-binary 不一致" },
  ]);
});
