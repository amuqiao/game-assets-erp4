// 槽位清单样例（ADR-0042 §10）：游戏仓库同步脚本的对拍样例。样例里每个规格都过产品的槽规格 schema，
// 期望的 A20 `validate_only` 应答（摘要由 SDK 算）写在 `expected-validate.json`，改清单或摘要算法时两者一起变。
import { readFileSync } from "node:fs";
import { slotManifestDigest } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { beadBus2Game } from "../../module.ts";

const read = (name: string) =>
  JSON.parse(readFileSync(new URL(`../fixtures/delivery/${name}`, import.meta.url), "utf8"));

describe("delivery manifest fixture", () => {
  const request = read("slot-manifest.json");

  test("every slot spec is valid for its product", () => {
    for (const slot of request.manifest.slots) {
      const declared = beadBus2Game.products.find((p) => p.id === slot.product_id)?.slot_spec;
      expect(declared?.schema.safeParse(slot.spec).success, slot.name).toBe(true);
    }
  });

  test("the expected validate_only response carries the digest ERP4 computes and the all-added diff", () => {
    const expected = read("expected-validate.json");
    expect(expected.ok).toBe(true);
    expect(expected.digest).toBe(slotManifestDigest(request.manifest));
    expect(expected.diff.added.map((a: { name: string }) => a.name)).toEqual(
      request.manifest.slots.map((s: { name: string }) => s.name),
    );
  });
});
