// The operation log (ADR-0021 §3, ADR-0040 U1): one page of audit records under a filter. Details read it filtered to
// their object for their 「操作记录」 section; newest first.
import type { components, operations } from "@erp4/api-types";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../client.ts";

export type AuditRecord = components["schemas"]["AuditRecord"];
export type AuditRecordQuery = NonNullable<operations["listAuditRecords"]["parameters"]["query"]>;

/** U1: one page of records. */
export const useAuditRecords = (gameId: string, query: AuditRecordQuery) =>
  useQuery({
    queryKey: [gameId, "audit-records", query],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/audit-records", { params: { path: { game_id: gameId }, query } })),
    placeholderData: keepPreviousData,
  });
