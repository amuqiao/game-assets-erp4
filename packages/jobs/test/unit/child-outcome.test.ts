// A child's end as the parent's orchestration code sees it (ADR-0015 §2, the SDK's ChildOutcome).
import { describe, expect, test } from "vitest";
import { JOBS_ERRORS } from "../../src/contract/errors.ts";
import { CHILD_CANCELED, childOutcome } from "../../src/domain/child-outcome.ts";

describe("child outcomes", () => {
  test("a succeeded child hands back its result", () => {
    expect(childOutcome({ id: "c", state: "SUCCEEDED", result: { value: 1 }, failure: null })).toEqual({
      state: "SUCCEEDED",
      job_id: "c",
      result: { value: 1 },
    });
  });

  test("a failed child carries its failure code and the failure's own retryability; a canceled one carries JOB_CANCELED", () => {
    expect(
      childOutcome({ id: "c", state: "FAILED", result: null, failure: { code: "FIXTURE_BROKEN", retryable: false } }),
    ).toEqual({
      state: "FAILED",
      job_id: "c",
      code: "FIXTURE_BROKEN",
      retryable: false,
    });
    expect(childOutcome({ id: "c", state: "CANCELED", result: null, failure: null })).toEqual({
      state: "CANCELED",
      job_id: "c",
      code: "JOB_CANCELED",
      retryable: true,
    });
    expect(JOBS_ERRORS.find((e) => e.code === CHILD_CANCELED)).toMatchObject({ status: null });
  });

  test("a failed child without its failure record is a bug, not an unknown failure", () => {
    expect(() => childOutcome({ id: "c", state: "FAILED", result: null, failure: null })).toThrow(/no failure record/);
  });
});
