// Levels for the player tests, taken from the server's own conformance vectors so the player sees exactly what the
// server produces.
import { buildVectors, parseLevel, type RunVector, type TestLevel } from "../../../../src/shared/index.ts";

export const vectors = JSON.parse(JSON.stringify(buildVectors())) as ReturnType<typeof buildVectors>;

export const levelOf = (run: RunVector): TestLevel => JSON.parse(run.level) as TestLevel;

/** The generated levels (they carry a winning witness and parse), by vector name. */
export function generated(): { name: string; text: string; level: TestLevel }[] {
  return vectors.runs
    .filter((run) => run.name.startsWith("generated "))
    .map((run) => {
      const parsed = parseLevel(JSON.parse(run.level));
      if (!parsed.ok) throw new Error(`fixture ${run.name} does not parse: ${parsed.problems.join(", ")}`);
      return { name: run.name, text: run.level, level: parsed.level };
    });
}

export const firstLevel = (): { name: string; text: string; level: TestLevel } => {
  const [first] = generated();
  if (first === undefined) throw new Error("no generated vector");
  return first;
};
