// Failure records (ADR-0014 §5): extension members travel as plain data and only under the codes registered for them
// (ADR-0040 §1.5, the 「Job failure」 rows).
import { ProblemMappingError } from "@erp4/platform";
import { expect, test } from "vitest";
import { failureExtensionsOf } from "../../src/domain/failure.ts";

test("problems[] is kept under ALBUM_EXPORT_REJECTED, refused under any other code or when malformed", () => {
  const problems = [{ slot_index: 2, cell_id: "c7", code: "EXAMPLE_NOTE_TOO_SHORT", message: "便签太短" }];
  expect(failureExtensionsOf("ALBUM_EXPORT_REJECTED", { problems })).toEqual({ problems });
  expect(failureExtensionsOf("ALBUM_EXPORT_REJECTED", {})).toEqual({});
  expect(() => failureExtensionsOf("JOB_TIMEOUT", { problems })).toThrow(ProblemMappingError);
  expect(() => failureExtensionsOf("ALBUM_EXPORT_REJECTED", { holders: [] })).toThrow(ProblemMappingError);
  expect(() => failureExtensionsOf("ALBUM_EXPORT_REJECTED", { problems: [{ message: "无码" }] })).toThrow(
    ProblemMappingError,
  );
});
