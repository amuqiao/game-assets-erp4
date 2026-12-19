import { drawBus } from "../../src/shared/motion/bus-v1.ts";
import { type CatPen, type DepartureMotion, drawCat, drawPixel } from "../../src/shared/motion/cat-v1.ts";
import type { MotionConfig } from "../../src/shared/motion/config.ts";
import { drawHeart } from "../../src/shared/motion/heart-v1.ts";
import { drawPuppy } from "../../src/shared/motion/puppy-v1.ts";

import { tunedFrame, tunedPen } from "../../src/shared/motion/tuned-v2.ts";

const buses = { line_bus: drawBus, puppy_bus: drawPuppy, heart_bus: drawHeart };

/** Canvas 只翻译有限画笔；几何、颜色透明度与动作均来自锁定模板。 */
export function canvasPen(context: CanvasRenderingContext2D): CatPen {
  return {
    clear: () => context.beginPath(),
    moveTo: (x, y) => context.moveTo(x, y),
    lineTo: (x, y) => context.lineTo(x, y),
    bezierCurveTo: (ax, ay, bx, by, x, y) => context.bezierCurveTo(ax, ay, bx, by, x, y),
    stroke(ink, width) {
      context.strokeStyle = ink;
      // 2× 实测的 Canvas 与 Cocos 栅格差：只在画笔翻译处补偿，不改变模板轮廓。
      context.lineWidth = width - 0.5;
      context.lineCap = "round";
      context.lineJoin = "round";
      context.stroke();
      context.beginPath();
    },
    disk(x, y, radius, ink) {
      context.fillStyle = ink;
      context.beginPath();
      context.arc(x, y, radius, 0, Math.PI * 2);
      context.fill();
      context.beginPath();
    },
    panel(x, y, width, height, radius, ink) {
      context.fillStyle = ink;
      context.beginPath();
      context.roundRect(x - width / 2, y - height / 2, width, height, radius);
      context.fill();
      context.beginPath();
    },
  };
}

export function createMotionCanvas(canvas: HTMLCanvasElement, config: MotionConfig, pixelRatio: number) {
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("无法创建程序动效画布");
  const basePen = canvasPen(context);
  const {
    template,
    params: { ink },
  } = config;
  return (motion: DepartureMotion, zoom: number) => {
    const { width, height } = canvas.getBoundingClientRect();
    if (width <= 0 || height <= 0) throw new Error("程序动效画布尺寸无效");
    const physicalWidth = Math.round(width * pixelRatio);
    const physicalHeight = Math.round(height * pixelRatio);
    if (canvas.width !== physicalWidth || canvas.height !== physicalHeight) {
      canvas.width = physicalWidth;
      canvas.height = physicalHeight;
    }
    context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    context.clearRect(0, 0, width, height);
    context.save();
    try {
      context.translate(width / 2, height / 2 + 8);
      const scale = Math.min(zoom, width / 154, (height - 16) / 86);
      context.scale(scale, scale);
      const frame = config.version === 1 ? motion.frame : tunedFrame(motion.frame, config.params);
      const pen = config.version === 1 ? basePen : tunedPen(basePen, template, frame.elapsed, config.params);
      if (template !== "cat_pixel") {
        const alpha = Math.round(frame.opacity * 255)
          .toString(16)
          .padStart(2, "0");
        buses[template](pen, frame.elapsed, ink + alpha);
        return;
      }
      drawCat(pen, frame, ink);
      context.translate(frame.dotX, frame.dotY);
      drawPixel(pen, frame, ink);
    } finally {
      context.restore();
    }
  };
}
