// 测试给的输入件（ADR-0027 §7）：测试只给内容，摘要由夹具按内容算出，与引擎读输入时核对的摘要同一口径（小写十六进制
// SHA-256），测试不会给出与内容不符的摘要。
import { createHash } from "node:crypto";
import type { InputItem } from "../context.ts";

/** 测试给的输入件：`InputItem` 去掉由内容推出的 `sha256`。 */
export type TestInputItem = Omit<InputItem, "sha256">;

/** 游戏代码读到的输入件：按内容补上摘要。 */
export function withDigest(item: TestInputItem): InputItem {
  return { ...item, sha256: createHash("sha256").update(item.content).digest("hex") };
}
