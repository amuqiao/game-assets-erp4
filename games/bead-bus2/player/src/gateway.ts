// 经试玩网关取数（ADR-0029 §3）：令牌取自地址的 `#token=`，以 `Authorization: Bearer` 发送；地址按页面自己的位置
// 拼，本机与局域网入口不用两套代码。沙箱页面的源是 "null"，网关按 CORS 应答。
import type { components } from "@erp4/api-types";
import { PlayerError } from "./errors.ts";

export type PlayShareContext = components["schemas"]["PlayShareContext"];
type Problem = components["schemas"]["Problem"];

/** `#token=<令牌>` 里的令牌；没有或为空是错误（网关只会回 404）。 */
export function tokenFromHash(hash: string): string {
  const token = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash).get("token");
  if (token === null || token === "")
    throw new PlayerError("PLAYER_TOKEN_MISSING", "地址里没有试玩令牌，请从工作台重新打开");
  return token;
}

export interface Gateway {
  share(): Promise<PlayShareContext>;
  /** 分享的件的原件字节。 */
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
