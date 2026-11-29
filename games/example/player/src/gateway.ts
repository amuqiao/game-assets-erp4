// Fetching through the play gateway (ADR-0029 §3): the token comes from the URL fragment and goes out as
// `Authorization: Bearer`; the address is built from the page's own location, so the local and LAN entrances need no
// different code. The answer of `GET /api/play/share` is read strictly: only what the note player draws, refused with a
// coded error when it is not there.
import { PlayerError } from "./errors.ts";

/** The token in `#token=<token>`; a missing or empty token is an error (the gateway would only answer 404). */
export function tokenFromHash(hash: string): string {
  const token = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash).get("token");
  if (token === null || token === "")
    throw new PlayerError("PLAYER_TOKEN_MISSING", "地址里没有试玩令牌，请从工作台重新打开");
  return token;
}

export type Fetch = (url: URL, init: { headers: Record<string, string> }) => Promise<Response>;

export interface Gateway {
  /** `GET /api/play/share` as sent (read it with `noteShare`). */
  share(): Promise<unknown>;
}

export function createGateway(
  pageUrl: string,
  token: string,
  fetchFn: Fetch = (url, init) => fetch(url, init),
): Gateway {
  const get = async (path: string): Promise<Response> => {
    let response: Response;
    try {
      response = await fetchFn(new URL(path, pageUrl), { headers: { Authorization: `Bearer ${token}` } });
    } catch (cause) {
      throw new PlayerError(
        "PLAYER_GATEWAY_UNREACHABLE",
        `连不上试玩网关：${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
    if (response.ok) return response;
    const problem: unknown = await response.json().catch(() => null);
    const field = (name: string): string | null => {
      const value = isRecord(problem) ? problem[name] : undefined;
      return typeof value === "string" ? value : null;
    };
    throw new PlayerError(
      field("code") ?? `PLAYER_GATEWAY_${response.status}`,
      field("title") ?? `试玩网关返回 ${response.status}`,
    );
  };
  return { share: async () => (await (await get("/api/play/share")).json()) as unknown };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface NoteShare {
  readonly purpose: "PLAY" | "PREVIEW";
  readonly title: string;
  readonly lines: number;
}

/** The share's purpose and the note's title and line count, or `PLAYER_SHARE_INVALID` naming what is wrong. */
export function noteShare(body: unknown): NoteShare {
  const invalid = (what: string) => new PlayerError("PLAYER_SHARE_INVALID", `试玩网关返回的内容不对：${what}`);
  if (!isRecord(body) || !isRecord(body.share) || !isRecord(body.item) || !isRecord(body.item.attributes))
    throw invalid("缺少 share、item 或 item.attributes");
  const purpose = body.share.purpose;
  if (purpose !== "PLAY" && purpose !== "PREVIEW") throw invalid(`未知用途 ${String(purpose)}`);
  const { title, lines } = body.item.attributes;
  if (typeof title !== "string" || title === "") throw invalid("便签没有标题");
  if (typeof lines !== "number" || !Number.isInteger(lines) || lines < 1) throw invalid("便签的行数不是正整数");
  return { purpose, title, lines };
}
