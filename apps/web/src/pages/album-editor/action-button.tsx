// A button that `actions` enables or disables (AGENTS §3 #12): disabled, it shows the API's reason on hover.
import type { components } from "@erp4/api-types";
import { Button, type ButtonProps, Tooltip } from "antd";

export interface ActionButtonProps extends Omit<ButtonProps, "disabled"> {
  readonly state: components["schemas"]["ActionState"];
}

export function ActionButton({ state, ...button }: ActionButtonProps) {
  if (state.allowed) return <Button {...button} />;
  return (
    <Tooltip title={state.reason ?? "当前不能执行"}>
      {/* A disabled button gets no pointer events, so the tooltip sits on a wrapper. */}
      <span>
        <Button {...button} disabled />
      </span>
    </Tooltip>
  );
}
