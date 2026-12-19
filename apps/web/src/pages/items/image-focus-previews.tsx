import { Grid, Typography } from "antd";
import { type FocusBox, type FocusView, fitFocus, focusCoverage } from "./image-focus.ts";
export function FocusPreviews({
  src,
  width,
  height,
  box,
  views,
  samples,
  reference,
  enabled,
}: {
  src: string;
  width: number;
  height: number;
  box: FocusBox;
  views: FocusView[];
  samples: FocusView[];
  reference: boolean;
  enabled: boolean;
}) {
  const screens = Grid.useBreakpoint();
  const coverage = enabled ? focusCoverage(width, height, box, samples) : null;
  return (
    <section style={{ flex: "1 1 520px", minWidth: 0 }} aria-label="多屏取景预览">
      <div role="status" aria-live="polite" style={{ marginBottom: 12 }}>
        {coverage ? (
          <>
            <Typography.Text strong>
              {reference ? "参考框估算 · " : "当前选框 · "}
              {coverage.total} 种屏幕中 {coverage.covered} 种可直接铺满
            </Typography.Text>
            <br />
            {coverage.gaps.length > 4 ? (
              <details>
                <summary>查看 {coverage.gaps.length} 种需补边的屏幕</summary>
                <Typography.Text type="warning">{coverage.gaps.join("、")}</Typography.Text>
              </details>
            ) : coverage.gaps.length > 0 ? (
              <Typography.Text type="warning">需补边 · {coverage.gaps.join("、")}</Typography.Text>
            ) : (
              <Typography.Text type="secondary">全部可铺满，框内区域可见</Typography.Text>
            )}
            <Typography.Text type="secondary" style={{ display: "block", fontSize: 12 }}>
              暗区需避让，斜纹表示原图未铺满。
            </Typography.Text>
          </>
        ) : (
          <Typography.Text type="secondary">图片加载完成且主体框有效后显示适配统计</Typography.Text>
        )}
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${screens.lg ? 4 : 2}, minmax(0, 1fr))`,
          gap: 12,
          alignItems: "start",
        }}
      >
        {enabled
          ? views.map((view) => {
              const fit = fitFocus(width, height, box, view),
                scale = 1 / view.width;
              return (
                <figure key={view.title} style={{ margin: "0 auto", width: "100%", maxWidth: 160 }}>
                  <div
                    role="img"
                    aria-label={`${view.title}取景`}
                    style={{
                      position: "relative",
                      width: "100%",
                      aspectRatio: `${view.width}/${view.height}`,
                      overflow: "hidden",
                      background: "repeating-linear-gradient(45deg,#38444b 0 8px,#52616b 8px 16px)",
                    }}
                  >
                    <img
                      src={src}
                      alt=""
                      style={{
                        position: "absolute",
                        width: `${fit.width * scale * 100}%`,
                        height: `${(fit.height / view.height) * 100}%`,
                        left: `${fit.x * scale * 100}%`,
                        top: `${(fit.y / view.height) * 100}%`,
                        maxWidth: "none",
                      }}
                    />
                    <div
                      style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: 0,
                        height: `${(view.top / view.height) * 100}%`,
                        background: "#0004",
                        borderBottom: "1px dashed #fff9",
                      }}
                    />
                    <div
                      style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: `${(view.bottom / view.height) * 100}%`,
                        bottom: 0,
                        background: "#0004",
                        borderTop: "1px dashed #fff9",
                      }}
                    />
                  </div>
                  <figcaption style={{ fontSize: 12 }}>
                    <Typography.Text>{view.title}</Typography.Text>
                    <br />
                    <Typography.Text type={fit.gap ? "warning" : "secondary"}>
                      {fit.gap ? "有露边，建议调整构图" : "框内可见 · 铺满"}
                    </Typography.Text>
                  </figcaption>
                </figure>
              );
            })
          : null}
      </div>
    </section>
  );
}
