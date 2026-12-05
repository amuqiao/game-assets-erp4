// 画作特征的输入网格（单独成文件：各读数引用它，不经 index 成环）。

/** 格网：行字符串，`.` 为空格。 */
export interface Grid {
  readonly width: number;
  readonly height: number;
  readonly rows: readonly string[];
}
