/** 网格：行字符串，`.` 为空格，其余字符是调色板键。 */
export interface Grid {
  readonly width: number;
  readonly height: number;
  readonly rows: readonly string[];
}
