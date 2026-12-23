// Product specs for the domain unit tests: a card with every attribute type, a deck sourced from cards (a single role
// and a many-role) and a box sourced from a deck (paths two levels deep).
import { type Catalog, catalogOf, type ProductSpec } from "../../domain/products.ts";

export const card: ProductSpec = {
  id: "card",
  active: true,
  grading: true,
  title_attribute: "name",
  attributes: [
    {
      name: "name",
      type: "STRING",
      item_type: null,
      constraints: { max_length: 4 },
      enum_values: null,
      required: true,
    },
    {
      name: "cost",
      type: "INTEGER",
      item_type: null,
      constraints: { min: 0, max: 10 },
      enum_values: null,
      required: true,
    },
    { name: "power", type: "DECIMAL", item_type: null, constraints: { min: -1.5 }, enum_values: null, required: false },
    { name: "foil", type: "BOOLEAN", item_type: null, constraints: {}, enum_values: null, required: false },
    { name: "rarity", type: "ENUM", item_type: null, constraints: {}, enum_values: ["N", "R", "SR"], required: false },
    {
      name: "tags",
      type: "LIST",
      item_type: "STRING",
      constraints: { min_items: 1, max_items: 3, max_length: 2 },
      enum_values: null,
      required: false,
    },
  ],
  media: { content: ["image/png"], report: [] },
  sources: [],
};

export const deck: ProductSpec = {
  id: "deck",
  active: true,
  grading: true,
  title_attribute: "name",
  attributes: [
    { name: "name", type: "STRING", item_type: null, constraints: {}, enum_values: null, required: true },
    { name: "size", type: "INTEGER", item_type: null, constraints: {}, enum_values: null, required: true },
  ],
  media: { content: ["application/json"], report: ["application/vnd.erp4.report+json"] },
  sources: [
    { role: "lead", product: "card", required: true, many: null, required_on_restore: false },
    { role: "extra", product: "card", required: false, many: { min: 1, max: 3 }, required_on_restore: false },
  ],
};

export const box: ProductSpec = {
  id: "box",
  active: true,
  grading: true,
  title_attribute: "name",
  attributes: [{ name: "name", type: "STRING", item_type: null, constraints: {}, enum_values: null, required: true }],
  media: { content: ["application/json"], report: [] },
  sources: [{ role: "core", product: "deck", required: true, many: null, required_on_restore: false }],
};

export const catalog: Catalog = catalogOf("cards", [card, deck, box]);
