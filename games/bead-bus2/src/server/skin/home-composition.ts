// 首页创作与取景使用同一份构图基准。坐标按画布宽高归一化。
export const HOME_CANVAS = { width: 1024, height: 2048 } as const;
export const HOME_COMPOSITION = {
  guide: [0.15, 0.19, 0.85, 0.65],
  initial: [0.13, 0.17, 0.87, 0.67],
} as const;

// 由 Pixel Bus 当前可见舞台、安全区和出发键位置量出，非真机测量。
// 游戏修改布局后重新核对这些样本，不在运行时读取游戏仓库。
export const HOME_FOCUS_SAMPLES = [
  {
    title: "ios-12-mini",
    width: 390,
    height: 844.48,
    top: 98.48,
    bottom: 617.48,
  },
  {
    title: "ios-12-standard",
    width: 390,
    height: 844,
    top: 95,
    bottom: 617,
  },
  {
    title: "ios-12-max",
    width: 390,
    height: 843.7850467289719,
    top: 87.27570093457945,
    bottom: 616.7850467289718,
  },
  {
    title: "ios-island",
    width: 390,
    height: 845.4961832061069,
    top: 107.23664122137404,
    bottom: 618.4961832061069,
  },
  {
    title: "ios-island-large",
    width: 390,
    height: 845.3023255813953,
    top: 98.69767441860465,
    bottom: 618.3023255813953,
  },
  {
    title: "ios-large",
    width: 390,
    height: 847.3636363636364,
    top: 96.63636363636364,
    bottom: 620.3636363636365,
  },
  {
    title: "android-navigation",
    width: 390,
    height: 780,
    top: 103.33333333333333,
    bottom: 553,
  },
  {
    title: "android-gesture",
    width: 390,
    height: 845,
    top: 92.5,
    bottom: 618,
  },
  {
    title: "android-tall",
    width: 390,
    height: 975,
    top: 92.5,
    bottom: 748,
  },
  {
    title: "android-wide",
    width: 390,
    height: 866.1407766990291,
    top: 81.83495145631068,
    bottom: 639.1407766990292,
  },
  {
    title: "android-navigation-wide",
    width: 390,
    height: 780,
    top: 81.83495145631068,
    bottom: 553,
  },
  {
    title: "web-mini-short",
    width: 390,
    height: 707.1999999999999,
    top: 8,
    bottom: 480.1999999999998,
  },
  {
    title: "web-short",
    width: 390,
    height: 700,
    top: 8,
    bottom: 473,
  },
  {
    title: "web-in-app",
    width: 390,
    height: 753,
    top: 8,
    bottom: 526,
  },
  {
    title: "web-in-app-safe",
    width: 390,
    height: 753,
    top: 8,
    bottom: 526,
  },
  {
    title: "web-full",
    width: 390,
    height: 844,
    top: 8,
    bottom: 617,
  },
  {
    title: "desktop-wide",
    width: 390,
    height: 844,
    top: 8,
    bottom: 617,
  },
  {
    title: "tablet",
    width: 390,
    height: 780.4918032786885,
    top: 8,
    bottom: 553.4918032786886,
  },
  {
    title: "edge-narrow",
    width: 390,
    height: 696.3434426229509,
    top: 8,
    bottom: 469.343442622951,
  },
  {
    title: "edge-asymmetric",
    width: 422.5,
    height: 914.3333333333333,
    top: 8,
    bottom: 687.3333333333333,
  },
  {
    title: "edge-short",
    width: 390,
    height: 732.3301737756715,
    top: 8,
    bottom: 505.3301737756715,
  },
  {
    title: "edge-tall",
    width: 390,
    height: 1000,
    top: 8,
    bottom: 773,
  },
] as const;

const previews = [
  ["web-short", "短屏 390×700"],
  ["ios-12-standard", "标准 390×844"],
  ["android-tall", "长屏 360×900"],
  ["tablet", "平板 768×1024"],
] as const;
export const HOME_FOCUS_VIEWS = previews.map(([id, title]) => {
  const sample = HOME_FOCUS_SAMPLES.find((s) => s.title === id);
  if (!sample) throw new Error(`Missing home focus sample: ${id}`);
  return { ...sample, title };
});
