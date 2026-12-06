// 加工工艺「补线」：先补孤立断口与斜步，再回环。
import { closeLines } from "../close-lines.ts";
import { chainCraft } from "../craft.ts";
import { STANDARD_LOOP } from "./loop-steps.ts";

export const lines = chainCraft({ key: "lines", version: 1, title: "补线" }, [closeLines], STANDARD_LOOP);
