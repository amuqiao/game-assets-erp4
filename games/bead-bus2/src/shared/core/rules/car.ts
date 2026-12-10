// 车的形状（B2-0003 §1）：单独成文件，让 `board.ts` 与 `mechanisms.ts` 都引用它而不成环。

/**
 * 一辆车：颜色是画作调色板的单字母键，座位 1–64；至多一个机制字段（B2-0002 §3、B2-0003 §1）。车 id 由「列号-序号」
 * 推出，不存。机制的读取与静态合法性在 `mechanisms.ts`，结算门槛在 `core.ts`。
 */
export interface CarSpec {
  readonly color: string;
  readonly seats: number;
  /** 冰冻：数字初值，全场每次发车减 1。 */
  readonly freeze?: number;
  /** 双车：单个小写字母标签，全关恰两辆车共用。 */
  readonly pair?: string;
  /** 神秘：只能为 true。 */
  readonly mystery?: true;
  /** 隧道：数字初值 T；遮罩依次遮住本列开局序号 [它, 它 + T) 的车，停在第二排后本列第一排每发走一辆减 1。 */
  readonly tunnel?: number;
}
