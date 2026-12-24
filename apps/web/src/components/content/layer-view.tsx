// LayerView（ADR-0032 §2 白名单，ADR-0042 §12）：分层横条（各层按行自上而下叠放）的逐层与叠加查看。叠加按着色约定实时
// 合成（shade × 颜色 → 滤色高光 → detail 盖上），颜色可任选，黑、白、红可一键并排对比；锚点按帧的归一化坐标标在每帧上；
// 单帧时可选一个锚点作转轴、用滑块转动（如车门按铰链开合）。层名与锚点只按产品声明从件的属性读，不认具体产品。
import { Button, ColorPicker, Flex, Segmented, Select, Slider, Switch, Typography, theme } from "antd";
import { useMemo, useState } from "react";
import type { Anchor } from "../../lib/frames.ts";
import { composeInto, hexToRgb, layerOf, type Pixels } from "../../lib/layers.ts";
import { type Backdrop, BackdropSwitch, backdropStyle, fitScale } from "./frame-view.tsx";
import { PixelCanvas, useAtlas } from "./layer-view-pixels.tsx";

/** 一键对比的三种颜色。 */
export const COMPARE_COLORS = [
  { title: "黑", hex: "#000000" },
  { title: "白", hex: "#ffffff" },
  { title: "红", hex: "#e53935" },
] as const;
const COMPOSITE = "叠加";

interface StageProps {
  readonly pixels: Pixels;
  readonly frames: number;
  readonly scale: number;
  readonly label: string;
  readonly anchors: readonly Anchor[];
  readonly pivot: Anchor | null;
  readonly angle: number;
  readonly backdrop: Backdrop;
}

/** 一张画面：背景、按转轴旋转的图、每帧的锚点标记。 */
function Stage({ pixels, frames, scale, label, anchors, pivot, angle, backdrop }: StageProps) {
  const { token } = theme.useToken();
  const origin = pivot === null ? "50% 50%" : `${(pivot.x / frames) * 100}% ${pivot.y * 100}%`;
  const marks = Array.from({ length: frames }, (_, frame) =>
    anchors.map((a) => ({ id: `${a.name}@${frame}`, anchor: a, left: ((frame + a.x) / frames) * 100 })),
  ).flat();
  return (
    <div
      style={{
        ...backdropStyle(backdrop),
        maxWidth: "100%",
        padding: token.paddingSM,
        borderRadius: token.borderRadius,
      }}
    >
      <div style={{ position: "relative", transform: `rotate(${angle}deg)`, transformOrigin: origin }}>
        <PixelCanvas pixels={pixels} scale={scale} label={label} />
        {marks.map(({ id, anchor: a, left }) => (
          <span
            key={id}
            role="img"
            aria-label={`锚点 ${a.name}`}
            title={`${a.name} (${a.x}, ${a.y})`}
            style={{
              position: "absolute",
              left: `${left}%`,
              top: `${a.y * 100}%`,
              width: 8,
              height: 8,
              margin: -4,
              borderRadius: "50%",
              background: token.colorPrimary,
              border: `1px solid ${token.colorWhite}`,
            }}
          />
        ))}
      </div>
    </div>
  );
}

export interface LayerViewProps {
  readonly src: string;
  readonly frames: number;
  readonly layers: readonly string[];
  readonly anchors: readonly Anchor[];
  readonly alt: string;
}

export function LayerView({ src, frames, layers, anchors, alt }: LayerViewProps) {
  const atlas = useAtlas(src);
  const [view, setView] = useState<string>(COMPOSITE);
  const [color, setColor] = useState<string>(COMPARE_COLORS[2].hex);
  const [compare, setCompare] = useState(false);
  const [marks, setMarks] = useState(true);
  const [backdrop, setBackdrop] = useState<Backdrop>("checker");
  const [pivotName, setPivotName] = useState<string | null>(anchors[0]?.name ?? null);
  const [angle, setAngle] = useState(0);
  const rows = useMemo(
    () => (atlas === null ? null : layers.map((_, i) => layerOf(atlas, layers.length, i))),
    [atlas, layers],
  );
  const composite = (hex: string): Pixels | null => {
    if (rows === null) return null;
    const [shade, detail, highlight] = ["shade", "detail", "highlight"].map((n) => rows[layers.indexOf(n)]);
    if (shade === undefined || detail === undefined || highlight === undefined) return null;
    const data = new Uint8ClampedArray(shade.data.length);
    composeInto(data, shade, detail, highlight, hexToRgb(hex));
    return { width: shade.width, height: shade.height, data };
  };
  const composable = ["shade", "detail", "highlight"].every((n) => layers.includes(n));
  const canRotate = frames === 1 && anchors.length > 0;
  const pivot = canRotate ? (anchors.find((a) => a.name === pivotName) ?? null) : null;
  if (atlas === null || rows === null) return <Typography.Text type="secondary">加载中…</Typography.Text>;
  const frameW = atlas.width / frames;
  const current = composable || view !== COMPOSITE ? view : (layers[0] as string);
  const shown =
    current === COMPOSITE
      ? (compare ? COMPARE_COLORS.map((c) => ({ title: c.title, hex: c.hex })) : [{ title: color, hex: color }]).map(
          (c) => ({ title: c.title, pixels: composite(c.hex) }),
        )
      : [{ title: current, pixels: rows[layers.indexOf(current)] ?? null }];
  const scale = fitScale({ width: frameW, height: atlas.height / layers.length }, shown.length > 1 ? 160 : 320);
  return (
    <Flex vertical gap="small">
      <Flex gap="small" align="center" wrap>
        <Segmented
          size="small"
          aria-label="查看"
          options={[...(composable ? [COMPOSITE] : []), ...layers]}
          value={current}
          onChange={(v) => setView(String(v))}
        />
        {current === COMPOSITE ? (
          <>
            <ColorPicker size="small" value={color} disabledAlpha onChange={(c) => setColor(c.toHexString())} />
            {COMPARE_COLORS.map((c) => (
              <Button key={c.hex} size="small" aria-label={`上色 ${c.title}`} onClick={() => setColor(c.hex)}>
                {c.title}
              </Button>
            ))}
            <Switch size="small" checked={compare} onChange={setCompare} aria-label="黑白红对比" />
            <Typography.Text>黑 / 白 / 红对比</Typography.Text>
          </>
        ) : null}
        {anchors.length > 0 ? <Switch size="small" checked={marks} onChange={setMarks} aria-label="锚点" /> : null}
        {anchors.length > 0 ? <Typography.Text>锚点</Typography.Text> : null}
        <BackdropSwitch value={backdrop} onChange={setBackdrop} />
      </Flex>
      {canRotate ? (
        <Flex gap="small" align="center">
          <Typography.Text>转轴</Typography.Text>
          <Select
            size="small"
            aria-label="转轴"
            value={pivotName}
            onChange={setPivotName}
            options={anchors.map((a) => ({ value: a.name, label: a.name }))}
            style={{ width: 140 }}
          />
          <Slider
            min={-90}
            max={90}
            value={angle}
            onChange={setAngle}
            ariaLabelForHandle="角度"
            style={{ width: 200 }}
          />
          <Typography.Text>{angle}°</Typography.Text>
        </Flex>
      ) : null}
      <Flex gap="middle" wrap>
        {shown.map((s) =>
          s.pixels === null ? null : (
            <Flex key={s.title} vertical align="center" gap={4} style={{ maxWidth: "100%" }}>
              <Stage
                pixels={s.pixels}
                frames={frames}
                scale={scale}
                label={`${alt} ${s.title}`}
                anchors={marks ? anchors : []}
                pivot={pivot}
                angle={canRotate ? angle : 0}
                backdrop={backdrop}
              />
              <Typography.Text type="secondary">{s.title}</Typography.Text>
            </Flex>
          ),
        )}
      </Flex>
    </Flex>
  );
}
