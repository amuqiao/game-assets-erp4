// 锚点（ADR-0042 §12）：`名字@x,y`，帧的归一化坐标 0–1；格式不对即 null，格式化后能再解析回来。
import { expect, test } from "vitest";
import { formatAnchor, parseAnchor } from "../../src/index.ts";

test("parseAnchor reads name@x,y with coordinates 0–1 and refuses anything else", () => {
  expect(parseAnchor("hinge.l@0.12,0.5")).toEqual({ name: "hinge.l", x: 0.12, y: 0.5 });
  expect(parseAnchor("count@1,0")).toEqual({ name: "count", x: 1, y: 0 });
  for (const bad of ["hinge@1.2,0.5", "hinge@-0.1,0", "Hinge@0,0", "hinge@0,0.12345", "hinge 0,0", "@0,0"])
    expect(parseAnchor(bad)).toBeNull();
});

test("formatAnchor clamps, rounds to 4 decimals and parses back", () => {
  const text = formatAnchor({ name: "hinge.r", x: 0.876543, y: 1.2 });
  expect(text).toBe("hinge.r@0.8765,1");
  expect(parseAnchor(text)).toEqual({ name: "hinge.r", x: 0.8765, y: 1 });
});
