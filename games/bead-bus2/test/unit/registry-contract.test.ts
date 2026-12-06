// 登记表合同测试（ADR-0027 §9）：每张策略表的每一项 × 合同示例 × 种子 [1, 2]，交付合格式、守约束、同种子同结果。
import { describeRegistryContract } from "@erp4/sdk/testing";
import { beadBus2Game } from "../../module.ts";

describeRegistryContract(beadBus2Game);
