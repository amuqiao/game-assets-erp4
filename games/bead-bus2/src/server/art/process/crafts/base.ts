// 加工工艺「无固定步骤」：合并后的网格直接进回环。
import { chainCraft } from "../craft.ts";
import { STANDARD_LOOP } from "./loop-steps.ts";

export const base = chainCraft({ key: "base", version: 1, title: "无固定步骤" }, [], STANDARD_LOOP);
