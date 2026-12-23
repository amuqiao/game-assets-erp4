"""隔离版 Cycles 无 OIDN。双边滤波只消除同色区域的采样噪声，不扩张透明轮廓。"""

import sys

import numpy as np
from PIL import Image

image = Image.open(sys.argv[1])
if image.mode != "RGBA":
    raise ValueError("Expected transparent render")
pixels = np.array(image)
height, width = pixels.shape[:2]
source = np.pad(pixels.astype(np.float32), ((2, 2), (2, 2), (0, 0)), mode="edge")
# 分行处理，避免大画布同时分配多份全尺寸浮点缓冲。
for y in range(0, height, 128):
    h = min(128, height - y)
    center = source[y + 2:y + h + 2, 2:width + 2]
    total = np.zeros_like(center[:, :, :3])
    weights = np.zeros_like(center[:, :, 3:])
    for dy in range(5):
        for dx in range(5):
            sample = source[y + dy:y + dy + h, dx:dx + width]
            distance = np.sum((sample - center) ** 2, axis=2, keepdims=True)
            weight = np.exp(-distance / (2 * 28**2) - ((dy - 2)**2 + (dx - 2)**2) / 4)
            total += weight * sample[:, :, :3]
            weights += weight
    pixels[y:y + h, :, :3] = np.rint(total / weights)
Image.fromarray(pixels).save(sys.argv[1], compress_level=9)
