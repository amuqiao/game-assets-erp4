// Column visibility (ADR-0034 §2, white-listed in ADR-0032 §2): a 「列」 button opening the list of the table's optional
// columns; hidden columns are kept in this browser under a key that carries the game id (ADR-0031 §3). Off in the card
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
  readonly hidden: readonly string[];
  readonly onChange: (hidden: string[]) => void;
  readonly disabled?: boolean;
}

const storageKey = (key: string) => `erp4:hidden-columns:${key}`;

function readHidden(key: string): string[] {
  const raw = localStorage.getItem(storageKey(key));
  if (raw === null) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || !parsed.every((entry) => typeof entry === "string"))
    throw new Error(`hidden columns of ${key} are not a list of keys`);
  return parsed;
}

/** The hidden columns of a list in this browser: read when the list (`key`) changes, written on change. */
export function useHiddenColumns(key: string): [string[], (hidden: string[]) => void] {
  const [state, setState] = useState(() => ({ key, hidden: readHidden(key) }));
  let current = state;
  if (state.key !== key) {
    current = { key, hidden: readHidden(key) };
    setState(current);
  }
  return [
    current.hidden,
    (hidden) => {
      localStorage.setItem(storageKey(key), JSON.stringify(hidden));
      setState({ key, hidden });
    },
  ];
}

export function ColumnSetting({ columns, hidden, onChange, disabled = false }: ColumnSettingProps) {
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
          {columns.map((column) => (
            <Checkbox
              key={column.key}
              checked={!hidden.includes(column.key)}
              onChange={(event) =>
                onChange(event.target.checked ? hidden.filter((key) => key !== column.key) : [...hidden, column.key])
              }
            >
              {column.title}
            </Checkbox>
          ))}
          <Button size="small" type="link" style={{ alignSelf: "flex-start", padding: 0 }} onClick={() => onChange([])}>
            全部显示
          </Button>
        </Flex>
      }
    >
      {button}
    </Popover>
  );
}
