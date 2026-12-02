// The thread side of every task (ADR-0014 §4, §5): loads the task file's export, runs it and hands back either the
// value or the error serialized as plain data — an error object loses its class and custom properties crossing the
// thread boundary, so the main thread rebuilds it from `{ name, message, code? }`. A task that declares `moveResult`
// has its returned buffer moved back instead of copied. Runs in a piscina thread with Node's own type stripping, so
// it stays erasable and imports only the engine's task entry (the same piscina the pool runs).
import { isMovable, move } from "../compute-task.ts";

export interface RunnerInput {
  readonly file: string;
  readonly name: string;
  readonly input: unknown;
}

/** A task's error as plain data. `code` is the error's own string `code` (AppError code, Node errno), if any. */
export interface SerializedTaskError {
  readonly name: string;
  readonly message: string;
  readonly code?: string;
  readonly detail?: string;
}

/** What a task call returns to the main thread (a moved buffer comes back bare, an error as this envelope). */
export interface TaskFailed {
  readonly taskError: SerializedTaskError;
}

/** A task's value (unless it came back moved, which is returned bare). */
export interface TaskReturned {
  readonly returned: unknown;
}

function serialize(error: unknown): SerializedTaskError {
  if (!(error instanceof Error)) return { name: "Error", message: String(error) };
  const { code, detail } = error as { code?: unknown; detail?: unknown };
  return {
    name: error.name,
    message: error.message,
    ...(typeof code === "string" ? { code } : {}),
    ...(typeof detail === "string" ? { detail } : {}),
  };
}

async function load(task: RunnerInput): Promise<(input: unknown) => unknown> {
  const loaded = (await import(task.file)) as Record<string, unknown>;
  const run = loaded[task.name];
  if (typeof run !== "function") throw new Error(`No handler function ${task.name} exported from ${task.file}`);
  return run as (input: unknown) => unknown;
}

export async function run(task: RunnerInput): Promise<unknown> {
  try {
    const value = await (await load(task))(task.input);
    // A task that returns `move(...)` itself keeps its buffer moved: the marker only works on the top-level value.
    return isMovable(value) ? value : ({ returned: value } satisfies TaskReturned);
  } catch (error) {
    return { taskError: serialize(error) };
  }
}

export async function runMoving(task: RunnerInput): Promise<ArrayBuffer | ArrayBufferView | TaskFailed> {
  try {
    return move((await (await load(task))(task.input)) as ArrayBuffer | ArrayBufferView);
  } catch (error) {
    return { taskError: serialize(error) };
  }
}
