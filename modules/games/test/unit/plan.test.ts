// The change plan of a game (ADR-0043 §3–§4, §6): registration, adoption, entries, renames by `formerly`, errors.
import { expect, test } from "vitest";
import { type DeclaredProduct, frozenIds, planGame, type RegisteredProduct } from "../../application/plan.ts";
import { productDeclarationView } from "../../application/projection.ts";
import type { Decl } from "../../contract/schemas.ts";
import { album, sticker } from "../fixtures/registry.ts";

const declared = (view: Decl, extra: Partial<DeclaredProduct> = {}, position = 0): DeclaredProduct => ({
  id: view.id,
  position,
  view,
  formerly: [],
  attribute_formerly: {},
  ...extra,
});
const registered = (view: Decl, renamed_from: string | null = null): RegisteredProduct => ({
  id: view.id,
  position: 0,
  effective: view,
  renamed_from,
});
const stickerView = () => productDeclarationView(sticker);
const albumView = () => productDeclarationView(album);
const plan = (d: DeclaredProduct[], r: RegisteredProduct[], rechecks: string[] = []) =>
  planGame({ declared: d, registered: r, rechecks: new Set(rechecks) });

test("a new product is registered, an unchanged one only kept", () => {
  const result = plan([declared(stickerView()), declared(albumView(), {}, 1)], [registered(stickerView())]);
  expect(result.register.map((p) => p.id)).toEqual(["album"]);
  expect(result.keep.map((p) => p.id)).toEqual(["sticker"]);
  expect(result.entries).toEqual([]);
});

test("lossless differences are adopted, lossy ones wait as an IMPACT entry that freezes the product", () => {
  const renamed = { ...stickerView(), title: "新贴纸" };
  expect(plan([declared(renamed)], [registered(stickerView())]).adopt.map((a) => a.product.id)).toEqual(["sticker"]);

  const tighter = structuredClone(stickerView());
  (tighter.attributes[1] as { constraints: object }).constraints = { min: 5 };
  const result = plan([declared(tighter)], [registered(stickerView())]);
  expect(result.adopt).toEqual([]);
  expect(result.entries).toMatchObject([{ product_id: "sticker", kind: "IMPACT", renamed_to: null }]);
  expect([...frozenIds(result.entries)]).toEqual(["sticker"]);
});

test("the entry digest follows what is decided, not the order of the code's members", () => {
  const tighter = structuredClone(stickerView());
  (tighter.attributes[1] as { constraints: object }).constraints = { min: 5 };
  const a = plan([declared(tighter)], [registered(stickerView())]).entries[0];
  const b = plan([declared(tighter)], [registered(stickerView())]).entries[0];
  expect(a?.digest).toBe(b?.digest);
  (tighter.attributes[1] as { constraints: object }).constraints = { min: 6 };
  expect(plan([declared(tighter)], [registered(stickerView())]).entries[0]?.digest).not.toBe(a?.digest);
});

test("a registered product the code dropped is a DELETE entry", () => {
  const result = plan([declared(stickerView())], [registered(stickerView()), registered(albumView())]);
  expect(result.entries).toMatchObject([{ product_id: "album", kind: "DELETE" }]);
  expect([...frozenIds(result.entries)]).toEqual(["album"]);
});

test("formerly claims a registered product the code dropped: a RENAME that freezes both ids", () => {
  const poster = { ...albumView(), id: "poster" };
  const result = plan(
    [declared(stickerView()), declared(poster, { formerly: ["album"] }, 1)],
    [registered(stickerView()), registered(albumView())],
  );
  expect(result.entries).toMatchObject([{ product_id: "album", kind: "RENAME", renamed_to: "poster" }]);
  expect(result.registerRenamed).toMatchObject([{ from: "album", to: { id: "poster" } }]);
  expect(result.entries.some((e) => e.kind === "DELETE")).toBe(false);
  expect(new Set(frozenIds(result.entries))).toEqual(new Set(["album", "poster"]));
});

test("a pending rename survives a restart: the frozen target is not registered again", () => {
  const poster = { ...albumView(), id: "poster" };
  const result = plan(
    [declared(poster, { formerly: ["album"] })],
    [registered(poster, "album"), registered(albumView())],
  );
  expect(result.registerRenamed).toEqual([]);
  expect(result.entries).toMatchObject([{ product_id: "album", kind: "RENAME", renamed_to: "poster" }]);
});

test("a rename needs one claimed product, and the new id must not be registered on its own", () => {
  const poster = { ...albumView(), id: "poster" };
  const other = { ...stickerView(), id: "badge" };
  expect(() =>
    plan([declared(poster, { formerly: ["album", "badge"] })], [registered(albumView()), registered(other)]),
  ).toThrow(/claims album, badge/);
  expect(() =>
    plan([declared(poster, { formerly: ["album"] })], [registered(poster), registered(albumView())]),
  ).toThrow(/also claims album/);
  expect(() =>
    plan(
      [declared(poster, { formerly: ["album"] }), declared({ ...albumView(), id: "tile" }, { formerly: ["album"] })],
      [registered(albumView())],
    ),
  ).toThrow(/claimed by/);
});

test("formerly of a product that is still declared claims nothing", () => {
  const result = plan(
    [declared(stickerView(), { formerly: ["album"] }), declared(albumView(), {}, 1)],
    [registered(stickerView()), registered(albumView())],
  );
  expect(result.entries).toEqual([]);
});

test("an attribute's formerly renames it in the effective declaration before comparing; the entry lists the rename", () => {
  const code = structuredClone(stickerView());
  (code.attributes[1] as { name: string }).name = "width";
  code.summary_attributes = ["width"];
  const result = plan([declared(code, { attribute_formerly: { width: ["size"] } })], [registered(stickerView())]);
  expect(result.entries).toMatchObject([
    { product_id: "sticker", kind: "RENAME", renamed_to: null, attribute_renames: [{ from: "size", to: "width" }] },
  ]);
  // Only the rename: nothing else differs once the name is mapped.
  expect(result.entries[0]?.changes.map((c) => c.category)).toEqual(["RENAME"]);
});

test("the default ladder follows an attribute rename: only the rename is listed", () => {
  const ladder = (attribute: string) => [
    { id: "A", title: "甲", groups: [[{ attribute, op: "RANGE" as const, value: { min: 1 } }]] },
  ];
  const effective = { ...stickerView(), default_grades: ladder("size") };
  const code = structuredClone(effective);
  (code.attributes[1] as { name: string }).name = "width";
  code.summary_attributes = ["width"];
  code.default_grades = ladder("width");
  const result = plan([declared(code, { attribute_formerly: { width: ["size"] } })], [registered(effective)]);
  expect(result.entries[0]?.changes.map((c) => c.category)).toEqual(["RENAME"]);
});

test("a recheck makes an unchanged product an IMPACT entry, and survives as long as it is asked for", () => {
  const result = plan([declared(stickerView())], [registered(stickerView())], ["sticker"]);
  expect(result.entries).toMatchObject([{ product_id: "sticker", kind: "IMPACT", recheck: true }]);
  expect(result.keep).toEqual([]);
});
