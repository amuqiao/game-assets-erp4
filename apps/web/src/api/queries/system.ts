// Y1: process-level health, not game-scoped (ADR-0040 §2.10). Polled every 10 seconds; TanStack Query pauses polling
// while the tab is hidden (ADR-0031 §3).
import type { components } from "@erp4/api-types";
import { useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../client.ts";

export type SystemStatus = components["schemas"]["SystemStatus"];

export const SYSTEM_STATUS_POLL_MS = 10_000;

export const useSystemStatus = (enabled = true) =>
  useQuery({
    queryKey: ["platform", "system-status"],
    queryFn: async () => unwrap(await api.GET("/api/system-status")),
    refetchInterval: SYSTEM_STATUS_POLL_MS,
    enabled,
  });
