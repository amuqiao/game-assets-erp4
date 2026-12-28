import type { Asset } from "./library.ts";

export type Draft = {
  id: string;
  asset: Asset;
  time: number;
  snapshot?: { image: string; admitted: boolean; colors: number; beads: number };
  title: string;
  source: string;
  usage: string;
  originalUsage: string;
  params: {
    x: number;
    y: number;
    size: string;
    composition: string;
    map: boolean;
    merge: boolean;
    limit?: number;
    scale: number;
  };
  base: string;
  edits: { x: number; y: number; color: string }[];
};

// 原文件和工作 PNG 用 File/Blob 持久化，避免每次拖动都复制 Base64 文本。恢复时重新计算预览。
let db: Promise<IDBDatabase> | undefined;
function database() {
  db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("pixel-bus-bead", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("drafts");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
  return db;
}
async function run<T>(mode: IDBTransactionMode, query: (store: IDBObjectStore) => IDBRequest<T>) {
  const connection = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = connection.transaction("drafts", mode);
    const request = query(tx.objectStore("drafts"));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}
export const saveDraft = (draft: Draft) =>
  run("readwrite", (s) =>
    s.put(draft.asset.work ? { ...draft, asset: { ...draft.asset, image: "" } } : draft, draft.id),
  );
export const removeDraft = (id: string) => run("readwrite", (s) => s.delete(id));
export const drafts = async () =>
  ((await run("readonly", (s) => s.getAll())) as Draft[]).sort((a, b) => b.time - a.time);
