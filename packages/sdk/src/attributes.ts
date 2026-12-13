// Attributes (ADR-0023 §1): small, typed facts fixed when an item is produced. The type set is closed.
import type { AttributeItemType, AttributeSource, AttributeType } from "./enums.ts";

export type AttributeScalar = string | number | boolean;

/** A value as stored on an item: one of the shapes of its attribute's type. */
export type AttributeValue = AttributeScalar | readonly (string | number)[];

export type AttributeValues = Readonly<Record<string, AttributeValue>>;

/**
 * Constraints by type: `min`/`max` for INTEGER and DECIMAL (and LIST elements of those), `min_length`/`max_length`
 * for STRING (and STRING elements), `min_items`/`max_items` for LIST.
 */
export interface AttributeConstraints {
  readonly min?: number;
  readonly max?: number;
  readonly min_length?: number;
  readonly max_length?: number;
  readonly min_items?: number;
  readonly max_items?: number;
}

export interface EnumValue {
  readonly value: string;
  /** Chinese, required. */
  readonly title: string;
}

export interface AttributeDeclaration {
  /** snake_case, unique within the product. */
  readonly name: string;
  /** Former names of this attribute (ADR-0043 §6), like `ProductDeclaration.formerly`. */
  readonly formerly?: readonly string[];
  readonly title: string;
  readonly type: AttributeType;
  /** LIST only: the element type. */
  readonly item_type?: AttributeItemType;
  readonly constraints?: AttributeConstraints;
  /** ENUM (or LIST of ENUM) only, required there. */
  readonly enum_values?: readonly EnumValue[];
  readonly required: boolean;
  readonly source: AttributeSource;
  readonly unit?: string;
  readonly description?: string;
  /** A key fact: what best represents the item (1–8 per product). */
  readonly key?: boolean;
}
