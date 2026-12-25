// 对象列表的卡片视图（ADR-0034 §2，ADR-0032 §2 白名单）：antd `Card` 网格，每张是封面、一行名称、可选的一行次要文字
// （件的关键数值），和一行标签（状态与件的关键枚举，放不下折行；列表需要时，标签右侧放一个动作，如件的「试玩」）；点击（或 Enter）打开对象，与表格行一致。勾选框浮在封面左上角，显示与否都不挤动
// 名称。分页与表格同为服务端分页。只接收数据，不发请求。
import { Card, Checkbox, Empty, Flex, Pagination, Skeleton, Typography, theme } from "antd";
import type { ReactNode } from "react";

export interface CardGridProps<T> {
  readonly minCardWidth?: number | undefined;
  readonly dataSource: readonly T[];
  readonly total: number;
  readonly loading: boolean;
  readonly rowKey: (row: T) => string;
  readonly cover: (row: T) => ReactNode;
  readonly title: (row: T) => string;
  /** 名称下的次要文字（至多两行，超出省略、悬停看全）；空串不占行。 */
  readonly meta?: (row: T) => string;
  /** 标签行：对象的状态，件还有关键枚举；多个标签自动折行。 */
  readonly status?: (row: T) => ReactNode;
  /** 状态右侧的一个动作；它（及它弹出的对话框）的点击不传到卡片。 */
  readonly action?: (row: T) => ReactNode;
  readonly onOpen: (row: T) => void;
  readonly activeKey?: string | undefined;
  readonly page: { readonly current: number; readonly pageSize: number; readonly onChange: (page: number) => void };
  /** Selection shared with the table (ADR-0034 §3): the box shows on hover, and on every card once one is chosen. */
  readonly selection?: { readonly keys: readonly string[]; readonly onChange: (keys: string[]) => void };
}

export const CARD_MIN_WIDTH = 168;

export function CardGrid<T>({
  minCardWidth = CARD_MIN_WIDTH,
  dataSource,
  total,
  loading,
  rowKey,
  cover,
  title,
  meta,
  status,
  action,
  onOpen,
  activeKey,
  page,
  selection,
}: CardGridProps<T>) {
  const { token } = theme.useToken();
  if (loading && dataSource.length === 0) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (dataSource.length === 0) return <Empty />;
  return (
    <Flex vertical gap="middle">
      <section
        aria-label="卡片视图"
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(auto-fill, minmax(${minCardWidth}px, 1fr))`,
          gap: token.marginSM,
          opacity: loading ? 0.6 : 1,
        }}
      >
        {dataSource.map((row) => {
          const key = rowKey(row);
          const active = key === activeKey;
          const checked = selection?.keys.includes(key) ?? false;
          const check = selection ? (
            <Checkbox
              aria-label={`选择「${title(row)}」`}
              className={selection.keys.length > 0 ? "erp4-card-check is-visible" : "erp4-card-check"}
              style={{ position: "absolute", top: token.paddingXS, left: token.paddingXS, zIndex: 1 }}
              checked={checked}
              onClick={(event) => event.stopPropagation()}
              onChange={(event) =>
                selection.onChange(
                  event.target.checked ? [...selection.keys, key] : selection.keys.filter((k) => k !== key),
                )
              }
            />
          ) : null;
          return (
            <Card
              key={key}
              data-row-key={key}
              tabIndex={0}
              aria-selected={active}
              hoverable
              size="small"
              cover={cover(row)}
              onClick={() => onOpen(row)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.target !== event.currentTarget) return;
                event.preventDefault();
                onOpen(row);
              }}
              style={active ? { borderColor: token.colorPrimary, boxShadow: `0 0 0 1px ${token.colorPrimary}` } : {}}
            >
              {check}
              <Flex vertical gap={4}>
                <Typography.Text strong ellipsis={{ tooltip: title(row) }}>
                  {title(row)}
                </Typography.Text>
                {meta?.(row) ? (
                  <Typography.Paragraph
                    type="secondary"
                    style={{ fontSize: token.fontSizeSM, marginBottom: 0 }}
                    ellipsis={{ rows: 2, tooltip: meta(row) }}
                  >
                    {meta(row)}
                  </Typography.Paragraph>
                ) : null}
                {status || action ? (
                  // 标签与动作同在一个折行容器里：动作靠右，放不下时标签换到下一行，不把标签挤成一列。
                  <Flex wrap gap={4} align="center">
                    {status?.(row)}
                    {action ? (
                      // biome-ignore lint/a11y/noStaticElementInteractions: 键盘由里面的控件处理
                      // biome-ignore lint/a11y/useKeyWithClickEvents: 同上
                      <span style={{ marginInlineStart: "auto" }} onClick={(event) => event.stopPropagation()}>
                        {action(row)}
                      </span>
                    ) : null}
                  </Flex>
                ) : null}
              </Flex>
            </Card>
          );
        })}
      </section>
      <Flex justify="flex-end">
        <Pagination
          current={page.current}
          pageSize={page.pageSize}
          total={total}
          onChange={page.onChange}
          showSizeChanger={false}
          hideOnSinglePage
        />
      </Flex>
    </Flex>
  );
}
