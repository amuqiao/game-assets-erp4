"""A2/A3 隔离入口。只读已核验的上游文件和本次裁切后的 RGB 图，不加载任何模型。"""
import importlib.util
import math
from pathlib import Path
import sys
import tarfile
from importlib.metadata import version

import numpy as np
from PIL import Image


def convert(name, source, image, width, height):
    if name == "perfect":
        spec = importlib.util.spec_from_file_location("perfect_pixel_pinned", source)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        _, _, cells = module.get_perfect_pixel(
            image, sample_method="majority", grid_size=(width, height), refine_intensity=0.12, fix_square=False
        )
        return cells
    if name != "pixeloe" or version("opencv-python-headless") != "4.11.0.86":
        raise RuntimeError("Invalid PixelOE environment")
    import cv2

    cv2.setNumThreads(1)
    with tarfile.open(source, mode="r:gz") as package:
        package.extractall(filter="data")
    sys.path.insert(0, str(Path("pixeloe-0.0.2").resolve()))
    from pixeloe import pixelize

    # 上游按像素总数的平方根算目标边长。先消除裁切取整带来的宽高比误差。
    patch = 8
    bgr = cv2.resize(image[:, :, ::-1], (width * patch, height * patch), interpolation=cv2.INTER_AREA)
    cells = pixelize(bgr, target_size=math.sqrt(width * height), patch_size=patch, thickness=2, no_upscale=True)
    return cells[:, :, ::-1]


if __name__ == "__main__":
    if sys.version_info[:2] != (3, 12) or np.__version__ != "2.0.2" or version("Pillow") != "11.3.0":
        raise RuntimeError("Invalid artwork-lab environment")
    with Image.open("input.png") as png:
        output = convert(sys.argv[1], "source.py" if sys.argv[1] == "perfect" else "source.tar.gz",
                         np.asarray(png.convert("RGB")), int(sys.argv[2]), int(sys.argv[3]))
    Image.fromarray(output.astype(np.uint8)).save("cells.png")
