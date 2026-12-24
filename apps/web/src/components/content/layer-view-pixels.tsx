// LayerView 的像素读写（ADR-0042 §12）：把图读成 RGBA 像素（经离屏 canvas），把像素画回 canvas（按像素放大不平滑）。
import { useEffect, useRef, useState } from "react";
import type { Pixels } from "../../lib/layers.ts";

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (ctx === null) throw new Error("canvas 2d context unavailable");
  return ctx;
}

/** 图的像素（加载完成前为 null）。 */
export function useAtlas(src: string): Pixels | null {
  const [atlas, setAtlas] = useState<{ src: string; pixels: Pixels } | null>(null);
  useEffect(() => {
    const image = new window.Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
      const ctx = context(canvas);
      ctx.drawImage(image, 0, 0);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      setAtlas({ src, pixels: { width: canvas.width, height: canvas.height, data } });
    };
    image.src = src;
    return () => {
      image.onload = null;
    };
  }, [src]);
  return atlas?.src === src ? atlas.pixels : null;
}

export function PixelCanvas({ pixels, scale, label }: { pixels: Pixels; scale: number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (canvas === null) return;
    const ctx = context(canvas);
    const image = ctx.createImageData(pixels.width, pixels.height);
    image.data.set(pixels.data);
    ctx.putImageData(image, 0, 0);
  }, [pixels]);
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={label}
      width={pixels.width}
      height={pixels.height}
      style={{
        display: "block",
        width: pixels.width * scale,
        maxWidth: "100%",
        height: "auto",
        imageRendering: "pixelated",
      }}
    />
  );
}
