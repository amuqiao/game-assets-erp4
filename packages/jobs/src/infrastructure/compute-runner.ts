// The thread side of a task that declares `moveResult` (ADR-0014 §4): loads the task file's export, runs it and moves
// the returned buffer back instead of copying. Runs in a piscina thread with Node's own type stripping, so it stays
// erasable and imports only the engine's task entry (the same piscina the pool runs).
import { move } from "../compute-task.ts";

export interface RunnerInput {
  readonly file: string;
  readonly name: string;
  readonly input: unknown;
}

export async function runMoving(task: RunnerInput): Promise<ArrayBuffer | ArrayBufferView> {
  const loaded = (await import(task.file)) as Record<string, unknown>;
  const run = loaded[task.name];
  if (typeof run !== "function") throw new Error(`No handler function ${task.name} exported from ${task.file}`);
  return move((await run(task.input)) as ArrayBuffer | ArrayBufferView);
}
