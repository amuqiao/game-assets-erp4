// Column visibility (ADR-0034 §2, white-listed in ADR-0032 §2): a 「列」 button opening the list of the table's optional
// columns. Until the user chooses, the list shows its default columns; a choice is the full set of shown columns, kept
// in this browser under a key that carries the game id (ADR-0031 §3), and 「恢复默认」 forgets it. Off in the card
// view, where there are no columns.
import { SettingOutlined } from "@ant-design/icons";
import { Button, Checkbox, Flex, Popover, Tooltip } from "antd";
import { useState } from "react";

export interface ColumnChoice {
  readonly key: string;
  readonly title: string;
}

export interface ColumnSettingProps {
  readonly columns: readonly ColumnChoice[];
  readonly shown: readonly string[];
  readonly onChange: (shown: string[]) => void;
  readonly onReset: () => void;
  readonly disabled?: boolean;
  readonly removed?: readonly string[];
}

const storageKey = (key: string) => `erp4:shown-columns:${key}`;

function readShown(key: string): string[] | null {
  const raw = localStorage.getItem(storageKey(key));
  if (raw === null) return null;
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || !parsed.every((entry) => typeof entry === "string"))
    throw new Error(`shown columns of ${key} are not a list of keys`);
  return parsed;
}

/**
 * The shown columns of a list in this browser: the user's choice, read when the list (`key`) changes, or `defaults`
 * while there is none. Returns the shown columns, a setter that stores a choice and a reset that forgets it.
 */
export function useShownColumns(
  key: string,
  defaults: readonly string[],
  available?: readonly string[],
): [readonly string[], (shown: string[]) => void, () => void, readonly string[]] {
  const [state, setState] = useState(() => ({ key, chosen: readShown(key) }));
  let current = state;
  if (state.key !== key) {
    current = { key, chosen: readShown(key) };
    setState(current);
  }
  const removed = current.chosen?.filter((key) => available !== undefined && !available.includes(key)) ?? [];
  return [
    (current.chosen ?? defaults).filter((key) => available === undefined || available.includes(key)),
    (shown) => {
      localStorage.setItem(storageKey(key), JSON.stringify(shown));
      setState({ key, chosen: shown });
    },
    () => {
      localStorage.removeItem(storageKey(key));
      setState({ key, chosen: null });
    },
    removed,
  ];
}

export function ColumnSetting({
  columns,
  shown,
  onChange,
  onReset,
  disabled = false,
  removed = [],
}: ColumnSettingProps) {
  const button = (
    <Button icon={<SettingOutlined />} disabled={disabled} aria-label="列">
      列
    </Button>
  );
  if (disabled)
    return (
      <Tooltip title="卡片视图没有列">
        <span>{button}</span>
      </Tooltip>
    );
  return (
    <Popover
      trigger="click"
      placement="bottomRight"
      title="显示的列"
      content={
        <Flex vertical gap={4}>
          {removed.length > 0 && <span role="status">{removed.length} 个已移除字段不再显示，请确认列设置。</span>}
          {columns.map((column) => (
            <Checkbox
              key={column.key}
              checked={shown.includes(column.key)}
              onChange={(event) =>
                onChange(
                  columns
                    .map((c) => c.key)
                    .filter((key) => (key === column.key ? event.target.checked : shown.includes(key))),
                )
              }
            >
              {column.title}
            </Checkbox>
          ))}
          <Flex gap="small">
            <Button size="small" type="link" style={{ padding: 0 }} onClick={() => onChange(columns.map((c) => c.key))}>
              全部显示
            </Button>
            <Button size="small" type="link" style={{ padding: 0 }} onClick={onReset}>
              恢复默认
            </Button>
          </Flex>
        </Flex>
      }
    >
      {button}
    </Popover>
  );
}
