// The providers around the router: antd (Chinese locale, theme, `App` for message and notification) and TanStack
// Query. `createQueryClient` is shared with the tests.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { App as AntApp, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import type { createAppRouter } from "./router.tsx";
import { THEME } from "./theme.ts";

export const createQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });

export function App({
  queryClient,
  router,
}: {
  readonly queryClient: QueryClient;
  readonly router: ReturnType<typeof createAppRouter>;
}) {
  return (
    <ConfigProvider locale={zhCN} theme={THEME}>
      <AntApp>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </AntApp>
    </ConfigProvider>
  );
}
