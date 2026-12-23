// 工具接入测试（ADR-0027 §8）：每个工具的 `examples` 经 `invokeTool`（与 G11 同一实现）跑通、结果合出参、同入参
// 同结果。用例写在工具声明里，增删工具不改本文件；工具专属的行为测试在 `test/unit/tools/<工具>.test.ts`。
import { describeToolContract } from "@erp4/sdk/testing";
import { pixelBusGame } from "../../module.ts";

describeToolContract(pixelBusGame);
