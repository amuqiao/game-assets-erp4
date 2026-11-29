// Renders the antd components the pages use once per test file, before any test: antd generates each component's
// styles (CSS-in-JS) on its first render, which under load can take longer than an assertion's wait. Doing it here
// keeps that one-off cost out of the first test's findBy window instead of widening the window.
import { render } from "@testing-library/react";
import {
  App as AntApp,
  Card,
  ConfigProvider,
  Descriptions,
  Drawer,
  Empty,
  Layout,
  Menu,
  Select,
  Skeleton,
  Table,
  Tabs,
  Tag,
  Typography,
} from "antd";
import zhCN from "antd/locale/zh_CN";
import { THEME } from "../src/app/theme.ts";

export function warmUpAntd(): void {
  const view = render(
    <ConfigProvider locale={zhCN} theme={THEME}>
      <AntApp>
        <Layout>
          <Layout.Sider>
            <Menu items={[{ key: "a", label: "a" }]} />
          </Layout.Sider>
          <Layout.Content>
            <Select options={[{ value: "a", label: "a" }]} value="a" />
            <Tabs items={[{ key: "a", label: "a", children: <Empty /> }]} />
            <Card title="a">
              <Descriptions items={[{ key: "a", label: "a", children: <Tag>a</Tag> }]} />
              <Typography.Text>a</Typography.Text>
              <Skeleton />
            </Card>
            <Table rowKey="id" columns={[{ title: "a", dataIndex: "id" }]} dataSource={[{ id: "a" }]} />
            <Drawer open title="a" getContainer={false}>
              a
            </Drawer>
          </Layout.Content>
        </Layout>
      </AntApp>
    </ConfigProvider>,
  );
  view.unmount();
}
