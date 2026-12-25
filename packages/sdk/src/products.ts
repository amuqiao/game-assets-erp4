// Products (ADR-0023 §2–§4): what a game produces, its attributes, accepted media, sources, default grade ladder.
import type { z } from "zod";
import type { AssetPackAudioEntry, AssetPackImageEntry } from "./asset-pack/schema.ts";
import type { AttributeDeclaration, AttributeScalar, AttributeValues } from "./attributes.ts";
import type { AppearanceColor, AppearanceIcon } from "./enums.ts";

/** One condition on an attribute (or a source path such as `lead.rarity`, ≤4 levels, never through a many-role). */
export type Condition = { readonly attribute: string } & (
  | { readonly op: "EXISTS" }
  /** On a LIST attribute the value is the whole list: equal element by element, in order (ADR-0023 §3, M12). */
  | { readonly op: "EQ"; readonly value: AttributeScalar | readonly (string | number)[] }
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
  /** Restoring the item is refused once one of these sources was purged (ADR-0020 §3, ADR-0042 §3). */
  readonly required_on_restore?: boolean;
  /** 只允许产件任务绑定，禁止导入者声称该生产关系。 */
  readonly production_only?: boolean;
  /**
   * Whoever consumes the item consumes these sources too (ADR-0042 §6): a production or batch that references the item
   * in a top-level parameter gets them bound and locked as inputs (`<parameter>.<role>`, read with `readInput`) and
   * may hand their digests to `images.generate` as references. E.g. a style's reference images.
   */
  readonly propagate?: boolean;
  /**
   * Items a production or batch binds directly in this role are specified references (ADR-0042 §6): admission grants
   * their digests to `images.generate` (PNG only), ahead of the `propagate` ones, so the game may pass them as the
   * first references (e.g. derive a car body from the whole car). The role's product must deliver `image/png`.
   */
  readonly reference?: boolean;
}

/** Pure check of produced or imported content; returns the problems (empty when the content is acceptable). */
export type ContentValidator = (content: Uint8Array, attributes: AttributeValues) => readonly string[];

/**
 * Pure: the product's `MEASURED` attributes read from the content (ADR-0042 §1). The server calls it on import and
 * when production output is stored, after `validate_content` accepted the content; nobody else supplies them.
 */
export type ContentMeasurer = (content: Uint8Array) => AttributeValues;

/**
 * Pure: `PRODUCED` attributes that follow from the given ones, written when the item is IMPORTED (production Jobs write
 * their own). E.g. a skin image's `anchor_names` from its `anchors`. The server calls it after `validate_content`.
 */
export type ProducedDeriver = (attributes: AttributeValues) => AttributeValues;

/** A top-level field of a JSON content and its title (`media.fields`). */
export interface ContentField {
  readonly key: string;
  readonly title: string;
}

/**
 * A content that is a horizontal strip of equal frames (`media.frames`, ADR-0042 §12): `count` names the INTEGER
 * attribute holding the frame count, `labels` the optional LIST of STRING attribute naming each frame (state names).
 * `layers` the optional LIST of STRING attribute naming layers stacked as rows top to bottom (equal height, same frame
 * layout; `shade` / `detail` / `highlight` follow the tinting convention), `anchors` the optional LIST of STRING
 * attribute of anchors `name@x,y` in frame-normalized coordinates (0–1, origin top left; `parseAnchor`).
 * The workbench cuts, labels, composes and marks by them; it knows no product.
 */
export interface ContentFrames {
  readonly count: string;
  readonly labels?: string;
  readonly layers?: string;
  readonly anchors?: string;
}

/** An anchor point of a frame: a name and frame-normalized coordinates (0–1, origin top left). */
export interface Anchor {
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

/** `name@x,y`: a lower-case dotted name, coordinates 0–1 with up to 4 decimals. */
export const ANCHOR_PATTERN =
  /^([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*)@(0(?:\.\d{1,4})?|1(?:\.0{1,4})?),(0(?:\.\d{1,4})?|1(?:\.0{1,4})?)$/;

/** Parses `name@x,y`; null when it does not match `ANCHOR_PATTERN`. */
export function parseAnchor(text: string): Anchor | null {
  const match = ANCHOR_PATTERN.exec(text);
  if (match === null) return null;
  return { name: match[1] as string, x: Number(match[2]), y: Number(match[3]) };
}

/** `name@x,y` with coordinates rounded to 4 decimals and clamped to 0–1. */
export function formatAnchor(anchor: Anchor): string {
  const fix = (v: number) => String(Math.round(Math.min(1, Math.max(0, v)) * 10_000) / 10_000);
  return `${anchor.name}@${fix(anchor.x)},${fix(anchor.y)}`;
}

/**
 * The four attributes holding a nine-slice image's margins in pixels (`media.nine_slice`, ADR-0042 §12): each names a
 * required INTEGER attribute. The workbench stretches the image by them with the browser's own `border-image`.
 */
export interface ContentNineSlice {
  readonly top: string;
  readonly right: string;
  readonly bottom: string;
  readonly left: string;
}

/**
 * What a slot of a delivery album asks of its item (ADR-0042 §9–§10): `schema` validates the `spec` a slot manifest
 * carries for this product (published as JSON Schema); `conditions` is a pure function of the spec (and of the game's
 * tokens it may read) giving the conditions an item must satisfy to sit in the slot. They are computed when used,
 * never stored.
 */
export interface SlotSpecDeclaration<S extends z.ZodType = z.ZodType> {
  readonly schema: S;
  conditions(spec: z.output<S>): readonly Condition[];
}

/** Types a slot spec declaration: the schema fixes what `conditions` receives. */
export function defineSlotSpec<S extends z.ZodType>(declaration: SlotSpecDeclaration<S>): SlotSpecDeclaration {
  return declaration as SlotSpecDeclaration;
}

/** Facts the platform reads from an item's file header: `sample_frames` of a WAV (per channel), else null. */
export interface ItemMedia {
  readonly sample_frames: number | null;
}

/** An item as a delivery mapping sees it (ADR-0044 §7): its attributes and what the platform read from its file. */
export interface DeliveryItem {
  readonly bake_output?: Readonly<Record<string, unknown>>;
  readonly item_id: string;
  readonly product: string;
  readonly title: string;
  readonly attributes: AttributeValues;
  readonly grade: string;
  readonly media_type: string;
  readonly media: ItemMedia;
}

/** The slot an item sits in: its name (the delivery key) and the delivery fields, and the spec the manifest gave. */
export interface DeliverySlot {
  /** 仅合同展开器标记。储备键只标识包内文件，没有登记的游戏用途。 */
  readonly reserve?: true;
  readonly slot_id: string;
  readonly name: string;
  readonly target: string;
  readonly part: string | null;
  readonly variant: number;
  readonly spec: Readonly<Record<string, unknown>> | null;
}

/** A named extension of an entry: `{ "<namespace>": { … } }`, the namespace being the game's id or `erp4` (ADR-0044 §2). */
export type DeliveryExtensions = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

type BlocksOf<E> = Omit<E, keyof DeliveryCommon | "kind">;
type DeliveryCommon = Pick<
  AssetPackImageEntry,
  | "key"
  | "slot_id"
  | "target"
  | "part"
  | "variant"
  | "group"
  | "path"
  | "media_type"
  | "size_bytes"
  | "sha256"
  | "item_id"
  | "extensions"
>;

/** What a mapping gives for one item: the standard blocks of the entry kind (the platform adds the identity and file fields). */
export type DeliveryOutput =
  | {
      readonly kind: "json";
      readonly group?: null;
      readonly blocks: Record<string, never>;
      readonly extensions?: DeliveryExtensions;
    }
  | {
      readonly kind: "image";
      /** The assembly id of a set of parts drawn together (ADR-0044 §4); absent: none. */
      readonly group?: string | null;
      readonly blocks: BlocksOf<AssetPackImageEntry>;
      readonly extensions?: DeliveryExtensions;
    }
  | {
      readonly kind: "audio";
      readonly group?: string | null;
      readonly blocks: BlocksOf<AssetPackAudioEntry>;
      readonly extensions?: DeliveryExtensions;
    };

export interface DeliveryProblem {
  readonly code: string;
  readonly message: string;
}

/**
 * A pure mapping from an item to its delivery entry (ADR-0044 §7): the product's internal attribute names stay on this
 * side, the pack carries the standard blocks. A missing attribute or an unusable file is a problem, never a guess.
 */
export type DeliveryMapping = (
  item: DeliveryItem,
  slot: DeliverySlot,
) => DeliveryOutput | { readonly problems: readonly DeliveryProblem[] };

/** The content limit of a product that declares no `media.max_bytes` (ADR-0042 §7; the server may configure it). */
export const DEFAULT_CONTENT_MAX_BYTES = 32 * 1024 * 1024;

export interface ProductDeclaration {
  /** Candidates need a human decision before downstream consumption. */
  readonly review_required?: boolean;
  /** 按人工决定列出的可选原因。保存当时的文字，调整词表不改历史记录。 */
  readonly review_tags?: Readonly<Record<"approved" | "rejected", readonly string[]>>;
  /** snake_case, unique within the game. */
  readonly id: string;
  /**
   * Former ids of this product (ADR-0043 §6): when one of them is registered and no longer declared, the product is a
   * rename and the confirmed plan migrates its items and every reference. All earlier names in a chain; removable once
   * the rename is in effect.
   */
  readonly formerly?: readonly string[];
  readonly title: string;
  readonly description?: string;
  readonly attributes: readonly AttributeDeclaration[];
  /** A required STRING attribute: the item's name in lists and search. */
  readonly title_attribute: string;
  /**
   * A STRING attribute (not the title attribute) holding the item's one-line description: the drawer shows it under the
   * title and cards use it as secondary text (ADR-0023 §1, ADR-0042 §4). Display only.
   */
  readonly description_attribute?: string;
  /**
   * Attributes the workbench lists show by default besides the title, in this order (ADR-0023 §2): declared attributes,
   * not the title attribute, no repeats, may be empty. Absent: every attribute is shown.
   */
  readonly summary_attributes?: readonly string[];
  /**
   * Exact allowed media types; without `report` items carry no report. `max_bytes`: the largest content accepted on
   * import and from production (absent: the server's default, `DEFAULT_CONTENT_MAX_BYTES` unless configured).
   * `fields`: a JSON content (an object) is shown field by field with these titles, in this order, instead of as raw
   * JSON (ADR-0042 §12); only for JSON media types. `frames`: an image content is a strip of frames (only for image
   * media types). `waveform`: the attribute holding the peak waveform of an audio content (a `MEASURED` LIST of
   * DECIMAL; ADR-0042 §12), which the workbench draws as the thumbnail (only for audio media types). `loop`: the
   * BOOLEAN attribute that sets the player's loop switch by default (only for audio media types; display only).
   * `nine_slice`: the four INTEGER attributes holding the margins of a nine-slice image (only for image media types;
   * display only, M12).
   */
  readonly media: {
    readonly content: readonly string[];
    readonly report?: readonly string[];
    readonly max_bytes?: number;
    readonly fields?: readonly ContentField[];
    readonly frames?: ContentFrames;
    readonly waveform?: string;
    readonly loop?: string;
    readonly nine_slice?: ContentNineSlice;
  };
  readonly sources?: readonly SourceDeclaration[];
  readonly validate_content?: ContentValidator;
  /** Server-side reading of the `MEASURED` attributes (ADR-0042 §1); then no one else may supply them. */
  readonly measure_content?: ContentMeasurer;
  /** Import-time derivation of `PRODUCED` attributes from the given ones (ADR-0042 §1); may only name `PRODUCED` attributes. */
  readonly derive_produced?: ProducedDeriver;
  /**
   * A STRING attribute naming the slot the item is for (ADR-0042 §9, M12): allocation prefers, for each target cell, the
   * item whose value equals the slot's name (rotation suffix `.<n>` removed). It is a preference, never a condition.
   */
  readonly slot_attribute?: string;
  /** What this product's slots in a slot manifest ask of an item (ADR-0042 §10); without it the product has no manifest slots. */
  readonly slot_spec?: SlotSpecDeclaration;
  /** 按所选件的属性给出册位审核提示。返回 null 表示无提示，不参与发布准入。 */
  readonly album_review_note?: (attributes: Readonly<Record<string, unknown>>) => string | null;
  /**
   * How an item of this product becomes an entry of an `asset-pack` delivery (ADR-0044 §7). A product without it cannot
   * be asked for by an album that is delivered as an asset pack.
   */
  readonly delivery?: DeliveryMapping;
  /** 固定交付角色，指向同游戏的单个叶子来源；组合本身不交付文件。 */
  readonly delivery_roles?: readonly { readonly role: string; readonly source: string }[];
  /** 由目标槽选出发布和导出都要执行的原件校验。无需原件时不读取对象存储。 */
  readonly delivery_check?: (slot: DeliverySlot) => ContentValidator | undefined;
  /** The workbench offers an import entry for it (ADR-0042 §12); the import endpoint itself takes any product. */
  readonly importable?: boolean;
  readonly default_grades?: readonly GradeDeclaration[];
  readonly appearance?: { readonly icon?: AppearanceIcon; readonly color?: AppearanceColor };
}

export function defineProduct(declaration: ProductDeclaration): ProductDeclaration {
  return declaration;
}

/** 非空代码阶梯显式启用产品分级，运行时配置不能替产品开启。 */
export const hasProductGrades = (product: { readonly default_grades?: readonly unknown[] | null }): boolean =>
  (product.default_grades?.length ?? 0) > 0;
