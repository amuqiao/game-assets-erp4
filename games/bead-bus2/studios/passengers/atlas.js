import { artworkPitchRatio } from "./preview.js";
export const pitch = artworkPitchRatio;

import { passengerAtlasSpec, passengerSize } from "./preview.js";

const cache = new Map();
export function image(url) {
  if (!cache.has(url)) {
    const img = new Image();
    img.src = url;
    cache.set(
      url,
      img.decode().then(() => img),
    );
  }
  return cache.get(url);
}

function pixels(img) {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, c.width, c.height);
}

// 与 coat.effect 一致，先染色，再合成高光。保留源图的透明轮廓。
export async function tintAtlas(asset, color) {
  const base = pixels(await image(asset.drive));
  const mask = asset.shine && pixels(await image(asset.shine));
  const rgb = color
    .slice(1)
    .match(/../g)
    .map((v) => parseInt(v, 16));
  for (let i = 0; i < base.data.length; i += 4) {
    const x = (i / 4) % base.width,
      y = Math.floor(i / 4 / base.width);
    const light = mask ? mask.data[(y * mask.width + (x % mask.width)) * 4 + 3] / 255 : 0;
    for (let j = 0; j < 3; j++) base.data[i + j] = ((base.data[i + j] * rgb[j]) / 255) * (1 - light) + 255 * light;
  }
  const canvas = document.createElement("canvas");
  canvas.width = base.width;
  canvas.height = base.height;
  canvas.getContext("2d").putImageData(base, 0, 0);
  canvas.headWidth = asset.headWidth;
  return canvas;
}

export function drawPassenger(g, atlas, frame, x, y, cell) {
  const size = passengerSize(cell, atlas.headWidth);
  const { width, height } = passengerAtlasSpec;
  g.drawImage(
    atlas,
    frame * width,
    0,
    width,
    height,
    x - size.width / 2,
    y - size.height / 2 + (cell * 1.25) / 9,
    size.width,
    size.height,
  );
}
