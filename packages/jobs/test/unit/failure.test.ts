// Failure records (ADR-0014 §5): extension members travel as plain data and only under the codes registered for them
// (ADR-0040 §1.5, the 「Job failure」 rows).
import { AppError, createErrorRegistry, defineErrors, PLATFORM_ERRORS, ProblemMappingError } from "@erp4/platform";
import { expect, test } from "vitest";
import { failureExtensionsOf, failureOf, storedErrorOf } from "../../src/domain/failure.ts";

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

const registry = createErrorRegistry([
  ...PLATFORM_ERRORS,
  ...defineErrors([
    { code: "ALBUM_EXPORT_REJECTED", status: null, title: "导出被拒", retryable: false },
    { code: "FIXTURE_BROKEN", status: null, title: "夹具", retryable: false },
  ]),
]);
const allowed = new Set(["ALBUM_EXPORT_REJECTED", "FIXTURE_BROKEN"]);
const problems = [{ slot_index: 0, code: "EXAMPLE_EMPTY", message: "空格" }];

test("an AppError's registered members are stored as plain data and survive a JSON round trip into the record", () => {
  const stored = storedErrorOf(
    new AppError("ALBUM_EXPORT_REJECTED", { detail: "2 处", extensions: { problems } }),
    allowed,
    "code",
  );
  expect(stored).toEqual({ code: "ALBUM_EXPORT_REJECTED", detail: "2 处", extensions: { problems } });
  // What a DBOS checkpoint does to it: no class, no prototype, only JSON.
  const replayed = JSON.parse(JSON.stringify(stored)) as typeof stored;
  expect(failureOf(registry, replayed)).toEqual({
    code: "ALBUM_EXPORT_REJECTED",
    title: "导出被拒",
    hint: null,
    retryable: false,
    detail: "2 处",
    problems,
  });
});

test("a member its code does not register records INTERNAL_ERROR; a record never shows an unregistered member", () => {
  expect(storedErrorOf(new AppError("FIXTURE_BROKEN", { extensions: { problems } }), allowed, "code")).toMatchObject({
    code: "INTERNAL_ERROR",
  });
  expect(storedErrorOf(new AppError("FIXTURE_BROKEN"), allowed, "code")).toEqual({ code: "FIXTURE_BROKEN" });
  expect(() => failureOf(registry, { code: "FIXTURE_BROKEN", extensions: { problems } })).toThrow(ProblemMappingError);
});
