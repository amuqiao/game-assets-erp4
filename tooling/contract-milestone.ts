// The last delivered milestone (ADR-0006 §3, ADR-0041 §5): endpoints of ADR-0040 up to it must be in the OpenAPI
// document, later ones must not. Moved forward when a milestone's contract is written (M3: on the `m3` branch, before
// its handlers are implemented; M4: on the `m4` branch, step 1; M5: on the `m5` branch, step 1; M9: game tools; M10: product lifecycle, with
// their handlers; M11: audio, V1–V4, with their handlers. M12: albums as delivery packs; M13: asset-pack delivery, ADR-0044).
// M14 模型渲染记录与共享预设，见 ADR-0040 I12–I17。M16 游戏下线（G16–G17，ADR-0043 §8；没有 M15 的端点）。
// M17 产品声明人工选片与审核操作 I18。
export const CONTRACT_MILESTONE = "M17" as const;
