import type { WidgetProps } from "@rjsf/utils";
import { Flex, InputNumber, Slider } from "antd";

/** Slider 与数字框共用 RJSF 的一个值；范围和步长始终来自参数合同。 */
export function PercentWidget({
  id,
  value,
  schema,
  disabled,
  readonly,
  required,
  onChange,
  onBlur,
  onFocus,
  label,
}: WidgetProps) {
  const props = {
    min: schema.minimum ?? 0,
    max: schema.maximum ?? 100,
    step: schema.multipleOf ?? 1,
    disabled: Boolean(disabled || readonly),
  };
  const number = typeof value === "number" ? value : undefined;
  return (
    <Flex align="center" gap="middle">
      <Slider
        {...props}
        value={number ?? schema.minimum ?? 0}
        ariaLabelForHandle={`${label}滑块`}
        style={{ flex: 1, minWidth: 80 }}
        onChange={(next: number) => onChange(next)}
        tooltip={{ formatter: (v) => `${v}%` }}
      />
      <InputNumber
        {...props}
        id={id}
        value={number ?? null}
        required={Boolean(required)}
        aria-label={label}
        style={{ width: 110 }}
        suffix="%"
        onChange={(v) => onChange(v ?? undefined)}
        onBlur={() => onBlur(id, number)}
        onFocus={() => onFocus(id, number)}
      />
    </Flex>
  );
}
