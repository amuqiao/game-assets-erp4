// Game errors (ADR-0008 §2): codes carry the game's prefix (`<GAME_ID>_`, checked at assembly); titles are Chinese.

/** Same shape as the platform's error definitions; `status` is null for codes that only end a Job. */
export interface GameErrorDeclaration {
  readonly code: string;
  readonly status: number | null;
  readonly title: string;
  readonly hint?: string;
  readonly retryable: boolean;
}

export function defineErrors<const T extends readonly GameErrorDeclaration[]>(declarations: T): T {
  return declarations;
}

/** Thrown by game code (through `ctx.fail`) to end a Job with a declared code. */
export class GameFailure extends Error {
  readonly code: string;
  readonly detail: string | undefined;

  constructor(code: string, detail?: string) {
    super(detail === undefined ? code : `${code}: ${detail}`);
    this.name = "GameFailure";
    this.code = code;
    this.detail = detail;
  }
}

export function isGameFailure(error: unknown): error is GameFailure {
  return error instanceof GameFailure;
}
