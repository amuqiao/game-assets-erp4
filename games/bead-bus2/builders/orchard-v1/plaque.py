"""绘制珐琅站名牌的印刷层，输入为工作目录和简体字库。"""

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def label(output, font):
    board = Image.new("RGB", (1200, 320), "#07505a")
    d = ImageDraw.Draw(board)
    for h in range(320):
        t = h / 320
        d.line((0, h, 1200, h), fill=(5, round(83 - 24 * t), round(93 - 15 * t)))
    for x, word in zip((470, 732), "橘园"):
        for y, color, b in [(169, "#002839", 7), (160, "#d59847", 5), (155, "#fff1bd", 4)]:
            d.text((x, y), word, anchor="mm", font=font, fill=color, stroke_width=b, stroke_fill=color)
    for side in [1, -1]:
        for y, length in [(146, 131), (176, 88)]:
            x = 600 + side * 317
            d.rounded_rectangle(
                (min(x, x + side * length), y, max(x, x + side * length), y + 8), 4, fill="#eec977"
            )
        x = 600 + side * 484
        d.polygon(((x, 133), (x + 20, 164), (x, 194), (x - 20, 164)), fill="#ffdf92")
    board.save(output)


if __name__ == "__main__":
    label(Path(sys.argv[1]) / "plaque.png", ImageFont.truetype(sys.argv[2], 192, index=11))
