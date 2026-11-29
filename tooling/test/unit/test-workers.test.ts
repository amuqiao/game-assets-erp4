import { expect, test } from "vitest";
import { testWorkers } from "../../test-workers.ts";

test("TEST_WORKERS caps the workers: half the cores unset, a count or a percentage when set, anything else refused", () => {
  expect(testWorkers({})).toBe("50%");
  expect(testWorkers({ TEST_WORKERS: "" })).toBe("50%");
  expect(testWorkers({ TEST_WORKERS: "2" })).toBe(2);
  expect(testWorkers({ TEST_WORKERS: "25%" })).toBe("25%");
  for (const bad of ["0", "-1", "1.5", "two", "0%", "150%"])
    expect(() => testWorkers({ TEST_WORKERS: bad })).toThrow(/TEST_WORKERS must be/);
});
