// Saved views (ADR-0034 §1, white-listed in ADR-0032 §2): named combinations of a list's filters, sort and view mode,
// kept in this browser per game and page (`erp4:saved-views:<game>:<page>`). The page says which part of its URL state
// makes a view (`schema`, also the check on read) and applies a chosen one by writing it into the URL. A stored list
// that no longer parses is dropped with a notice instead of a silent empty list.
import { DeleteOutlined, StarOutlined } from "@ant-design/icons";
import { App, Button, Empty, Flex, Input, Popover, Typography } from "antd";
import { useEffect, useState } from "react";
import { z } from "zod";
import { preferenceKey, readPreference, removePreference, writePreference } from "../../app/preferences.ts";

export interface SavedView<V> {
  readonly name: string;
  readonly search: V;
}

export interface SavedViewsProps<V> {
  readonly gameId: string;
  /** The list's page key, e.g. `items`, `jobs`. */
  readonly page: string;
  /** The part of the URL state a view keeps; stored views are checked against it on read. */
  readonly schema: z.ZodType<V>;
  readonly current: V;
  readonly onApply: (search: V) => void;
}

interface Loaded<V> {
  readonly key: string;
  readonly views: readonly SavedView<V>[];
  readonly discarded: boolean;
}

function load<V>(key: string, schema: z.ZodType<V>): Loaded<V> {
  const stored = readPreference(key, z.array(z.strictObject({ name: z.string().min(1), search: schema })));
  return {
    key,
    views: stored.status === "ok" ? (stored.value as SavedView<V>[]) : [],
    discarded: stored.status === "discarded",
  };
}

export function SavedViews<V>({ gameId, page, schema, current, onApply }: SavedViewsProps<V>) {
  const { message } = App.useApp();
  const key = preferenceKey("saved-views", gameId, page);
  const [state, setState] = useState(() => load(key, schema));
  const [name, setName] = useState("");
  const [open, setOpen] = useState(false);
  let loaded = state;
  if (state.key !== key) {
    loaded = load(key, schema);
    setState(loaded);
  }
  const discarded = loaded.discarded;
  useEffect(() => {
    if (discarded) void message.warning("本机保存的常用视图已损坏，已丢弃");
  }, [discarded, message]);

  const save = (views: readonly SavedView<V>[]) => {
    if (views.length === 0) removePreference(key);
    else writePreference(key, views);
    setState({ key, views, discarded: false });
  };
  const trimmed = name.trim();
  const saveCurrent = () => {
    save([...loaded.views.filter((view) => view.name !== trimmed), { name: trimmed, search: current }]);
    setName("");
  };
  const content = (
    <Flex vertical gap="small" style={{ width: 280 }}>
      {loaded.views.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有常用视图" />
      ) : (
        <Flex vertical gap={2} role="list" aria-label="常用视图列表">
          {loaded.views.map((view) => (
            <Flex key={view.name} role="listitem" align="center" justify="space-between" gap={4}>
              <Button
                type="link"
                style={{ padding: 0 }}
                onClick={() => {
                  setOpen(false);
                  onApply(view.search);
                }}
              >
                <Typography.Text ellipsis={{ tooltip: view.name }} style={{ maxWidth: 220, color: "inherit" }}>
                  {view.name}
                </Typography.Text>
              </Button>
              <Button
                type="text"
                size="small"
                icon={<DeleteOutlined />}
                aria-label={`删除「${view.name}」`}
                onClick={() => save(loaded.views.filter((entry) => entry.name !== view.name))}
              />
            </Flex>
          ))}
        </Flex>
      )}
      <Flex gap={4}>
        <Input
          aria-label="视图名称"
          placeholder="给当前筛选起个名字"
          maxLength={40}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onPressEnter={() => trimmed !== "" && saveCurrent()}
        />
        <Button type="primary" disabled={trimmed === ""} onClick={() => saveCurrent()}>
          保存视图
        </Button>
      </Flex>
      {loaded.views.some((view) => view.name === trimmed) ? (
        <Typography.Text type="secondary">同名视图会被覆盖</Typography.Text>
      ) : null}
    </Flex>
  );
  return (
    <Popover
      trigger="click"
      placement="bottomRight"
      title="常用视图"
      open={open}
      onOpenChange={setOpen}
      content={content}
    >
      <Button icon={<StarOutlined />}>常用视图</Button>
    </Popover>
  );
}
