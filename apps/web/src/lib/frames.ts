// 横条原件的帧（ADR-0042 §12）：产品声明了 `media.frames` 时，帧数、各帧状态名、层名（按行叠放）与锚点从件的哪几个属性
// 读。前端不认具体产品，只按声明读；帧数不是正整数、状态名个数对不上时不按横条显示，层名与锚点形状不对时当没有。
import type { components } from "@erp4/api-types";

type Product = components["schemas"]["Product"];
type AttributeValue = components["schemas"]["AttributeValue"];

/** 锚点：名字与帧的归一化坐标（0–1，原点左上）。 */
export interface Anchor {
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

export interface StripFrames {
  readonly frames: number;
  /** 各帧的状态名；没有声明或这件没给时为 null（按序号标）。 */
  readonly labels: readonly string[] | null;
  /** 按行自上而下叠放的层名；不分层时为 null。 */
  readonly layers: readonly string[] | null;
  readonly anchors: readonly Anchor[];
}

const ANCHOR = /^([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*)@([01](?:\.\d+)?),([01](?:\.\d+)?)$/;

/** `名字@x,y`；不合格式或越出 0–1 为 null。 */
export function parseAnchor(text: string): Anchor | null {
  const match = ANCHOR.exec(text);
  if (match === null) return null;
  const [x, y] = [Number(match[2]), Number(match[3])];
  return x > 1 || y > 1 ? null : { name: match[1] as string, x, y };
}

const stringList = (value: AttributeValue | undefined): string[] | null =>
  Array.isArray(value) && value.every((v) => typeof v === "string") ? (value as string[]) : null;

export function stripFramesOf(
  product: Product | undefined,
  attributes: Readonly<Record<string, AttributeValue>>,
): StripFrames | null {
  const declared = product?.media.frames ?? null;
  if (declared === null) return null;
  const frames = attributes[declared.count];
  if (typeof frames !== "number" || !Number.isInteger(frames) || frames < 1) return null;
  const labels = declared.labels === null ? null : stringList(attributes[declared.labels]);
  const layers = declared.layers === null ? null : stringList(attributes[declared.layers]);
  const anchors = declared.anchors === null ? null : stringList(attributes[declared.anchors]);
  return {
    frames,
    labels: labels !== null && labels.length === frames ? labels : null,
    layers: layers !== null && layers.length > 0 ? layers : null,
    anchors: (anchors ?? []).flatMap((a) => parseAnchor(a) ?? []),
  };
}
