import { createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { App, createQueryClient } from "../src/app/app.tsx";
import { createAppRouter } from "../src/app/router.tsx";
import { trackQueryClient } from "./query-clients.ts";

/** Renders the whole workbench at `url` (memory history); returns the router to read the location from. */
export function renderApp(url: string) {
  const queryClient = createQueryClient();
  trackQueryClient(queryClient);
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } });
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [url] }));
  render(<App queryClient={queryClient} router={router} />);
  return router;
}
