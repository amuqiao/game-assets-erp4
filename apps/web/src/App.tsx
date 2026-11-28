import { ConfigProvider, Layout, Typography } from "antd";
import zhCN from "antd/locale/zh_CN";

export function App() {
  return (
    <ConfigProvider locale={zhCN}>
      <Layout style={{ minHeight: "100vh" }}>
        <Layout.Content style={{ padding: 24 }}>
          <Typography.Title level={3}>GAERP</Typography.Title>
        </Layout.Content>
      </Layout>
    </ConfigProvider>
  );
}
