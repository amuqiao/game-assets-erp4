// 纯工序复用 Job 的业务失败合同；线程边界由引擎负责还原。
import { GameFailure } from "@erp4/sdk";

export const workContext = {
  fail(code: string, detail?: string): never {
    throw new GameFailure(code, detail);
  },
};
