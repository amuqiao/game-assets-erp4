// Product declarations (ADR-0023): attribute types from the closed set with matching constraints, the title attribute,
// the summary attributes, key facts, media types, sources and the default grade ladder whose conditions must fit the
// attributes they name.
import {
  APPEARANCE_COLORS,
  APPEARANCE_ICONS,
  ATTRIBUTE_ITEM_TYPES,
  ATTRIBUTE_SOURCES,
  ATTRIBUTE_TYPES,
  type AttributeDeclaration,
  type AttributeItemType,
  type AttributeScalar,
  CONDITION_OPS,
  type Condition,
  type GameDeclaration,
  type GradeDeclaration,
  jsonSchemaOf,
  type ProductDeclaration,
  RESERVED_GRADE_IDS,
} from "@erp4/sdk";
import { isNonEmptyText, type Problems, SNAKE } from "./problems.ts";

const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
const GRADE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const KEY_ATTRIBUTES = { min: 1, max: 8 };
const LADDER_LIMITS = { grades: 50, groups: 8, conditions: 20, values: 2000 };
const MAX_PATH_DEPTH = 4;

type ConstraintKey = "min" | "max" | "min_length" | "max_length" | "min_items" | "max_items";

const ELEMENT_CONSTRAINTS: Readonly<Record<AttributeItemType, readonly ConstraintKey[]>> = {
  STRING: ["min_length", "max_length"],
  INTEGER: ["min", "max"],
  DECIMAL: ["min", "max"],
  ENUM: [],
};

function allowedConstraints(attribute: AttributeDeclaration): readonly ConstraintKey[] {
  switch (attribute.type) {
    case "STRING":
    case "INTEGER":
    case "DECIMAL":
    case "ENUM":
      return ELEMENT_CONSTRAINTS[attribute.type];
    case "BOOLEAN":
      return [];
    case "LIST":
      return ["min_items", "max_items", ...(attribute.item_type ? ELEMENT_CONSTRAINTS[attribute.item_type] : [])];
  }
}

/** The scalar type values of this attribute (or its elements) have. */
function scalarType(attribute: AttributeDeclaration): AttributeItemType | "BOOLEAN" | undefined {
  if (attribute.type === "LIST") return attribute.item_type;
  if (attribute.type === "BOOLEAN") return "BOOLEAN";
  return attribute.type;
}

function checkAttribute(problems: Problems, where: string, attribute: AttributeDeclaration): void {
  const at = `${where} attribute "${attribute.name}"`;
  if (!SNAKE.test(attribute.name)) problems.add(at, "name must be snake_case");
  if (!isNonEmptyText(attribute.title)) problems.add(at, "has no title");
  if (!(ATTRIBUTE_TYPES as readonly string[]).includes(attribute.type)) {
    problems.add(at, `type "${String(attribute.type)}" is not one of ${ATTRIBUTE_TYPES.join(", ")}`);
    return;
  }
  if (!(ATTRIBUTE_SOURCES as readonly string[]).includes(attribute.source))
    problems.add(at, `source must be one of ${ATTRIBUTE_SOURCES.join(", ")}`);
  if (attribute.type === "LIST") {
    if (!(ATTRIBUTE_ITEM_TYPES as readonly string[]).includes(attribute.item_type ?? ""))
      problems.add(at, `LIST needs item_type, one of ${ATTRIBUTE_ITEM_TYPES.join(", ")}`);
  } else if (attribute.item_type !== undefined) problems.add(at, "item_type is only for LIST");

  const constraints = attribute.constraints ?? {};
  const allowed = allowedConstraints(attribute);
  for (const [key, value] of Object.entries(constraints)) {
    if (!allowed.includes(key as ConstraintKey)) {
      problems.add(
        at,
        `constraint ${key} does not apply to ${attribute.type}${attribute.item_type ? ` of ${attribute.item_type}` : ""}`,
      );
      continue;
    }
    const counting = key.endsWith("_length") || key.endsWith("_items");
    const integral = counting || scalarType(attribute) === "INTEGER";
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      (integral && !Number.isSafeInteger(value)) ||
      (counting && value < 0)
    )
      problems.add(
        at,
        `constraint ${key} must be a ${counting ? "non-negative integer" : integral ? "safe integer" : "finite number"}`,
      );
  }
  for (const [low, high] of [
    ["min", "max"],
    ["min_length", "max_length"],
    ["min_items", "max_items"],
  ] as const) {
    const a = constraints[low];
    const b = constraints[high];
    if (a !== undefined && b !== undefined && a > b) problems.add(at, `${low} is greater than ${high}`);
  }

  const isEnum = scalarType(attribute) === "ENUM";
  if (isEnum) {
    const values = attribute.enum_values ?? [];
    if (values.length === 0) problems.add(at, "ENUM needs enum_values");
    for (const entry of values) {
      if (!isNonEmptyText(entry.value)) problems.add(at, "an enum value is empty");
      if (!isNonEmptyText(entry.title)) problems.add(at, `enum value "${entry.value}" has no title`);
    }
    problems.duplicates(at, "enum value", values, (v) => v.value);
  } else if (attribute.enum_values !== undefined) problems.add(at, "enum_values is only for ENUM");
}

function scalarFits(attribute: AttributeDeclaration, value: unknown): value is AttributeScalar {
  switch (scalarType(attribute)) {
    case "STRING":
      return typeof value === "string";
    case "ENUM":
      return typeof value === "string" && (attribute.enum_values ?? []).some((e) => e.value === value);
    case "INTEGER":
      return Number.isSafeInteger(value);
    case "DECIMAL":
      return typeof value === "number" && Number.isFinite(value);
    case "BOOLEAN":
      return typeof value === "boolean";
    default:
      return false;
  }
}

function boundsFit(value: unknown, integral: boolean): boolean {
  if (typeof value !== "object" || value === null) return false;
  const { min, max, ...rest } = value as { min?: unknown; max?: unknown };
  if (Object.keys(rest).length > 0 || (min === undefined && max === undefined)) return false;
  const ok = (n: unknown) =>
    n === undefined || (typeof n === "number" && (integral ? Number.isSafeInteger(n) && n >= 0 : Number.isFinite(n)));
  return ok(min) && ok(max) && (min === undefined || max === undefined || (min as number) <= (max as number));
}

/** The attribute a condition path names (`attr` or `role.….attr`), or a reason it cannot be resolved. */
function resolvePath(game: GameDeclaration, product: ProductDeclaration, path: string): AttributeDeclaration | string {
  const segments = path.split(".");
  if (segments.length > MAX_PATH_DEPTH) return `path "${path}" is deeper than ${MAX_PATH_DEPTH} levels`;
  let current = product;
  for (const role of segments.slice(0, -1)) {
    const source = current.sources?.find((s) => s.role === role);
    if (source === undefined) return `"${role}" is not a source role of product ${current.id}`;
    if (source.many !== undefined) return `path goes through many-role "${role}"`;
    const next = game.products.find((p) => p.id === source.product);
    if (next === undefined) return `source role "${role}" names an unknown product`;
    current = next;
  }
  const name = segments.at(-1) as string;
  return current.attributes.find((a) => a.name === name) ?? `product ${current.id} has no attribute "${name}"`;
}

function checkCondition(
  problems: Problems,
  at: string,
  game: GameDeclaration,
  product: ProductDeclaration,
  condition: Condition,
): number {
  if (!(CONDITION_OPS as readonly string[]).includes(condition.op)) {
    problems.add(at, `op "${String(condition.op)}" is not one of ${CONDITION_OPS.join(", ")}`);
    return 0;
  }
  const attribute = resolvePath(game, product, condition.attribute);
  if (typeof attribute === "string") {
    problems.add(at, attribute);
    return 0;
  }
  const scalar = attribute.type !== "LIST";
  const bad = (why: string) => problems.add(at, `${condition.op} on ${attribute.name} (${attribute.type}): ${why}`);
  switch (condition.op) {
    case "EXISTS":
      return 0;
    case "EQ":
      // On a LIST the value is the whole list, equal element by element in order (ADR-0023 §3).
      if (!scalar) {
        if (!Array.isArray(condition.value)) bad("needs a list value");
        else if (!condition.value.every((v) => scalarFits(attribute, v))) bad("an element does not fit the list");
      } else if (!scalarFits(attribute, condition.value)) bad("value does not fit the attribute");
      return 1;
    case "IN":
    case "NOT_IN":
      if (!scalar) bad("needs a scalar attribute");
      else if (!Array.isArray(condition.value) || condition.value.length === 0) bad("needs a non-empty array");
      else if (!condition.value.every((v) => scalarFits(attribute, v))) bad("a value does not fit the attribute");
      return Array.isArray(condition.value) ? condition.value.length : 0;
    case "RANGE":
      if (attribute.type !== "INTEGER" && attribute.type !== "DECIMAL") bad("needs INTEGER or DECIMAL");
      else if (!boundsFit(condition.value, false)) bad("needs { min?, max? } with min ≤ max");
      return 2;
    case "CONTAINS":
      if (attribute.type !== "LIST") bad("needs a LIST attribute");
      else if (!scalarFits(attribute, condition.value)) bad("value does not fit the list's element type");
      return 1;
    case "LENGTH":
      if (attribute.type !== "STRING" && attribute.type !== "LIST") bad("needs STRING or LIST");
      else if (!boundsFit(condition.value, true)) bad("needs { min?, max? } of non-negative integers with min ≤ max");
      return 2;
  }
}

function checkGrades(
  problems: Problems,
  where: string,
  game: GameDeclaration,
  product: ProductDeclaration,
  grades: readonly GradeDeclaration[],
): void {
  if (grades.length > LADDER_LIMITS.grades) problems.add(where, `has more than ${LADDER_LIMITS.grades} default grades`);
  problems.duplicates(where, "grade id", grades, (g) => g.id);
  let values = 0;
  for (const grade of grades) {
    const at = `${where} grade "${grade.id}"`;
    if (!GRADE_ID.test(grade.id)) problems.add(at, "id must be 1–32 letters, digits, _ or -");
    if ((RESERVED_GRADE_IDS as readonly string[]).includes(grade.id))
      problems.add(at, "id is reserved by the platform");
    if (!isNonEmptyText(grade.title)) problems.add(at, "has no title");
    if (grade.groups.length === 0) problems.add(at, "has no condition group");
    if (grade.groups.length > LADDER_LIMITS.groups) problems.add(at, `has more than ${LADDER_LIMITS.groups} groups`);
    for (const [g, group] of grade.groups.entries()) {
      if (group.length > LADDER_LIMITS.conditions)
        problems.add(at, `group ${g + 1} has more than ${LADDER_LIMITS.conditions} conditions`);
      for (const [c, condition] of group.entries())
        values += checkCondition(problems, `${at} group ${g + 1} condition ${c + 1}`, game, product, condition);
    }
  }
  if (values > LADDER_LIMITS.values)
    problems.add(where, `default grades hold more than ${LADDER_LIMITS.values} values`);
}

/**
 * `measure_content` reads the MEASURED attributes on the server (ADR-0042 §1): it needs some to read; an importable
 * product whose required attributes include a MEASURED one needs it, or no import could ever supply that value.
 */
function checkMeasuring(problems: Problems, at: string, product: ProductDeclaration): void {
  const measured = product.attributes.filter((a) => a.source === "MEASURED");
  if (product.measure_content !== undefined && typeof product.measure_content !== "function")
    problems.add(at, "measure_content must be a function");
  // Measuring reads content that validation has already accepted: a measurer never sees malformed bytes.
  if (product.measure_content !== undefined && product.validate_content === undefined)
    problems.add(at, "measure_content needs validate_content (the content is validated before it is measured)");
  if (product.measure_content !== undefined && measured.length === 0)
    problems.add(at, "measure_content is declared but the product has no MEASURED attribute");
  // A PRODUCED attribute is a fact of how a Job made the item: optional, so imports and old items need not have it.
  for (const attribute of product.attributes)
    if (attribute.source === "PRODUCED" && attribute.required)
      problems.add(at, `PRODUCED attribute "${attribute.name}" must not be required`);
  if (product.importable !== undefined && typeof product.importable !== "boolean")
    problems.add(at, "importable must be a boolean");
  const required = measured.filter((a) => a.required).map((a) => a.name);
  if (product.importable === true && product.measure_content === undefined && required.length > 0)
    problems.add(at, `importable but required MEASURED attributes ${required.join(", ")} have no measure_content`);
}

/**
 * `media.frames` (ADR-0042 §12): an image content is a strip of frames; the count comes from a required INTEGER
 * attribute, the optional state names from a LIST of STRING attribute.
 */
function checkFrames(problems: Problems, at: string, product: ProductDeclaration): void {
  const frames = product.media.frames;
  if (frames === undefined) return;
  if (!product.media.content.every((type) => type.startsWith("image/")))
    problems.add(at, "media.frames is only for image contents");
  const count = product.attributes.find((a) => a.name === frames.count);
  if (count === undefined || count.type !== "INTEGER" || !count.required)
    problems.add(at, `media.frames.count "${frames.count}" must name a required INTEGER attribute`);
  for (const field of ["labels", "layers", "anchors"] as const) {
    const name = frames[field];
    if (name === undefined) continue;
    const list = product.attributes.find((a) => a.name === name);
    if (list === undefined || list.type !== "LIST" || list.item_type !== "STRING")
      problems.add(at, `media.frames.${field} "${name}" must name a LIST of STRING attribute`);
  }
}

/** `media.waveform` (ADR-0042 §12): an audio content's peaks come from a MEASURED LIST of DECIMAL attribute. */
function checkWaveform(problems: Problems, at: string, product: ProductDeclaration): void {
  const name = product.media.waveform;
  if (name === undefined) return;
  if (!product.media.content.every((type) => type.startsWith("audio/")))
    problems.add(at, "media.waveform is only for audio contents");
  const peaks = product.attributes.find((a) => a.name === name);
  if (peaks === undefined || peaks.type !== "LIST" || peaks.item_type !== "DECIMAL" || peaks.source !== "MEASURED")
    problems.add(at, `media.waveform "${name}" must name a MEASURED LIST of DECIMAL attribute`);
}

/** `media.loop` (ADR-0042 §4): the default of an audio player's loop switch comes from a BOOLEAN attribute. */
function checkLoop(problems: Problems, at: string, product: ProductDeclaration): void {
  const name = product.media.loop;
  if (name === undefined) return;
  if (!product.media.content.every((type) => type.startsWith("audio/")))
    problems.add(at, "media.loop is only for audio contents");
  const flag = product.attributes.find((a) => a.name === name);
  if (flag === undefined || flag.type !== "BOOLEAN")
    problems.add(at, `media.loop "${name}" must name a BOOLEAN attribute`);
}

/** `media.nine_slice` (ADR-0042 §12): an image content's margins come from four required INTEGER attributes. */
function checkNineSlice(problems: Problems, at: string, product: ProductDeclaration): void {
  const slice = product.media.nine_slice;
  if (slice === undefined) return;
  if (!product.media.content.every((type) => type.startsWith("image/")))
    problems.add(at, "media.nine_slice is only for image contents");
  for (const side of ["top", "right", "bottom", "left"] as const) {
    const margin = product.attributes.find((a) => a.name === slice[side]);
    if (margin === undefined || margin.type !== "INTEGER" || !margin.required)
      problems.add(at, `media.nine_slice.${side} "${String(slice[side])}" must name a required INTEGER attribute`);
  }
}

/** `slot_attribute` (ADR-0042 §9) names a STRING attribute; `slot_spec` has a schema and a conditions function. */
function checkSlotDeclarations(problems: Problems, at: string, product: ProductDeclaration): void {
  const name = product.slot_attribute;
  if (name !== undefined) {
    const attribute = product.attributes.find((a) => a.name === name);
    if (attribute === undefined || attribute.type !== "STRING")
      problems.add(at, `slot_attribute "${name}" must name a STRING attribute`);
  }
  const spec = product.slot_spec;
  if (spec === undefined) return;
  if (typeof spec.conditions !== "function") problems.add(at, "slot_spec.conditions must be a function");
  try {
    jsonSchemaOf(spec.schema);
  } catch (error) {
    problems.add(at, `slot_spec.schema cannot be expressed as JSON Schema: ${(error as Error).message}`);
  }
}

/** `formerly` names (ADR-0043 §6): snake_case, none still declared, none claimed twice. */
function checkFormerly(
  problems: Problems,
  at: string,
  claimant: string,
  formerly: readonly string[] | undefined,
  declared: ReadonlySet<string>,
  claimed: Map<string, string>,
): void {
  for (const old of formerly ?? []) {
    if (!SNAKE.test(old)) problems.add(at, `formerly "${old}" must be snake_case`);
    if (declared.has(old)) problems.add(at, `formerly "${old}" is still declared`);
    const other = claimed.get(old);
    if (other !== undefined) problems.add(at, `formerly "${old}" is also claimed by ${other}`);
    claimed.set(old, claimant);
  }
}

export function checkProducts(problems: Problems, game: GameDeclaration): void {
  const where = `game ${game.id}`;
  problems.duplicates(where, "product id", game.products, (p) => p.id);
  const productIds = new Set(game.products.map((p) => p.id));
  const claimedProducts = new Map<string, string>();
  for (const product of game.products) {
    const at = `${where} product "${product.id}"`;
    if (!SNAKE.test(product.id)) problems.add(at, "id must be snake_case");
    if (!isNonEmptyText(product.title)) problems.add(at, "has no title");

    checkFormerly(problems, at, `product "${product.id}"`, product.formerly, productIds, claimedProducts);
    const attributeNames = new Set(product.attributes.map((a) => a.name));
    const claimedAttributes = new Map<string, string>();
    for (const attribute of product.attributes)
      checkFormerly(
        problems,
        `${at} attribute "${attribute.name}"`,
        `attribute "${attribute.name}"`,
        attribute.formerly,
        attributeNames,
        claimedAttributes,
      );
    problems.duplicates(at, "attribute", product.attributes, (a) => a.name);
    for (const attribute of product.attributes) checkAttribute(problems, at, attribute);

    const title = product.attributes.find((a) => a.name === product.title_attribute);
    if (title === undefined) problems.add(at, `title_attribute "${product.title_attribute}" is not an attribute`);
    else if (title.type !== "STRING" || !title.required)
      problems.add(at, `title_attribute "${product.title_attribute}" must be a required STRING`);

    const describing = product.description_attribute;
    if (describing !== undefined) {
      const description = product.attributes.find((a) => a.name === describing);
      if (description === undefined) problems.add(at, `description_attribute "${describing}" is not an attribute`);
      else if (description.type !== "STRING")
        problems.add(at, `description_attribute "${describing}" must be a STRING`);
      if (describing === product.title_attribute) problems.add(at, "description_attribute is the title attribute");
    }

    if (product.review_tags) {
      if (!product.review_required) problems.add(at, "review_tags requires review_required");
      for (const decision of ["approved", "rejected"] as const) {
        const tags = product.review_tags[decision];
        problems.duplicates(at, `review_tags.${decision}`, tags, (tag) => tag);
        if (tags.length > 12 || tags.some((tag) => !tag || tag.trim() !== tag || tag.length > 32))
          problems.add(at, `review_tags.${decision} expects up to 12 trimmed tags of 1–32 characters`);
      }
    }

    const summary = product.summary_attributes ?? [];
    problems.duplicates(at, "summary attribute", summary, (name) => name);
    for (const name of new Set(summary)) {
      if (name === product.title_attribute) problems.add(at, `summary_attributes lists the title attribute "${name}"`);
      else if (!product.attributes.some((a) => a.name === name))
        problems.add(at, `summary_attributes names unknown attribute "${name}"`);
    }

    const keys = product.attributes.filter((a) => a.key === true).length;
    if (keys < KEY_ATTRIBUTES.min || keys > KEY_ATTRIBUTES.max)
      problems.add(at, `needs ${KEY_ATTRIBUTES.min}–${KEY_ATTRIBUTES.max} key attributes, has ${keys}`);

    if (product.media.content.length === 0) problems.add(at, "media.content lists no media type");
    for (const type of [...product.media.content, ...(product.media.report ?? [])])
      if (!MEDIA_TYPE.test(type)) problems.add(at, `"${type}" is not a media type`);
    const maxBytes = product.media.max_bytes;
    if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 1))
      problems.add(at, "media.max_bytes must be a positive safe integer");
    const fields = product.media.fields;
    if (fields !== undefined) {
      if (!product.media.content.every((type) => type === "application/json" || type.endsWith("+json")))
        problems.add(at, "media.fields is only for JSON contents");
      if (fields.length === 0) problems.add(at, "media.fields lists no field");
      problems.duplicates(at, "content field", fields, (f) => f.key);
      for (const field of fields)
        if (!isNonEmptyText(field.key) || !isNonEmptyText(field.title))
          problems.add(at, "every media.fields entry needs a key and a title");
    }
    checkFrames(problems, at, product);
    checkWaveform(problems, at, product);
    checkLoop(problems, at, product);
    checkNineSlice(problems, at, product);
    checkSlotDeclarations(problems, at, product);
    checkMeasuring(problems, at, product);

    const sources = product.sources ?? [];
    problems.duplicates(at, "source role", sources, (s) => s.role);
    for (const source of sources) {
      const sat = `${at} source "${source.role}"`;
      if (!SNAKE.test(source.role)) problems.add(sat, "role must be snake_case");
      if (!isNonEmptyText(source.title)) problems.add(sat, "has no title");
      if (!game.products.some((p) => p.id === source.product))
        problems.add(sat, `names unknown product "${source.product}"`);
      for (const flag of ["required_on_restore", "propagate", "reference"] as const)
        if (source[flag] !== undefined && typeof source[flag] !== "boolean")
          problems.add(sat, `${flag} must be a boolean`);
      if (
        source.reference === true &&
        !(game.products.find((p) => p.id === source.product)?.media?.content ?? []).includes("image/png")
      )
        problems.add(sat, "reference needs a source product delivering image/png");
      if (source.many !== undefined) {
        const { min, max } = source.many;
        if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 0 || max < 1 || min > max)
          problems.add(sat, "many needs integers 0 ≤ min ≤ max, max ≥ 1");
      }
    }

    if (product.default_grades !== undefined) checkGrades(problems, at, game, product, product.default_grades);

    const { icon, color } = product.appearance ?? {};
    if (icon !== undefined && !(APPEARANCE_ICONS as readonly string[]).includes(icon))
      problems.add(at, `appearance icon "${icon}" is not an AppearanceIcon`);
    if (color !== undefined && !(APPEARANCE_COLORS as readonly string[]).includes(color))
      problems.add(at, `appearance color "${color}" is not an AppearanceColor`);
  }
}
