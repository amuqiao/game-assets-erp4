// 示例游戏的工具（ADR-0027 §8）：一个工具一个文件，这里按对外顺序列出。增删工具只动这里的一行和对应文件；
// 本目录只被 `module.ts` 与测试引用（dependency-cruiser `game-tools-leaf`），删掉工具不会牵连 Job。
import { tallyTool } from "./tally.ts";

export const TOOLS = [tallyTool];
