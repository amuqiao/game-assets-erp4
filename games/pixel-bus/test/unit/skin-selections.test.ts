import { runJob, type TestInputItem } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { SKIN_SELECTION_PRODUCTS } from "../../src/server/skin/selections.ts";

function fixture(product: string) {
  const contract = pixelBusGame.asset_contracts?.[0]?.definition;
  const selection = contract?.selections.find((s) => s.product_id === product);
  if (!contract || !selection) throw Error("Missing selection fixture");
  const inputs: Record<string, TestInputItem[]> = {};
  for (const [role, key] of Object.entries(selection.outputs)) {
    const slot = contract.slots.find((s) => s.name === key);
    if (!slot) throw Error("Missing output fixture");
    const spec = slot.spec as { frame_width: number; frame_height: number; frames: number; layers?: string[] };
    inputs[role] = [
      {
        item_id: role,
        product: "skin_image",
        media_type: "image/png",
        content: new Uint8Array(),
        attributes: {
          production_usage: "production",
          ...slot.spec,
          target_slot: slot.target ?? slot.name,
          width: spec.frame_width * spec.frames,
          height: spec.frame_height * (spec.layers?.length ?? 1),
        },
      },
    ];
  }
  const params: Record<string, string> = {
    name: "新外观",
    ...Object.fromEntries(Object.keys(inputs).map((role) => [role, role])),
  };
  return { params, inputs };
}

test("one public composition produces a role-bound document and portrait is its normal thumbnail", async () => {
  for (const product of SKIN_SELECTION_PRODUCTS) {
    const { params, inputs } = fixture(product.id);
    const run = await runJob(pixelBusGame, "pixel_bus." + product.id + "_compose", params, { inputs });
    const output = run.output?.items[0];
    if (!output) throw Error("Missing composed item");
    expect(product.validate_content?.(output.content.bytes, output.attributes)).toEqual([]);
    expect(product.sources?.[0]?.role).toBe("portrait");
    expect(product.sources?.every((s) => s.production_only && s.required_on_restore)).toBe(true);
    const document = JSON.parse(new TextDecoder().decode(output.content.bytes));
    expect(document.roles).toEqual(product.delivery_roles?.map((r) => r.role));
    expect(run.submitted).toEqual([]);
  }
});

test("wrong roles, another product, mismatched geometry and repeated leaves fail before producing a selectable item", async () => {
  const product = "vehicle_skin";
  const rejected = async (change: (f: ReturnType<typeof fixture>) => void) => {
    const f = fixture(product);
    change(f);
    await expect(
      runJob(pixelBusGame, "pixel_bus." + product + "_compose", f.params, { inputs: f.inputs }),
    ).rejects.toMatchObject({ code: "PIXEL_BUS_SKIN_SELECTION_INVALID" });
  };
  await rejected((f) => {
    f.inputs.drive = [{ ...(f.inputs.drive?.[0] as TestInputItem), product: "ui_image" }];
  });
  await rejected((f) => {
    const d = f.inputs.drive?.[0] as TestInputItem;
    f.inputs.drive = [{ ...d, attributes: { production_usage: "production", ...d.attributes, frames: 1 } }];
  });
  await rejected((f) => {
    const d = f.inputs.drive?.[0] as TestInputItem;
    f.inputs.drive = [
      { ...d, attributes: { production_usage: "production", ...d.attributes, target_slot: "bead.body" } },
    ];
  });
  await rejected((f) => {
    const p = f.inputs.portrait?.[0] as TestInputItem;
    f.inputs.portrait = [{ ...p, item_id: "drive" }];
    f.params.portrait = "drive";
  });
  await rejected((f) => {
    const d = f.inputs.drive;
    f.inputs.drive = f.inputs.portrait as TestInputItem[];
    f.inputs.portrait = d as TestInputItem[];
    f.params.drive = "portrait";
    f.params.portrait = "drive";
  });
});
