import Papa from "papaparse";
import { expect, test } from "vitest";
import { csvCell, toCsv } from "../src/lib/csv.ts";

test("text that a spreadsheet would run as a formula is kept as text", () => {
  for (const value of ["=1+2", "+SUM(A1)", "-2+3", "@cmd", "\tx", "\rx"]) expect(csvCell(value)).toMatch(/^"'/);
  expect(csvCell("=1+2")).toBe(`"'=1+2"`);
  expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
});

test("a formula with a line break is escaped too (PapaParse's own pattern stops at the break)", () => {
  expect(csvCell("=1+2\n3")).toBe(`"'=1+2\n3"`);
  expect(Papa.unparse([["=1+2\n3"]], { escapeFormulae: true })).toBe(`"=1+2\n3"`);
});

test("numbers stay numbers, booleans are words, commas, quotes and line breaks are quoted", () => {
  expect(csvCell(-5)).toBe("-5");
  expect(csvCell(1.25)).toBe("1.25");
  expect(csvCell(Number.NaN)).toBe("");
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
      ["=cmd", -1],
    ]),
  ).toBe('﻿名称,费用\r\n火球,3\r\n"\'=cmd",-1\r\n');
});
