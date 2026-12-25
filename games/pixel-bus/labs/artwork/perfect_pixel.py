"""仅调用固定版本的 PerfectPixel，来源与文件摘要由 TypeScript 适配器核对。"""
import importlib.util
import sys

import numpy as np
from PIL import Image

source, original, output, width, height = sys.argv[1:]
spec = importlib.util.spec_from_file_location("perfect_pixel_pinned", source)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
image = Image.open(original).convert("RGB")
# 官方 refine_grids 以 W/grid_w、H/grid_h 求单格跨度，因此这里传目标列数和行数。
_, _, result = module.get_perfect_pixel(
    np.asarray(image),
    sample_method="majority",
    grid_size=(int(width), int(height)),
    fix_square=False,
)
Image.fromarray(result.astype(np.uint8)).save(output)
