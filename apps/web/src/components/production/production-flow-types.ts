import type { components } from "@erp4/api-types";
import type { ReactNode } from "react";

export type ProductionFlowNode = components["schemas"]["FlowNode"];
export interface FlowEvidence {
  readonly summary: ReactNode;
  readonly details?: ReactNode | ((close: () => void) => ReactNode);
}
