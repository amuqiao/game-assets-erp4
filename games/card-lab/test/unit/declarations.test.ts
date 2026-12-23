import {
  type AttributeDeclaration,
  type GradeDeclaration,
  gameErrorPrefix,
  jsonSchemaOf,
  type ProductDeclaration,
} from "@erp4/sdk";
import { expect, test } from "vitest";
import { card, cardLabGame, combo, deck, drawBatch, drawCard, makeCombo, makeDeck } from "../../module.ts";
import { attributeProblems } from "./support/attributes.ts";
import { card as cardInput, runLeaf } from "./support/fakes.ts";
import { gradeOf } from "./support/grades.ts";

const products = new Map(cardLabGame.products.map((p) => [p.id, p]));

/** The attribute a condition path names, following source roles like the platform does. */
function resolve(product: ProductDeclaration, path: string): AttributeDeclaration {
  const segments = path.split(".");
  let current = product;
  for (const role of segments.slice(0, -1)) {
    const source = current.sources?.find((s) => s.role === role);
    if (source === undefined || source.many !== undefined) throw new Error(`bad role ${role} in ${path}`);
    current = products.get(source.product) as ProductDeclaration;
  }
  const attribute = current.attributes.find((a) => a.name === segments.at(-1));
  if (attribute === undefined) throw new Error(`no attribute for ${path}`);
  return attribute;
}

function ladderProblems(product: ProductDeclaration, ladder: readonly GradeDeclaration[]): string[] {
  const problems: string[] = [];
  for (const grade of ladder)
    for (const group of grade.groups)
      for (const c of group) {
        const attribute = resolve(product, c.attribute);
        const numeric = attribute.type === "INTEGER" || attribute.type === "DECIMAL";
        const fits = (v: unknown) =>
          attribute.type === "ENUM"
            ? attribute.enum_values?.some((e) => e.value === v) === true
            : numeric
              ? typeof v === "number"
              : typeof v === "string";
        const where = `${grade.id}: ${c.op} ${c.attribute}`;
        if (c.op === "RANGE" && !numeric) problems.push(`${where} needs a number`);
        if (c.op === "EQ" && !fits(c.value)) problems.push(`${where} value does not fit`);
        if ((c.op === "IN" || c.op === "NOT_IN") && !c.value.every(fits)) problems.push(`${where} value does not fit`);
        if (c.op === "LENGTH" || c.op === "CONTAINS") problems.push(`${where} unexpected here`);
      }
  return problems;
}

test("default_grades only name existing attributes (or source paths) and use values of the right type", () => {
  for (const product of cardLabGame.products) {
    expect(ladderProblems(product, product.default_grades ?? []), product.id).toEqual([]);
  }
  expect(card.default_grades?.map((g) => g.id)).toEqual(["challenge", "casual", "starter"]);
  expect(combo.default_grades?.flatMap((g) => g.groups.flat()).some((c) => c.attribute === "lead.rarity")).toBe(true);
  expect(deck.default_grades).toBeUndefined();
});

test("grade ids are unique, not reserved, and every grade has a Chinese title", () => {
  for (const product of cardLabGame.products) {
    const ids = (product.default_grades ?? []).map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(["UNGRADED", "PENDING"]).not.toContain(id);
    for (const g of product.default_grades ?? []) expect(g.title).toMatch(/[一-鿿]/);
  }
});

test("the card ladder grades by rarity and power: first match wins, no card is ungraded", () => {
  const grade = (rarity: string, power: number) =>
    gradeOf(card.default_grades ?? [], { attributes: { rarity, power, cost: 0, element: "fire", title: "t" } });
  expect(grade("legendary", 0)).toBe("challenge");
  expect(grade("epic", 3)).toBe("challenge");
  expect(grade("common", 15)).toBe("challenge");
  expect(grade("rare", 2)).toBe("casual");
  expect(grade("common", 8)).toBe("casual");
  expect(grade("common", 7)).toBe("starter");
  expect(grade("common", 0)).toBe("starter");
});

test("drawn cards land in all three grades", async () => {
  const seen = new Set<string>();
  for (let seed = 0; seed < 100; seed++)
    for (const item of (await runLeaf(drawCard, { seed, count: 5 })).items)
      seen.add(gradeOf(card.default_grades ?? [], { attributes: item.attributes }));
  expect([...seen].sort()).toEqual(["casual", "challenge", "starter"]);
});

test("the combo ladder follows the source path lead.rarity", async () => {
  const ladder = combo.default_grades ?? [];
  const make = async (leadRarity: string, leadPower: number, supportPower: number) => {
    const lead = cardInput("fire", leadPower, 0, leadRarity);
    const out = await runLeaf(
      makeCombo,
      { title: "c" },
      { inputs: { lead: [lead], support: [cardInput("water", supportPower)] } },
    );
    return gradeOf(ladder, {
      attributes: out.items[0]?.attributes ?? {},
      sources: { lead: { attributes: lead.attributes } },
    });
  };
  expect(await make("legendary", 1, 1)).toBe("ace");
  expect(await make("rare", 1, 1)).toBe("solid");
  expect(await make("common", 20, 20)).toBe("solid"); // synergy 40 >= 35
  expect(await make("common", 5, 5)).toBe("basic");
  // Without the lead source the path is missing, and a missing attribute meets no condition.
  expect(gradeOf(ladder, { attributes: { title: "c", synergy: 10 } })).toBe("UNGRADED");
});

test("every product is well formed: key attributes, a required STRING title, media and enum titles", () => {
  for (const product of cardLabGame.products) {
    const keys = product.attributes.filter((a) => a.key === true);
    expect(keys.length, product.id).toBeGreaterThanOrEqual(1);
    expect(keys.length, product.id).toBeLessThanOrEqual(8);
    const title = product.attributes.find((a) => a.name === product.title_attribute);
    expect([title?.type, title?.required]).toEqual(["STRING", true]);
    expect(product.media.content).toEqual(["text/plain"]);
    expect(product.appearance?.icon).toBeDefined();
    for (const a of product.attributes) for (const e of a.enum_values ?? []) expect(e.title).toMatch(/[一-鿿]/);
  }
  expect(card.attributes.find((a) => a.name === "rarity")?.source).toBe("MEASURED");
});

test("sources: combo needs a lead and a support card, deck a core combo and an optional extra card", () => {
  expect(combo.sources?.map((s) => [s.role, s.product, s.required])).toEqual([
    ["lead", "card", true],
    ["support", "card", true],
  ]);
  expect(deck.sources?.map((s) => [s.role, s.product, s.required])).toEqual([
    ["core", "combo", true],
    ["extra", "card", false],
  ]);
});

test("the attribute checker itself catches violations (so the passing runs above mean something)", () => {
  expect(attributeProblems(card, { title: "x", element: "lava", rarity: "common", cost: 11, power: 1.5 })).toEqual([
    'element: "lava" is not declared',
    "cost: above max",
    "power: not a safe integer",
  ]);
  expect(attributeProblems(deck, { title: "x", elements: [], extra: 1 })).toEqual([
    "extra: not declared",
    "elements: too few items",
  ]);
  expect(attributeProblems(combo, {})).toEqual(["title: required", "synergy: required"]);
});

test("game identity and registrations are consistent", () => {
  expect(cardLabGame.id).toBe("card-lab");
  expect(gameErrorPrefix(cardLabGame.id)).toBe("CARD_LAB");
  expect(cardLabGame.jobs.map((j) => j.type)).toEqual([
    "card_lab.card_draw",
    "card_lab.combo_make",
    "card_lab.deck_make",
    "card_lab.card_draw_batch",
  ]);
  for (const job of cardLabGame.jobs) expect(job.description.length).toBeGreaterThan(0);
});

test("job parameters show words, not keys: every parameter has a Chinese title, elements offer their titles", () => {
  for (const job of cardLabGame.jobs) {
    const properties = jsonSchemaOf(job.params).properties as Record<string, { title?: string }>;
    for (const [name, schema] of Object.entries(properties))
      expect(schema.title, `${job.type} ${name}`).toMatch(/[一-鿿]/);
  }
  const elementChoices = [
    { type: "string", const: "fire", title: "火" },
    { type: "string", const: "water", title: "水" },
    { type: "string", const: "earth", title: "土" },
    { type: "string", const: "air", title: "风" },
  ];
  expect(jsonSchemaOf(drawCard.params)).toMatchObject({
    properties: {
      element: { type: "string", title: "元素", description: "只抽这种元素的卡，不填不限", oneOf: elementChoices },
    },
  });
  expect(jsonSchemaOf(makeDeck.params)).toMatchObject({
    properties: { themes: { items: { type: "string", oneOf: elementChoices } } },
  });
  expect(jsonSchemaOf(drawBatch.params)).toMatchObject({
    properties: { draws: { items: { properties: { element: { oneOf: elementChoices } } } } },
  });
});
