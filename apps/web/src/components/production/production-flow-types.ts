import type { ReactNode } from "react";

/** 后端合同中的关系在视图层只保留端点，坐标由布局组件计算。 */
export interface ProductionFlowEdge {
  readonly source: string;
  readonly target: string;
}

/** 只在视图中使用的节点内容。 */
export interface ProductionFlowNode {
  readonly key: string;
  readonly title: string;
  readonly kind: "JOB" | "STEP" | "CHILD";
  readonly paid?: boolean;
  readonly statusCount?: number;
  readonly summary?: ReactNode;
  readonly details: ReactNode;
}
