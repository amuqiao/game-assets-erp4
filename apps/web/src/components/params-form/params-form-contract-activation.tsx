import type { WidgetProps } from "@rjsf/utils";
import { Alert, Button, Typography } from "antd";

// 合同摘要随生产参数提交，来源为本次声明或已保存的参数，不能让旧稿无提示地换用新合同。
export function ContractActivation({ value, schema, onChange, disabled, readonly }: WidgetProps) {
  if (typeof schema.default !== "string" || !schema.default) throw Error("Missing contract activation");
  if (value === schema.default) return <Typography.Text type="secondary">已关联当前合同</Typography.Text>;
  return (
    <Alert
      type="error"
      title="合同已变更，请核对各项用途和参数。"
      action={
        <Button disabled={Boolean(disabled || readonly)} onClick={() => onChange(schema.default)}>
          核对后使用当前合同
        </Button>
      }
    />
  );
}
