// 画面（B2-0005 §1.4、§3）：`art_generate` 一张画抽一张卡、写一次故事（写故事配置 `illustration`），写出的名称、小故事与
// 英文描述就是这张画的画面；手写时直接给。抽卡与写故事在 `card/`，这里只是画面的形状。

/** 写画面子 Job 的调用键。 */
export const WRITE_KEY = "write";

/** 一张画作画什么：名称、小故事、主体与其余部分的英文描述、卡与题材（手写的没有小故事、卡与题材）。 */
export interface Picture {
  readonly title: string;
  readonly story_zh: string | null;
  readonly subject_en: string;
  /** 铺满时主体以外画什么；透明留空、或模型/手写认为不需要时为 null。 */
  readonly scene_en: string | null;
  /** 属性 `card`：`签=词;` 串。 */
  readonly card: string | null;
  /** 卡的题材（`names_item` 签的值）。 */
  readonly topic: string | null;
}
