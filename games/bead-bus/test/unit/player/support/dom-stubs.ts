// jsdom has no canvas and its Image never loads: Phaser's boot needs both. These are the same minimal stubs Phaser's own
// test setup uses (node_modules/phaser/tests/setup.js), kept to what a Graphics + Text scene touches. Import this file
// before "phaser".
const context = (canvas: HTMLCanvasElement): Record<string, unknown> => {
  const noop = () => undefined;
  const gradient = () => ({ addColorStop: noop });
  return {
    canvas,
    fillRect: noop,
    clearRect: noop,
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: noop,
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    setTransform: noop,
    resetTransform: noop,
    drawImage: noop,
    save: noop,
    restore: noop,
    fillText: noop,
    strokeText: noop,
    measureText: (text: string) => ({
      width: text.length * 6,
      actualBoundingBoxAscent: 8,
      actualBoundingBoxDescent: 2,
    }),
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    closePath: noop,
    stroke: noop,
    fill: noop,
    translate: noop,
    scale: noop,
    rotate: noop,
    arc: noop,
    arcTo: noop,
    rect: noop,
    clip: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    ellipse: noop,
    transform: noop,
    setLineDash: noop,
    getLineDash: () => [],
    createLinearGradient: gradient,
    createRadialGradient: gradient,
    createPattern: () => ({}),
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    font: "10px sans-serif",
    textAlign: "start",
    textBaseline: "alphabetic",
    imageSmoothingEnabled: true,
  };
};

HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string) {
  return type === "2d" ? context(this) : null;
} as typeof HTMLCanvasElement.prototype.getContext;

Object.defineProperty(window, "focus", { value: () => undefined });

// Phaser waits for its built-in textures (data-URI images) to "load" before it starts.
globalThis.Image = function (this: Record<string, unknown>) {
  const image: Record<string, unknown> = {
    width: 32,
    height: 32,
    naturalWidth: 32,
    naturalHeight: 32,
    complete: false,
    onload: null,
    onerror: null,
    addEventListener: (type: string, listener: () => void) => {
      if (type === "load") image.onload = listener;
    },
    removeEventListener: () => undefined,
  };
  Object.defineProperty(image, "src", {
    get: () => (image._src as string | undefined) ?? "",
    set: (value: string) => {
      image._src = value;
      image.complete = true;
      setTimeout(() => (image.onload as (() => void) | null)?.(), 1);
    },
  });
  return image;
} as unknown as typeof Image;
