// What items need to know about a product (ADR-0023 §1–§2), in one shape whether the product is declared in the code or
// left it (its last registered declaration): attribute types and constraints, the title attribute, media types and
// source roles in declaration order. Pure data; the application builds it from the registry and the games service.

export type AttributeType = "STRING" | "INTEGER" | "DECIMAL" | "BOOLEAN" | "ENUM" | "LIST";
export type ElementType = "STRING" | "INTEGER" | "DECIMAL" | "ENUM";

export interface AttributeSpec {
  readonly name: string;
  readonly type: AttributeType;
  /** LIST only. */
  readonly item_type: ElementType | null;
  readonly constraints: {
    readonly min?: number | undefined;
    readonly max?: number | undefined;
    readonly min_length?: number | undefined;
    readonly max_length?: number | undefined;
    readonly min_items?: number | undefined;
    readonly max_items?: number | undefined;
  };
  /** ENUM (or LIST of ENUM): the declared values in declaration order. */
  readonly enum_values: readonly string[] | null;
  readonly required: boolean;
}

export interface SourceSpec {
  readonly role: string;
  readonly product: string;
  readonly required: boolean;
  /** Absent: exactly one item (stored at position 0). */
  readonly many: { readonly min: number; readonly max: number } | null;
  /** Restoring is refused once such a source was purged (ADR-0020 §3, ADR-0042 §3). */
  readonly required_on_restore: boolean;
}

export interface ProductSpec {
  readonly review_required?: boolean;
  readonly review_tags?: Readonly<Record<"approved" | "rejected", readonly string[]>> | undefined;
  readonly id: string;
  /** False once the product left the code: its items stay readable, no new ones. */
  readonly active: boolean;
  /** 非空代码阶梯显式启用。 */
  readonly grading: boolean;
  readonly title_attribute: string;
  readonly attributes: readonly AttributeSpec[];
  readonly media: { readonly content: readonly string[]; readonly report: readonly string[] };
  /** In declaration order (thumbnail ties and source listings follow it). */
  readonly sources: readonly SourceSpec[];
}

/** One game's products, declared and deactivated. */
export interface Catalog {
  readonly game_id: string;
  readonly products: readonly ProductSpec[];
  product(id: string): ProductSpec | undefined;
}

export function catalogOf(gameId: string, products: readonly ProductSpec[]): Catalog {
  const byId = new Map(products.map((p) => [p.id, p]));
  return { game_id: gameId, products, product: (id) => byId.get(id) };
}

/** The scalar type a value of this attribute (or each element of a LIST) has. */
export function scalarTypeOf(attribute: AttributeSpec): ElementType | "BOOLEAN" {
  if (attribute.type === "LIST") {
    if (attribute.item_type === null) throw new Error(`LIST attribute ${attribute.name} has no item_type`);
    return attribute.item_type;
  }
  return attribute.type;
}

/** The index of `role` among the product's source roles, or -1 when the code no longer declares it. */
export function roleIndex(product: ProductSpec | undefined, role: string): number {
  return product === undefined ? -1 : product.sources.findIndex((s) => s.role === role);
}
