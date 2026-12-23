// Every page's frame (ADR-0032 §2–§4, Ant Design Pro's PageContainer): a fixed header — title, at most one primary
// action on its right, an optional one-line description, the page's tabs — above the page body, the page's one scroll
// area. Nothing is measured: what sticks inside the body (a table header) sticks at the body's top. Toolbars scroll
// with the content. Content too wide for the page scrolls the body sideways, never the window.
import { Flex, Tabs, Typography, theme } from "antd";
import type { ReactNode } from "react";

export interface PageTab {
  readonly key: string;
  readonly label: ReactNode;
}

export interface PageContainerProps {
  /** Only on a detail's own page (ADR-0034 §4): the way up, its last entry the object's name. */
  readonly breadcrumb?: ReactNode;
  readonly title: ReactNode;
  /** Right of the title: at most one primary button (ADR-0032 §3). */
  readonly extra?: ReactNode;
  /** One line under the title (the integration page's game). */
  readonly description?: ReactNode;
  readonly tabs?: readonly PageTab[];
  readonly activeTab?: string;
  readonly onTabChange?: (key: string) => void;
  readonly context?: ReactNode;
  readonly directory?: ReactNode;
  readonly surface?: boolean;
  readonly children: ReactNode;
}

export function PageContainer({
  breadcrumb,
  title,
  extra,
  description,
  tabs,
  activeTab,
  onTabChange,
  context,
  directory,
  surface,
  children,
}: PageContainerProps) {
  const { token } = theme.useToken();
  return (
    <Flex vertical style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      <header className="workspace-heading">
        {breadcrumb ?? null}
        <Flex align="center" justify="space-between" gap="middle" wrap>
          <Flex align="center" gap="middle" wrap>
            <Typography.Title level={4} style={{ margin: 0, minWidth: 0, overflowWrap: "anywhere" }}>
              {title}
            </Typography.Title>
            {context && (
              <Typography.Text
                type="secondary"
                style={{ borderInlineStart: `1px solid ${token.colorBorder}`, paddingInlineStart: 12 }}
              >
                {context}
              </Typography.Text>
            )}
          </Flex>
          {extra}
        </Flex>
        {description === undefined ? null : (
          <Typography.Paragraph type="secondary" style={{ margin: `${token.marginXXS}px 0 0` }}>
            {description}
          </Typography.Paragraph>
        )}
        {tabs ? (
          <Tabs
            {...(activeTab === undefined ? {} : { activeKey: activeTab })}
            {...(onTabChange === undefined ? {} : { onChange: onTabChange })}
            items={tabs.map((tab) => ({ key: tab.key, label: tab.label }))}
            tabBarStyle={{ margin: 0 }}
          />
        ) : null}
      </header>
      <div className={directory || surface ? "workspace-frame workspace-white" : "workspace-frame"}>
        {directory}
        <div data-page-body="" style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: "auto" }}>
          <div style={{ padding: token.paddingMD }}>{children}</div>
        </div>
      </div>
    </Flex>
  );
}
