import type { QueryClient } from "@tanstack/react-query";

const clients = new Set<QueryClient>();

export function trackQueryClient(client: QueryClient): void {
  clients.add(client);
}

/** 组件卸载后清理查询与轮询，避免上一用例的缓存任务进入下一用例。 */
export async function clearQueryClients(): Promise<void> {
  await Promise.all([...clients].map((client) => client.cancelQueries()));
  for (const client of clients) client.clear();
  clients.clear();
}
