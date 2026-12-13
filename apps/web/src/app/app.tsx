// The providers around the router: antd (Chinese locale, theme, `App` for message and notification), TanStack Query and
// the kinds the detail drawer browses between, and the page-wide shared <audio> (ADR-0042 §12). `createQueryClient` is shared with the tests.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { App as AntApp, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import { AudioListenProvider } from "../components/content/audio-listen.tsx";
import { DetailKindsContext } from "../components/detail-drawer.tsx";
import { DETAIL_KINDS } from "./details.ts";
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
    <ConfigProvider locale={zhCN} theme={THEME} button={{ autoInsertSpace: false }}>
      <AntApp>
        <QueryClientProvider client={queryClient}>
          <DetailKindsContext value={DETAIL_KINDS}>
            <AudioListenProvider>
              <RouterProvider router={router} />
            </AudioListenProvider>
          </DetailKindsContext>
        </QueryClientProvider>
      </AntApp>
    </ConfigProvider>
  );
}
