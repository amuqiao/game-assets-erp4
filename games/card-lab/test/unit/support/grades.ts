// Test helper: evaluates a grade ladder over plain attribute values (the platform compiles the same conditions to
// SQL; this only lets the tests check that the declared ladder classifies as intended). Paths go through `sources`.
import type { AttributeValue, Condition, GradeDeclaration } from "@erp4/sdk";

export interface Subject {
  readonly attributes: Readonly<Record<string, AttributeValue>>;
  readonly sources?: Readonly<Record<string, Subject>>;
}

function resolve(subject: Subject, path: string): AttributeValue | undefined {
  const [head, ...rest] = path.split(".");
  if (rest.length === 0) return subject.attributes[head as string];
  const next = subject.sources?.[head as string];
  return next === undefined ? undefined : resolve(next, rest.join("."));
}

function holds(subject: Subject, condition: Condition): boolean {
  const value = resolve(subject, condition.attribute);
  if (value === undefined) return false;
  switch (condition.op) {
    case "EXISTS":
      return true;
    case "EQ":
      return value === condition.value;
    case "IN":
      return !Array.isArray(value) && condition.value.includes(value as string);
    case "NOT_IN":
      return !Array.isArray(value) && !condition.value.includes(value as string);
    case "RANGE": {
      const { min, max } = condition.value;
      return typeof value === "number" && (min === undefined || value >= min) && (max === undefined || value <= max);
    }
    case "LENGTH": {
      const { min, max } = condition.value;
      const length = typeof value === "string" || Array.isArray(value) ? value.length : -1;
      return length >= 0 && (min === undefined || length >= min) && (max === undefined || length <= max);
    }
    case "CONTAINS":
      return Array.isArray(value) && value.includes(condition.value);
  }
}

/** The id of the first grade the subject meets, or UNGRADED. */
export function gradeOf(ladder: readonly GradeDeclaration[], subject: Subject): string {
  const grade = ladder.find((g) => g.groups.some((group) => group.every((c) => holds(subject, c))));
  return grade?.id ?? "UNGRADED";
}
