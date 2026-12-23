/** 页面报给宿主的错误：`ERROR { code, message }`，同时显示在页面里。 */
export class PlayerError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "PlayerError";
    this.code = code;
  }
}
