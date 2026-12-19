import { useRef } from "react";
import { type FocusBox, validFocus } from "./image-focus.ts";

const handles = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
type Handle = (typeof handles)[number] | "move";
export function FocusCanvas({
  src,
  width,
  height,
  box,
  guide,
  onChange,
  onLoaded,
  onError,
  disabled,
}: {
  src: string;
  width: number;
  height: number;
  box: FocusBox;
  guide?: FocusBox;
  onChange: (b: FocusBox) => void;
  onLoaded: (w: number, h: number) => void;
  onError: () => void;
  disabled: boolean;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ kind: Handle; x: number; y: number; box: FocusBox } | null>(null);
  const position = (x: number, y: number) => {
    const node = svg.current;
    if (!node) throw new Error("Focus editor is not mounted");
    const rect = node.getBoundingClientRect();
    return { x: ((x - rect.left) * width) / rect.width, y: ((y - rect.top) * height) / rect.height };
  };
  const start = (e: React.PointerEvent<SVGElement>, kind: Handle) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    drag.current = { kind, ...position(e.clientX, e.clientY), box };
    const node = svg.current;
    if (!node) throw new Error("Focus editor is not mounted");
    node.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    if (disabled || !drag.current) return;
    const current = position(e.clientX, e.clientY),
      old = drag.current;
    const dx = Math.round(current.x - old.x),
      dy = Math.round(current.y - old.y);
    let [l, t, r, b] = old.box;
    if (old.kind === "move") {
      const x = Math.min(width - r, Math.max(-l, dx)),
        y = Math.min(height - b, Math.max(-t, dy));
      l += x;
      r += x;
      t += y;
      b += y;
    } else {
      if (old.kind.includes("w")) l = Math.max(0, Math.min(r - 1, l + dx));
      if (old.kind.includes("e")) r = Math.min(width, Math.max(l + 1, r + dx));
      if (old.kind.includes("n")) t = Math.max(0, Math.min(b - 1, t + dy));
      if (old.kind.includes("s")) b = Math.min(height, Math.max(t + 1, b + dy));
    }
    onChange([l, t, r, b]);
  };
  const [l, t, r, b] = box,
    size = width / 40;
  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        maxWidth: `min(300px, max(160px, calc((100dvh - 500px) * ${width / height})))`,
        aspectRatio: `${width}/${height}`,
        background: "#15252b",
        touchAction: "none",
      }}
    >
      <img
        src={src}
        alt="取景原图"
        onLoad={(e) => onLoaded(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
        onError={onError}
        style={{ width: "100%", height: "100%", display: "block" }}
      />
      {validFocus(box, width, height) && (
        <svg
          ref={svg}
          viewBox={`0 0 ${width} ${height}`}
          aria-label="主体框，可拖动边角或使用下方数字调整"
          role="img"
          onPointerMove={move}
          onPointerUp={() => {
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
        >
          <title>绿色框内的主体会保留在取景区域内</title>
          <path
            d={`M0 0H${width}V${height}H0Z M${l} ${t}V${b}H${r}V${t}Z`}
            fill="#0007"
            fillRule="evenodd"
            pointerEvents="none"
          />
          <rect
            x={l}
            y={t}
            width={r - l}
            height={b - t}
            fill="transparent"
            stroke="#73e6b5"
            strokeWidth={width / 180}
            onPointerDown={(e) => start(e, "move")}
            style={{ cursor: "move" }}
          />
          {handles.map((kind) => {
            const x = kind.includes("w") ? l : kind.includes("e") ? r : (l + r) / 2,
              y = kind.includes("n") ? t : kind.includes("s") ? b : (t + b) / 2;
            return (
              <rect
                key={kind}
                x={x - size / 2}
                y={y - size / 2}
                width={size}
                height={size}
                fill="#fff"
                stroke="#167d62"
                strokeWidth={width / 300}
                onPointerDown={(e) => start(e, kind)}
                style={{ cursor: `${kind}-resize` }}
              />
            );
          })}
          {guide && (
            <g aria-label="推荐构图范围" pointerEvents="none">
              <rect
                x={guide[0] * width}
                y={guide[1] * height}
                width={(guide[2] - guide[0]) * width}
                height={(guide[3] - guide[1]) * height}
                fill="none"
                stroke="#213338"
                strokeWidth={width / 85}
                strokeDasharray={`${width / 48} ${width / 80}`}
              />
              <rect
                x={guide[0] * width}
                y={guide[1] * height}
                width={(guide[2] - guide[0]) * width}
                height={(guide[3] - guide[1]) * height}
                fill="none"
                stroke="#ffd369"
                strokeWidth={width / 145}
                strokeDasharray={`${width / 48} ${width / 80}`}
              />
            </g>
          )}
        </svg>
      )}
    </div>
  );
}
