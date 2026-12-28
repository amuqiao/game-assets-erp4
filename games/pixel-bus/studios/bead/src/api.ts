import type { components } from "@erp4/api-types";
import { GAME_ID } from "../../../src/shared/game.ts";

type Types = components["schemas"];
export type Item = Types["ItemRow"];
export type Submission = Types["JobSubmission"];
export type Local = { name: string; title: string; image: string };
const root = `/api/games/${GAME_ID}`;
export const original = (id: string) => `${root}/items/${encodeURIComponent(id)}/content`;
async function post<T>(path: string, body: object, key?: string): Promise<T> {
  const form = body instanceof FormData;
  const response = await fetch(root + path, {
    method: "POST",
    headers: {
      "X-Client": "WORKBENCH",
      ...(!form ? { "Content-Type": "application/json" } : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    body: form ? body : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok)
    throw Error(
      [result.title, result.detail, ...(result.errors ?? []).map((e: { message: string }) => e.message)]
        .filter(Boolean)
        .join(" · ") || `请求失败 ${response.status}`,
    );
  return result;
}
export function search(product_id: string, q: string, page: number, size: string, usage: string) {
  const conditions: Types["Condition"][] = [];
  if (product_id === "artwork") {
    if (size) conditions.push({ attribute: "size", op: "EQ", value: size });
    if (usage) conditions.push({ attribute: "usage", op: "EQ", value: usage });
  }
  const body: Types["ItemQuery"] = {
    ...(conditions.length ? { conditions } : {}),
    product_id,
    review_status: "APPROVED",
    page,
    page_size: 16,
    ...(q ? { q } : {}),
  };
  return post<Types["ItemRowPage"]>("/items:search", body);
}
export async function tool<T>(name: string, input: Types["ToolCall"]["input"]) {
  const answer = await post<Types["ToolResult"]>(`/tools/${name}:call`, { input });
  return answer.output as T;
}
export function produce(body: Submission, key: string) {
  return post<Types["Job"]>("/jobs", body, key);
}
export function register(local: Local, key: string) {
  const form = new FormData();
  const metadata: Types["ItemImportMetadata"] = {
    product_id: "source_artwork",
    attributes: { name: local.title },
    sources: [],
    import_key: key,
  };
  form.append("metadata", JSON.stringify(metadata));
  form.append(
    "content",
    new Blob([Uint8Array.from(atob(local.image), (c) => c.charCodeAt(0))], { type: "image/png" }),
    local.name,
  );
  return post<{ id: string }>("/items:import", form);
}
export const MAX_WORK_BYTES = 512 * 1024;
export async function encoded(blob: Blob) {
  if (blob.size > MAX_WORK_BYTES) throw Error("取景预览仅接收 512 KiB 以内的 PNG 或 ZIP，请使用原始像素母版。");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const parts = [];
  for (let i = 0; i < bytes.length; i += 8192) parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return btoa(parts.join(""));
}
