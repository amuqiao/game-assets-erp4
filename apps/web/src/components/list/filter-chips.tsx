// The applied conditions under the toolbar (ADR-0034 §1, white-listed in ADR-0032 §2): one closable tag per condition
// and 「清除全部」. Shows nothing when no condition is applied.
import { Button, Flex, Tag, Typography } from "antd";

export interface FilterChip {
  readonly key: string;
  /** 「档位：挑战、休闲」 — the filter's name and its values. */
  readonly label: string;
  readonly onClose: () => void;
}

export function FilterChips({
  chips,
  onClearAll,
}: {
  readonly chips: readonly FilterChip[];
  readonly onClearAll: () => void;
}) {
  if (chips.length === 0) return null;
  return (
    <Flex align="center" gap={4} wrap>
      <Typography.Text type="secondary">已选条件：</Typography.Text>
      {chips.map((chip) => (
        <Tag
          key={chip.key}
          closable
          onClose={(event) => {
            event.preventDefault();
            chip.onClose();
          }}
        >
          {chip.label}
        </Tag>
      ))}
      <Button type="link" size="small" onClick={onClearAll}>
        清除全部
      </Button>
    </Flex>
  );
}
