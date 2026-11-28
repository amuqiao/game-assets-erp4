// The workbench theme (ADR-0035 §1): antd's default algorithm and blue, semantic colours untouched; only the font,
// the radius and white header and sider backgrounds are set. Density comes from `size="small"` where a page needs it.
import type { ThemeConfig } from "antd";

/** The amber cell of the pixel G (ADR-0035 §1). */
export const BRAND_SPARK = "#e0a23a";

export const THEME: ThemeConfig = {
  token: {
    colorPrimary: "#1677ff",
    borderRadius: 6,
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  },
  components: {
    Layout: { headerBg: "#ffffff", siderBg: "#ffffff", headerHeight: 48, headerPadding: "0 16px", bodyBg: "#f5f5f5" },
  },
};
