// 回收无引用的归档（ADR-0026「正式发布与撤回」），在调用方事务内：锁住满期且复核无引用的台账行 → 删对象 → 删行 → 调用方提交。
// 发布登记与修订登记要等该行锁，不会出现「台账在、对象已删」。照 `items` 的 `reclaimBlobs`。
import type { ObjectStorage, Tx } from "@erp4/platform";
import type { ArchiveLedger } from "./ports.ts";

export const archiveKey = (sha256: string) => `album-releases/sha256/${sha256}`;

export async function reclaimArchives(
  tx: Tx,
  deps: { readonly archives: ArchiveLedger; readonly storage: Pick<ObjectStorage, "delete"> },
  options: { readonly unreferencedBefore: Date; readonly limit: number },
): Promise<string[]> {
  const expired = await deps.archives.lockExpired(tx, options.unreferencedBefore, options.limit);
  for (const sha256 of expired) await deps.storage.delete(archiveKey(sha256));
  await deps.archives.remove(tx, expired);
  return expired;
}
