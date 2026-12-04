// 策略输入（B2-0005 §3.3）：由主题、预设、P 与调色板算出的纯数据；扩写计划的 schema 与策略合同都依赖它，单独成文件以免互相引用。
import type { Mood, Season, ThemeKind, TimeOfDay } from "../../vocab.ts";
import type { ArtSize, Composition } from "../sizes.ts";

/** 调色板的一色，英文名进提示词（与 `PALETTE` 键一一对应）。 */
export interface PromptColor {
  readonly name: string;
  readonly hex: string;
}

/** 策略输入：由主题、预设、P 与调色板算出的纯数据（编排步骤 `plan_input` 的检查点）。 */
export interface PromptInput {
  readonly theme: { readonly title: string; readonly subject_en: string; readonly kind: ThemeKind };
  /** 画面设定（出图参数）：没选的为 null，由扩写按主题定。 */
  readonly setting: PromptSetting;
  readonly size: ArtSize;
  /** 17×18 单主体留空，其余铺满。 */
  readonly composition: Composition;
  /** P：该预设颜色区间的上限（R43）。 */
  readonly colors: number;
  readonly palette: readonly PromptColor[];
  /** 生效的画面禁令（英文短语，来自 `data/content-rules.json`）；为空时提示词里不写禁令句（B2-0005 §1.2）。 */
  readonly bans: readonly string[];
}

/** 画面设定：时间、季节天气、氛围（B2-0005 §3.3）。 */
export interface PromptSetting {
  readonly time_of_day: TimeOfDay | null;
  readonly season: Season | null;
  readonly mood: Mood | null;
}
