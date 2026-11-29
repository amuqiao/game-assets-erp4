// Fetching through the play gateway (ADR-0029 §3): the token comes from the URL fragment, goes out as
// `Authorization: Bearer`, and the address is built from the page's own location so the local and LAN entrances need
// no different code. The sandboxed page's origin is "null"; the gateway answers it with CORS headers.
import type { components } from "@erp4/api-types";
import { PlayerError } from "./errors.ts";

export type PlayShareContext = components["schemas"]["PlayShareContext"];
type Problem = components["schemas"]["Problem"];

/** The token in `#token=<token>`; a missing or empty token is an error (the gateway would only answer 404). */
export function tokenFromHash(hash: string): string {
  const token = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash).get("token");
  if (token === null || token === "")
    throw new PlayerError("PLAYER_TOKEN_MISSING", "地址里没有试玩令牌，请从工作台重新打开");
  return token;
}

export interface Gateway {
  share(): Promise<PlayShareContext>;
  /** The shared item's original bytes. */
  content(): Promise<Blob>;
}

export type Fetch = (url: URL, init: { headers: Record<string, string> }) => Promise<Response>;

export function createGateway(
  pageUrl: string,
  token: string,
  fetchFn: Fetch = (url, init) => fetch(url, init),
): Gateway {
  const get = async (path: string): Promise<Response> => {
    const url = new URL(path, pageUrl);
    let response: Response;
    try {
      response = await fetchFn(url, { headers: { Authorization: `Bearer ${token}` } });
    } catch (cause) {
      throw new PlayerError(
        "PLAYER_GATEWAY_UNREACHABLE",
        `连不上试玩网关：${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
    if (response.ok) return response;
    const problem = (await response.json().catch(() => null)) as Partial<Problem> | null;
    throw new PlayerError(
      typeof problem?.code === "string" ? problem.code : `PLAYER_GATEWAY_${response.status}`,
      typeof problem?.title === "string" ? problem.title : `试玩网关返回 ${response.status}`,
    );
  };
  return {
    share: async () => (await (await get("/api/play/share")).json()) as PlayShareContext,
    content: async () => await (await get("/api/play/content")).blob(),
  };
}
