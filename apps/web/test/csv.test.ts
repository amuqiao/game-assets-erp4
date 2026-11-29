import { expect, test } from "vitest";
import { csvCell, toCsv } from "../src/lib/csv.ts";

test("text that a spreadsheet would run as a formula is kept as text", () => {
  for (const value of ["=1+2", "+SUM(A1)", "-2+3", "@cmd", "\tx", "\rx"]) expect(csvCell(value)).toMatch(/^"?'/);
  expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
});

test("numbers stay numbers, booleans are words, commas, quotes and line breaks are quoted", () => {
  expect(csvCell(-5)).toBe("-5");
  expect(csvCell(1.25)).toBe("1.25");
  expect(csvCell(true)).toBe("是");
  expect(csvCell(null)).toBe("");
  expect(csvCell("a,b")).toBe('"a,b"');
  expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  expect(csvCell("two\nlines")).toBe('"two\nlines"');
  expect(csvCell("火")).toBe("火");
});

test("a sheet starts with a BOM and ends its rows with CRLF", () => {
  expect(
    toCsv([
      ["名称", "费用"],
      ["火球", 3],
    ]),
  ).toBe("﻿名称,费用\r\n火球,3\r\n");
});
