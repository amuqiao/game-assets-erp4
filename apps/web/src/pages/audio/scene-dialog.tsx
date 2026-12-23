import { Alert, Button, Flex, Input, Modal, Table, Typography } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { api, errorTitle, unwrap } from "../../api/client.ts";
import type { Combination } from "../../api/queries/audio-workspace.ts";
import { itemContentUrl } from "../../lib/urls.ts";

const captureSchema = z.object({
  snapshot: z.string(),
  activation: z.string(),
  combination: z.object({ id: z.string(), name: z.string() }),
  selections: z.array(
    z.object({ key: z.string(), item_id: z.string(), source_sha256: z.string(), output_sha256: z.string() }),
  ),
  events: z
    .array(
      z.object({
        key: z.string(),
        action: z.enum(["play", "pause", "stop", "gain"]),
        gain: z.number().min(0).max(1),
        at_ms: z.number().min(0),
      }),
    )
    .min(1)
    .max(20000),
});
type Capture = z.output<typeof captureSchema>;

export function SceneDialog({
  gameId,
  combination,
  activation,
  onClose,
}: {
  readonly gameId: string;
  readonly combination: Combination;
  readonly activation: string;
  readonly onClose: () => void;
}) {
  const [capture, setCapture] = useState<Capture>();
  const [error, setError] = useState<unknown>();
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const voices = useRef<HTMLAudioElement[]>([]);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const epoch = useRef(0);
  const stop = useCallback(() => {
    epoch.current += 1;
    timers.current.forEach(clearTimeout);
    timers.current = [];
    voices.current.forEach((v) => {
      v.pause();
      v.removeAttribute("src");
    });
    voices.current = [];
    setPlaying(false);
    setLoading(false);
  }, []);
  useEffect(() => {
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("blur", stop);
      stop();
    };
  }, [stop]);
  const start = async () => {
    stop();
    if (!capture) return;
    setError(undefined);
    setLoading(true);
    const run = epoch.current;
    try {
      if (capture.activation !== activation) throw new Error("场景合同已过期，请在当前游戏版本重新导出声音事件");
      const mapping = new Map(capture.selections.map((s) => [s.key, s]));
      for (const choice of combination.choices) {
        const item = unwrap(
          await api.GET("/api/games/{game_id}/items/{item_id}", {
            params: { path: { game_id: gameId, item_id: choice.item_id } },
          }),
        );
        mapping.set(choice.key, {
          key: choice.key,
          item_id: item.id,
          source_sha256: item.content.sha256,
          output_sha256: "",
        });
      }
      const events = [...capture.events].sort((a, b) => a.at_ms - b.at_ms);
      const sources = new Map<string, string>();
      for (const key of new Set(events.map((e) => e.key))) {
        const selection = mapping.get(key);
        if (!selection) throw new Error(`场景缺少 ${key} 的完整选件，无法重放`);
        const src = itemContentUrl(gameId, selection.item_id);
        const response = await fetch(src);
        if (!response.ok) throw new Error(`无法读取 ${key}（HTTP ${response.status}）`);
        const bytes = await response.arrayBuffer();
        const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
          .map((v) => v.toString(16).padStart(2, "0"))
          .join("");
        if (digest !== selection.source_sha256) throw new Error(`${key} 的母带已变化，请重新取得试听依据`);
        sources.set(key, src);
      }
      if (epoch.current !== run) return;
      setLoading(false);
      setPlaying(true);
      const music = new Map<string, HTMLAudioElement>();
      const base = events[0]?.at_ms ?? 0;
      for (const event of events)
        timers.current.push(
          setTimeout(() => {
            if (epoch.current !== run) return;
            if (event.action !== "play") {
              const voice = music.get(event.key);
              if (event.action === "gain") {
                if (voice) voice.volume = event.gain;
                return;
              }
              voice?.pause();
              if (voice && event.action === "stop") voice.currentTime = 0;
              return;
            }
            const voice = event.key.startsWith("music.")
              ? (music.get(event.key) ?? new Audio(sources.get(event.key)))
              : new Audio(sources.get(event.key));
            if (!voices.current.includes(voice)) voices.current.push(voice);
            if (event.key.startsWith("music.")) {
              music.set(event.key, voice);
              voice.loop = true;
            }
            voice.volume = event.gain;
            void voice.play().catch((cause: unknown) => {
              setError(cause);
              stop();
            });
          }, event.at_ms - base),
        );
    } catch (cause) {
      setError(cause);
      stop();
    }
  };
  return (
    <Modal
      open
      title="重放游戏声音场景"
      width={780}
      footer={null}
      onCancel={() => {
        stop();
        onClose();
      }}
    >
      <Flex vertical gap="middle">
        <Alert
          type="info"
          showIcon
          title="按游戏捕获的事件时刻和实际增益重放"
          description="导入 Pixel Bus 试玩中导出的 audio-listening.json。用当前组合替换对应用途，其余采用捕获的基线声音。此处播放规范 WAV，游戏实际播放 AAC，最终仍需在游戏中确认。"
        />
        <Input
          aria-label="导入游戏声音事件"
          type="file"
          accept="application/json,.json"
          onChange={(e) => {
            stop();
            setCapture(undefined);
            setError(undefined);
            const file = e.target.files?.[0];
            if (file)
              void file
                .text()
                .then((text) => captureSchema.parse(JSON.parse(text)))
                .then(setCapture)
                .catch(setError);
          }}
        />
        {error !== undefined && <Alert type="error" showIcon title={errorTitle(error)} />}
        {capture && (
          <>
            <Typography.Text>
              捕获自「{capture.combination.name}」，共 {capture.events.length} 个事件。重放当前组合「{combination.name}
              」。
            </Typography.Text>
            <Flex gap="small">
              <Button type="primary" loading={loading} disabled={playing} onClick={() => void start()}>
                播放真实事件序列
              </Button>
              <Button onClick={stop} disabled={!playing && !loading}>
                停止场景
              </Button>
            </Flex>
            <Table
              size="small"
              rowKey={(e) => `${e.at_ms}:${e.key}:${e.action}`}
              dataSource={capture.events}
              pagination={{ pageSize: 8 }}
              columns={[
                { title: "相对时刻", render: (_, e) => `${e.at_ms} ms` },
                { title: "用途", dataIndex: "key" },
                { title: "动作", dataIndex: "action" },
                { title: "实际增益", dataIndex: "gain" },
              ]}
            />
          </>
        )}
      </Flex>
    </Modal>
  );
}
