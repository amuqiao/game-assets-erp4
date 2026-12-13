// 音频件的原件区（ADR-0042 §12）：页签「波形 | 声谱」，与图片的「帧 / 播放 / 原图」同一模式。波形页签是播放部件；声谱页签
// 取报告里标为 `SPECTROGRAM` 视图的 HEATMAP 块（产件 Job 写入，浏览器不解码）；没有这一块的件（导入的参考音频、旧件）
// 声谱页签置灰并说明原因。前端只认块的 `view`，不认游戏的块名。
import { Alert, Skeleton, Tabs, Tooltip, Typography } from "antd";
import { useState } from "react";
import { errorTitle } from "../../api/client.ts";
import { type Item, useItemReport } from "../../api/queries/items.ts";
import { LazyChart } from "../../components/report/chart-lazy.tsx";
import { type HeatmapBlock, spectrogramOf } from "../../lib/audio.ts";

type Spectrum =
  | { readonly state: "ready"; readonly block: HeatmapBlock }
  | { readonly state: "loading" }
  | { readonly state: "none"; readonly reason: string };

/** 这件有没有声谱：没有报告、报告读不出、报告里没有这一块，各有各的原因。 */
function useSpectrum(gameId: string, item: Item): Spectrum {
  const report = useItemReport(gameId, item.id, item.report?.media_type ?? null);
  if (item.report === null) return { state: "none", reason: "这件没有报告：声谱由产件 Job 写进报告，导入的音频没有" };
  if (report.isPending) return { state: "loading" };
  if (report.isError) return { state: "none", reason: `报告读取失败：${errorTitle(report.error)}` };
  const block = report.data.kind === "document" ? spectrogramOf(report.data.document) : null;
  return block === null
    ? { state: "none", reason: "报告里没有声谱：这件产出时还不画声谱（旧件）" }
    : { state: "ready", block };
}

export function AudioOriginal({
  gameId,
  item,
  waveform,
}: {
  readonly gameId: string;
  readonly item: Item;
  /** 波形页签的内容（播放部件）。 */
  readonly waveform: React.ReactNode;
}) {
  const spectrum = useSpectrum(gameId, item);
  const [active, setActive] = useState("wave");
  const unavailable = spectrum.state === "none";
  return (
    <Tabs
      size="small"
      activeKey={unavailable ? "wave" : active}
      onChange={setActive}
      tabBarExtraContent={
        unavailable ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {spectrum.reason}
          </Typography.Text>
        ) : null
      }
      items={[
        { key: "wave", label: "波形", children: waveform },
        {
          key: "spectrogram",
          label: unavailable ? <Tooltip title={spectrum.reason}>声谱</Tooltip> : "声谱",
          disabled: unavailable,
          children:
            spectrum.state === "ready" ? (
              <LazyChart block={spectrum.block} />
            ) : spectrum.state === "loading" ? (
              <Skeleton active paragraph={{ rows: 4 }} />
            ) : (
              <Alert type="info" showIcon title={spectrum.reason} />
            ),
        },
      ]}
    />
  );
}
