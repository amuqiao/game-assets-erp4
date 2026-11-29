// The card view of an object list (ADR-0034 §2, white-listed in ADR-0032 §2): antd `Card`s in a grid, each only a
// cover picture, one line of name and one state; a click (or Enter) opens the object, as a table row does. Paging is
// the same server paging as the table. It takes data, it never fetches.
import { Card, Empty, Flex, Pagination, Skeleton, Typography, theme } from "antd";
import type { ReactNode } from "react";

export interface CardGridProps<T> {
  readonly dataSource: readonly T[];
  readonly total: number;
  readonly loading: boolean;
  readonly rowKey: (row: T) => string;
  readonly cover: (row: T) => ReactNode;
  readonly title: (row: T) => string;
  /** The card's one state (a tag), right of nothing, under the name. */
  readonly status?: (row: T) => ReactNode;
  readonly onOpen: (row: T) => void;
  readonly activeKey?: string | undefined;
  readonly page: { readonly current: number; readonly pageSize: number; readonly onChange: (page: number) => void };
}

export const CARD_MIN_WIDTH = 168;

export function CardGrid<T>({
  dataSource,
  total,
  loading,
  rowKey,
  cover,
  title,
  status,
  onOpen,
  activeKey,
  page,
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
          gridTemplateColumns: `repeat(auto-fill, minmax(${CARD_MIN_WIDTH}px, 1fr))`,
          gap: token.marginSM,
          opacity: loading ? 0.6 : 1,
        }}
      >
        {dataSource.map((row) => {
          const key = rowKey(row);
          const active = key === activeKey;
          return (
            <Card
              key={key}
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
              <Flex vertical gap={4}>
                <Typography.Text strong ellipsis={{ tooltip: title(row) }}>
                  {title(row)}
                </Typography.Text>
                {status ? <div>{status(row)}</div> : null}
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
