// 图片参考的授予（ADR-0042 §6）：生产或批量受理时把它们绑定的参考写进根 Job 的依据，生图与音频这两个消费方都按它核对，
// 所以键与类型放在平台包（`audio` 不依赖 `images`）。
/**
 * 依据里授予参考的键：`[{ item_id, sha256 }]`，由绑定了它们的生产或批量写入，子 Job 继承；`images.generate` 与
 * `audio.generate` 受理时都只放行其中的摘要，否则 `IMAGE_REFERENCE_NOT_GRANTED`。
 */
export const IMAGE_REFERENCES_BASIS_KEY = "image_references";

/** 参考通道只发这一种媒体类型（OpenAI 适配器把参考当 PNG 文件上传，Lyria 的图片输入同口径）。 */
export const IMAGE_REFERENCE_MEDIA_TYPE = "image/png";

/** 一条可发送的参考：某个输入件的内容，按摘要。 */
export interface ImageReferenceGrant {
  readonly item_id: string;
  readonly sha256: string;
}

/** 按摘要核对 `references` 都在授予里，返回不在的下标（调用方据此报 `IMAGE_REFERENCE_NOT_GRANTED`）。 */
export function ungrantedReferences(
  references: readonly { readonly sha256: string }[],
  granted: readonly ImageReferenceGrant[],
): number[] {
  return references.flatMap((r, index) => (granted.some((g) => g.sha256 === r.sha256) ? [] : [index]));
}
