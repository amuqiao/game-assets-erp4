// A product's appearance (ADR-0011 §2, ADR-0040 §1.6): the closed enums `AppearanceIcon` and `AppearanceColor` mapped
// to antd icons and category colours. Not words, so not in the dictionary index (`NOT_WORDED`).
import {
  AppstoreOutlined,
  BuildOutlined,
  CarOutlined,
  CrownOutlined,
  ExperimentOutlined,
  FileTextOutlined,
  FireOutlined,
  GiftOutlined,
  PictureOutlined,
  SoundOutlined,
  StarOutlined,
  ThunderboltOutlined,
  TrophyOutlined,
} from "@ant-design/icons";
import type { components } from "@erp4/api-types";
import type { GlobalToken } from "antd";
import type { ComponentType } from "react";

type Appearance = NonNullable<components["schemas"]["Product"]["appearance"]>;
type Icon = NonNullable<Appearance["icon"]>;
type Color = NonNullable<Appearance["color"]>;

export const APPEARANCE_ICONS: Readonly<Record<Icon, ComponentType>> = {
  PICTURE: PictureOutlined,
  FILE_TEXT: FileTextOutlined,
  APPSTORE: AppstoreOutlined,
  BUILD: BuildOutlined,
  TROPHY: TrophyOutlined,
  STAR: StarOutlined,
  CROWN: CrownOutlined,
  FIRE: FireOutlined,
  THUNDERBOLT: ThunderboltOutlined,
  EXPERIMENT: ExperimentOutlined,
  CAR: CarOutlined,
  GIFT: GiftOutlined,
  SOUND: SoundOutlined,
};

/** A product without a declared icon. */
export const DEFAULT_ICON: ComponentType = AppstoreOutlined;

/** The category colour slot as a light background and a strong foreground (antd palette steps 1 and 6). */
export function appearanceColors(
  token: GlobalToken,
  color: Color | null,
): { readonly bg: string; readonly fg: string } {
  switch (color) {
    case "CYAN":
      return { bg: token.cyan1, fg: token.cyan6 };
    case "PURPLE":
      return { bg: token.purple1, fg: token.purple6 };
    case "MAGENTA":
      return { bg: token.magenta1, fg: token.magenta6 };
    case "GEEKBLUE":
      return { bg: token.geekblue1, fg: token.geekblue6 };
    case "LIME":
      return { bg: token.lime1, fg: token.lime6 };
    case "ORANGE":
      return { bg: token.orange1, fg: token.orange6 };
    case null:
      return { bg: token.colorFillTertiary, fg: token.colorTextTertiary };
  }
}
