// The operation log (ADR-0021, ADR-0040 §2.9): one page of records under the URL's filters (U1; details read it
// filtered to their object for their 「操作记录」 section), the export of every record the filters match (U2), and the
// game's retention (U3 / U4). The export is fetched, not followed as a plain link: over the bound the server refuses
// with 422 `AUDIT_EXPORT_TOO_LARGE` before any byte, and the page must show that problem's title (AGENTS §3 #12)
// instead of the browser opening a problem document; the bound keeps the file small enough to hold in memory
// (100 000 records). Query keys follow `[game_id, resource, params]`.
import type { components, operations } from "@erp4/api-types";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, unwrap } from "../client.ts";

type Schemas = components["schemas"];
export type AuditRecord = Schemas["AuditRecord"];
export type AuditChange = AuditRecord["changes"][number];
export type AuditSettings = Schemas["AuditSettings"];
export type AuditListQuery = NonNullable<operations["listAuditRecords"]["parameters"]["query"]>;
export type AuditExportQuery = operations["exportAuditRecords"]["parameters"]["query"];

const gamePath = (gameId: string) => ({ game_id: gameId });
const CLIENT = { "x-client": "WORKBENCH" as const };

/** U1: one page of records. */
export const useAuditRecords = (gameId: string, query: AuditListQuery) =>
  useQuery({
    queryKey: [gameId, "audit-records", query],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/audit-records", { params: { path: gamePath(gameId), query } })),
    placeholderData: keepPreviousData,
  });

export interface ExportedFile {
  readonly blob: Blob;
  readonly fileName: string;
}

/** The file name of a `Content-Disposition` answer (`filename*` of RFC 5987 first, then `filename`). */
export function dispositionFileName(header: string | null, fallback: string): string {
  if (header === null) return fallback;
  const extended = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (extended?.[1]) return decodeURIComponent(extended[1]);
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  return plain?.[1] ?? fallback;
}

/** U2: every record the filters match, as a file; throws the problem (over the bound, a bad filter). */
export async function exportAuditRecords(gameId: string, query: AuditExportQuery): Promise<ExportedFile> {
  const result = await api.GET("/api/games/{game_id}/audit-records/export", {
    params: { path: gamePath(gameId), query },
    parseAs: "blob",
  });
  const blob = unwrap(result) as unknown as Blob;
  const fallback = `audit-records.${query.format.toLowerCase()}`;
  return { blob, fileName: dispositionFileName(result.response.headers.get("Content-Disposition"), fallback) };
}

/** U3: the game's retention (`null` = kept forever). */
export const useAuditSettings = (gameId: string) =>
  useQuery({
    queryKey: [gameId, "audit-settings"],
    queryFn: async () =>
      unwrap(await api.GET("/api/games/{game_id}/audit-settings", { params: { path: gamePath(gameId) } })),
  });

/** U4: replaces the retention (last write wins, no ETag). */
export function useSaveAuditSettings(gameId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (settings: AuditSettings) =>
      unwrap(
        await api.PUT("/api/games/{game_id}/audit-settings", {
          params: { path: gamePath(gameId), header: CLIENT },
          body: settings,
        }),
      ),
    onSuccess: (saved) => {
      client.setQueryData([gameId, "audit-settings"], saved);
      // Saving the retention is itself an audited write.
      return client.invalidateQueries({ queryKey: [gameId, "audit-records"] });
    },
  });
}
