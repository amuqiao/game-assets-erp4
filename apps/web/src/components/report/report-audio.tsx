// 报告的 AUDIO 块（ADR-0023 §2，ADR-0042 §7、§12 白名单）：一组音频片段，每段一个标签、说明与原生 `<audio>` 播放条；
// `highlight` 的片段标星加粗。来源只有 AUDIO_EVIDENCE（本游戏的音频证据，V2 取原始返回）；取证据要知道游戏，由报告所在
// 页面经 `ReportGame` 给出。证据已清理（410）时播放条不可用，浏览器自己显示出错状态。
import type { components } from "@erp4/api-types";
import { Flex, Typography, theme } from "antd";
import { useContext } from "react";
import { audioEvidenceContentUrl } from "../../lib/urls.ts";
import { ReportGame } from "./report-images.tsx";

export type AudioBlock = Extract<components["schemas"]["ReportBlock"], { kind: "AUDIO" }>;

export function ReportAudio({ block }: { readonly block: AudioBlock }) {
  const { token } = theme.useToken();
  const gameId = useContext(ReportGame);
  if (gameId === null) throw new Error("ReportGame is not provided: an audio clip needs the report's game");
  return (
    <Flex vertical gap={8}>
      {block.title === undefined ? null : <Typography.Text strong>{block.title}</Typography.Text>}
      {block.clips.map((clip, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: clips have no id and keep their order
        <Flex key={index} vertical gap={2}>
          <Typography.Text strong={clip.highlight === true}>
            {clip.highlight === true ? "★ " : ""}
            {clip.label}
          </Typography.Text>
          {clip.caption === undefined ? null : (
            <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
              {clip.caption}
            </Typography.Text>
          )}
          {/* biome-ignore lint/a11y/useMediaCaption: a bought clip has no transcript */}
          <audio controls preload="none" src={audioEvidenceContentUrl(gameId, clip.source.evidence_id)} />
        </Flex>
      ))}
    </Flex>
  );
}
