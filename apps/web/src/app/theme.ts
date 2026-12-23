// 工作台统一导航、内容与数据表的层次，保留 antd 语义色与紧凑表格。
import type { ThemeConfig } from "antd";

/** The amber cell of the pixel G (ADR-0035 §1). */
export const BRAND_SPARK = "#e0a23a";

export const THEME: ThemeConfig = {
  token: {
    colorPrimary: "#1677ff",
    borderRadius: 6,
    colorText: "#192337",
    colorTextSecondary: "#526278",
    colorBorderSecondary: "#e5eaf1",
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  },
  components: {
    Layout: { headerBg: "#ffffff", siderBg: "#ffffff", headerHeight: 52, headerPadding: "0 16px", bodyBg: "#f3f6fa" },
    Menu: {
      subMenuItemBg: "#ffffff",
      itemHeight: 32,
      itemMarginBlock: 1,
      itemMarginInline: 8,
      itemSelectedColor: "#0958d9",
      itemSelectedBg: "#eaf3ff",
    },
    Table: {
      headerBg: "#f7f9fc",
      headerColor: "#41516a",
      rowHoverBg: "#f1f7ff",
      cellPaddingBlockSM: 9,
      cellPaddingInlineSM: 12,
    },
    Tabs: { horizontalItemGutter: 20 },
    Card: { headerBg: "#ffffff" },
  },
};
