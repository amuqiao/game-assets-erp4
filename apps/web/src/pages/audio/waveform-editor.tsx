import { Alert, Button, Checkbox, Flex, InputNumber, Slider, Typography } from "antd";
import { useEffect, useRef, useState } from "react";
import WaveSurfer from "wavesurfer.js";
import Minimap from "wavesurfer.js/dist/plugins/minimap.js";
import Regions, { type Region } from "wavesurfer.js/dist/plugins/regions.js";
import Timeline from "wavesurfer.js/dist/plugins/timeline.js";
import Zoom from "wavesurfer.js/dist/plugins/zoom.js";
import { type Audition, type Bounds, createTransport } from "./editor-audio.ts";

type Props = {
  src: string;
  range: Bounds;
  setRange: (value: Bounds) => void;
  locked: boolean;
  attack: number;
  release: number;
  invalid: boolean;
  exact: boolean;
  onDuration: (ms: number) => void;
  stopOther: () => void;
  stopRef: { current: (() => void) | null };
};

const color = "rgba(22,119,255,.18)";
const maxZoom = 32000;
export function WaveformEditor(props: Props) {
  const latest = useRef(props);
  const main = useRef<HTMLDivElement>(null);
  const overview = useRef<HTMLDivElement>(null);
  const instance = useRef<WaveSurfer | null>(null);
  const transport = useRef<ReturnType<typeof createTransport> | null>(null);
  const selected = useRef<Region | null>(null);
  const [status, setStatus] = useState<"playing" | "paused" | "idle">("idle");

  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(1);
  const [repeat, setRepeat] = useState(false);
  const [gap, setGap] = useState(props.locked ? 0 : props.range.end - props.range.start > 2000 ? 0 : 300);
  const [volume, setVolume] = useState(60);
  const cursor = useRef(0);
  const position = useRef<HTMLSpanElement>(null);
  const { src, range, locked, stopRef } = props;
  useEffect(() => {
    latest.current = props;
  });
  useEffect(() => {
    if (!main.current || !overview.current) return;
    const container = main.current;
    const mini = overview.current;
    const ctrl = new AbortController();
    let context: AudioContext | undefined;
    let detach: (() => void) | undefined;
    async function init() {
      context = new AudioContext({ sampleRate: 48000 });
      const response = await fetch(src, { signal: ctrl.signal });
      if (!response.ok) throw Error("未能读取原声");
      const buffer = await context.decodeAudioData(await response.arrayBuffer());
      if (ctrl.signal.aborted) return;
      const duration = Math.floor((buffer.length * 1000) / buffer.sampleRate);
      latest.current.onDuration(duration);
      const regions = Regions.create();
      const map = Minimap.create({
        container: mini,
        height: 44,
        interact: false,
        overlayColor: "rgba(22,119,255,.22)",
        waveColor: "#8197b6",
        progressColor: "#527cc0",
      });
      const ws = WaveSurfer.create({
        container,
        height: 136,
        waveColor: "#647fa7",
        progressColor: "#2563be",
        cursorColor: "#e66128",
        cursorWidth: 2,
        autoScroll: false,
        autoCenter: false,
        interact: true,
        dragToSeek: false,
        normalize: true,
        plugins: [map, regions, Zoom.create({ maxZoom, scale: 0.35 })],
      });
      instance.current = ws;
      const audio = createTransport(context, buffer, ws, setStatus);
      window.addEventListener("blur", audio.stop, { signal: ctrl.signal });
      let ruler: Timeline | undefined;
      let spacing = 0;
      function ticks(px: number) {
        const step =
          [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30, 60, 120].find(
            (v) => v * px >= 75 && buffer.duration / v <= 3200,
          ) ?? 120;
        if (step === spacing) return;
        if (ruler) ws.unregisterPlugin(ruler);
        spacing = step;
        ruler = ws.registerPlugin(
          Timeline.create({
            height: 23,
            timeInterval: step,
            primaryLabelSpacing: 1,
            formatTimeCallback: (t) => t.toFixed(3),
          }),
        );
      }
      transport.current = audio;
      stopRef.current = audio.stop;
      audio.volume(0.6);
      ws.on("zoom", (px) => {
        ticks(px);
        setZoom(Math.max(1, (px * buffer.duration) / ws.getWidth()));
      });
      ws.on("click", (fraction) => {
        audio.stop();
        cursor.current = Math.round(duration * fraction);
        ws.setTime(cursor.current / 1000);
      });
      ws.on("timeupdate", (s) => {
        cursor.current = Math.round(s * 1000);
        if (position.current) position.current.textContent = `${s.toFixed(3)} s`;
      });
      const center = (ratio: number) =>
        ws.setScroll(Math.max(0, ws.getWrapper().scrollWidth * ratio - ws.getWidth() / 2));
      // 总览只平移细节视窗，保持播放指针和 A-B 边界不动。
      function pan(e: PointerEvent) {
        if (!mini.hasPointerCapture(e.pointerId)) return;
        const rect = mini.getBoundingClientRect();
        center(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
      }
      mini.addEventListener(
        "pointerdown",
        (e) => {
          mini.setPointerCapture(e.pointerId);
          pan(e);
        },
        { signal: ctrl.signal },
      );
      mini.addEventListener("pointermove", pan, { signal: ctrl.signal });
      const peaks = buffer.getChannelData(0).slice();
      for (let channel = 1; channel < buffer.numberOfChannels; channel++) {
        const values = buffer.getChannelData(channel);
        for (let i = 0; i < values.length; i++)
          if (Math.abs(values[i] as number) > Math.abs(peaks[i] as number)) peaks[i] = values[i] as number;
      }
      await ws.load("", [peaks], buffer.duration);
      if (ctrl.signal.aborted) return;
      ticks(ws.getWidth() / buffer.duration);
      function update(region: Region) {
        if (latest.current.locked) return;
        audio.stop();
        const start = Math.min(duration - 1, Math.round(region.start * 1000));
        const end = Math.min(duration, Math.max(start + 1, Math.round(region.end * 1000)));
        latest.current.setRange({ start, end });
      }
      const options = { color, minLength: 0.001 };
      const { start, end } = latest.current.range;
      selected.current = regions.addRegion({ ...options, start: start / 1000, end: Math.min(end, duration) / 1000 });
      regions.on("region-created", (r) => {
        if (r === selected.current) return;
        if (latest.current.locked) {
          r.remove();
          return;
        }
        selected.current?.remove();
        selected.current = r;
        update(r);
      });
      regions.on("region-updated", update);
      regions.on("region-update", () => audio.stop());
      detach = regions.enableDragSelection(options);
      setReady(true);
    }
    void init().catch((e) => {
      if (!ctrl.signal.aborted) setError(`无法载入波形 · ${e instanceof Error ? e.message : String(e)}`);
    });
    return () => {
      ctrl.abort();
      detach?.();
      stopRef.current = null;
      transport.current?.stop();
      transport.current = null;
      selected.current = null;
      instance.current?.destroy();
      instance.current = null;
      if (context) void context.close();
    };
  }, [src, stopRef]);
  useEffect(() => {
    if (!ready) return;
    transport.current?.stop();
    if (range.end > range.start)
      selected.current?.setOptions({
        start: range.start / 1000,
        end: range.end / 1000,
        drag: !locked,
        resize: !locked,
      });
  }, [range.start, range.end, locked, ready]);
  function scale(factor: number | "fit" | "all") {
    const w = instance.current;
    if (!w) return;
    const width = w.getWidth(),
      duration = w.getDuration();
    const focus =
      factor === "fit"
        ? (range.start + range.end) / 2000
        : ((w.getScroll() + width / 2) * duration) / w.getWrapper().scrollWidth;
    const px =
      factor === "all"
        ? width / duration
        : factor === "fit"
          ? (width * 800) / (range.end - range.start)
          : (zoom * factor * width) / duration;
    const rate = Math.max(width / duration, Math.min(maxZoom, px));
    w.zoom(rate);
    w.setScroll(Math.max(0, focus * rate - width / 2));
  }
  const play = (mode: "original" | "range" | "fades" | "cursor") => {
    const w = instance.current;
    if (!w || !transport.current) return;
    const full = mode === "original" || mode === "cursor";
    const end = Math.floor(w.getDuration() * 1000);
    const spec: Audition = {
      ...(full ? { start: mode === "cursor" && cursor.current < end ? cursor.current : 0, end } : range),
      attack: mode === "fades" ? props.attack : 0,
      release: mode === "fades" ? props.release : 0,
      repeat: !full && repeat,
      gap,
    };
    props.stopOther();
    void transport.current.play(spec).catch(() => setError("播放失败，请检查音源与选区"));
  };
  const toggle = () => {
    if (status === "idle") {
      if (!props.invalid) play("range");
      return;
    }
    void transport.current?.pauseOrResume().catch(() => setError("无法切换播放状态"));
  };
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.code !== "Space" ||
        e.repeat ||
        (e.target as HTMLElement)?.closest("input,textarea,select,button,[contenteditable=true]")
      )
        return;
      e.preventDefault();
      toggle();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return (
    <Flex vertical gap="small">
      <Flex justify="space-between" align="center" wrap>
        <Flex gap="middle">
          <Typography.Text strong>{ready ? "原声总览" : "载入原声"}</Typography.Text>
          <span ref={position} style={{ fontVariantNumeric: "tabular-nums" }}>
            0.000 s
          </span>
        </Flex>
        <Flex gap="small" align="center">
          <Button size="small" disabled={!ready} onClick={() => scale("all")}>
            显示全部
          </Button>
          <Button size="small" disabled={!ready || range.start >= range.end} onClick={() => scale("fit")}>
            放大选区
          </Button>
          <Button size="small" aria-label="缩小波形" disabled={!ready} onClick={() => scale(0.5)}>
            −
          </Button>
          <span style={{ minWidth: 56, textAlign: "center" }}>{zoom.toFixed(1)}×</span>
          <Button size="small" aria-label="放大波形" disabled={!ready} onClick={() => scale(2)}>
            ＋
          </Button>
        </Flex>
      </Flex>
      <div ref={overview} className="audioOverview" />
      <div ref={main} className="audioPrecision" />
      {error && <Alert type="error" title={error} />}
      <Flex gap="small" align="center" wrap>
        <Button disabled={!ready} onClick={() => play("original")}>
          试听原声
        </Button>
        <Button disabled={!ready} onClick={() => play("cursor")}>
          从指针播放
        </Button>
        <Button type="primary" disabled={!ready || props.invalid} onClick={() => play("range")}>
          播放选区
        </Button>
        {props.exact && (
          <Button disabled={!ready || props.invalid} onClick={() => play("fades")}>
            试听淡入淡出
          </Button>
        )}
        <Button disabled={status === "idle"} onClick={toggle}>
          {status === "paused" ? "继续" : "暂停"}
        </Button>
        <Button disabled={status === "idle"} onClick={() => transport.current?.stop()}>
          停止
        </Button>
        <Checkbox
          checked={repeat}
          onChange={(e) => {
            transport.current?.stop();
            setRepeat(e.target.checked);
          }}
        >
          区间循环
        </Checkbox>
        {repeat && (
          <InputNumber
            aria-label="循环间隔毫秒"
            min={0}
            max={5000}
            step={50}
            value={gap}
            suffix="ms 间隔"
            onChange={(v) => {
              transport.current?.stop();
              if (v !== null) setGap(v);
            }}
          />
        )}
        音量
        <Slider
          style={{ width: 84 }}
          value={volume}
          onChange={(v) => {
            setVolume(v);
            transport.current?.volume(v / 100);
          }}
        />
      </Flex>
    </Flex>
  );
}
