// Range header decisions (RFC 9110 §14): single `bytes` ranges, suffix and open-ended forms, clamping, the ignored
// forms and `If-Range` (ADR-0042 §12).
import { describe, expect, test } from "vitest";
import { decideRange } from "../../src/http/range.ts";

const ETAG = '"abc"';
const decide = (range: string | undefined, ifRange?: string, size = 10) => decideRange(range, ifRange, ETAG, size);
const partial = (start: number, end: number) => ({ kind: "partial", range: { start, end } });

describe("decideRange", () => {
  test("no Range header sends the whole object", () => {
    expect(decide(undefined)).toEqual({ kind: "whole" });
  });

  test.each([
    ["bytes=0-3", partial(0, 3)],
    ["bytes=4-", partial(4, 9)],
    ["bytes=-3", partial(7, 9)],
    ["bytes=-99", partial(0, 9)],
    ["bytes=8-99", partial(8, 9)],
    ["bytes=0-9", partial(0, 9)],
  ])("%s is a satisfiable range", (header, expected) => {
    expect(decide(header)).toEqual(expected);
  });

  test.each(["bytes=10-", "bytes=10-12", "bytes=-0", "bytes=99-100"])("%s is unsatisfiable", (header) => {
    expect(decide(header)).toEqual({ kind: "unsatisfiable" });
  });

  test("any range of an empty object is unsatisfiable", () => {
    expect(decide("bytes=0-", undefined, 0)).toEqual({ kind: "unsatisfiable" });
    expect(decide("bytes=-1", undefined, 0)).toEqual({ kind: "unsatisfiable" });
  });

  test.each(["bytes=0-1,3-4", "items=0-1", "bytes=5-2", "bytes=a-b", "bytes=-", "bytes=", "0-1"])(
    "%s is ignored",
    (header) => {
      expect(decide(header)).toEqual({ kind: "whole" });
    },
  );

  test("If-Range keeps the range only for the current strong entity tag", () => {
    expect(decide("bytes=0-1", ETAG)).toEqual(partial(0, 1));
    expect(decide("bytes=0-1", '"other"')).toEqual({ kind: "whole" });
    expect(decide("bytes=0-1", `W/${ETAG}`)).toEqual({ kind: "whole" });
    expect(decide("bytes=0-1", "Wed, 21 Oct 2015 07:28:00 GMT")).toEqual({ kind: "whole" });
    expect(decide("bytes=99-", '"other"')).toEqual({ kind: "whole" });
  });
});
