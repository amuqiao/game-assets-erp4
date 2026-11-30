// Products (ADR-0023 §2–§4): what a game produces, its attributes, accepted media, sources, default grade ladder.
import type { AttributeDeclaration, AttributeScalar, AttributeValues } from "./attributes.ts";
import type { AppearanceColor, AppearanceIcon } from "./enums.ts";

/** One condition on an attribute (or a source path such as `lead.rarity`, ≤4 levels, never through a many-role). */
export type Condition = { readonly attribute: string } & (
  | { readonly op: "EXISTS" }
  | { readonly op: "EQ"; readonly value: AttributeScalar }
  | { readonly op: "IN" | "NOT_IN"; readonly value: readonly AttributeScalar[] }
  | { readonly op: "RANGE" | "LENGTH"; readonly value: { readonly min?: number; readonly max?: number } }
  | { readonly op: "CONTAINS"; readonly value: string | number }
);

/** A grade: OR across groups, AND within a group; an item takes the first grade it satisfies. */
export interface GradeDeclaration {
  readonly id: string;
  readonly title: string;
  readonly groups: readonly (readonly Condition[])[];
}

export interface SourceDeclaration {
  /** snake_case, unique within the product. */
  readonly role: string;
  readonly title: string;
  /** Product id in the same game. */
  readonly product: string;
  readonly required: boolean;
  /** Several items in this role (absent: exactly one). */
  readonly many?: { readonly min: number; readonly max: number };
}

/** Pure check of produced or imported content; returns the problems (empty when the content is acceptable). */
export type ContentValidator = (content: Uint8Array, attributes: AttributeValues) => readonly string[];

export interface ProductDeclaration {
  /** snake_case, unique within the game. */
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly attributes: readonly AttributeDeclaration[];
  /** A required STRING attribute: the item's name in lists and search. */
  readonly title_attribute: string;
  /**
   * Attributes the workbench lists show by default besides the title, in this order (ADR-0023 §2): declared attributes,
   * not the title attribute, no repeats, may be empty. Absent: every attribute is shown.
   */
  readonly summary_attributes?: readonly string[];
  /** Exact allowed media types; without `report` items carry no report. */
  readonly media: { readonly content: readonly string[]; readonly report?: readonly string[] };
  readonly sources?: readonly SourceDeclaration[];
  readonly validate_content?: ContentValidator;
  readonly default_grades?: readonly GradeDeclaration[];
  readonly appearance?: { readonly icon?: AppearanceIcon; readonly color?: AppearanceColor };
}

export function defineProduct(declaration: ProductDeclaration): ProductDeclaration {
  return declaration;
}
