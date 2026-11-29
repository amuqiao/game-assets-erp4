/** An error the page reports to the host as `ERROR { code, message }` (and shows in the page itself). */
export class PlayerError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "PlayerError";
    this.code = code;
  }
}
