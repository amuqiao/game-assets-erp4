# apps/cli

`erp4` 命令行。全部命令与退出码见 [docs/guides/commands.md](../../docs/guides/commands.md)，边界见 ADR-0038 §3。本文只写 `erp4 png` 的用法示例，以及怎样把件的原件取到本地。

## 取件原件到本地

`png` 只处理本地文件，不认件 id。要取件，先用 `erp4 api` 下载原件（`--out` 只用于 GET，把响应字节原样写进文件）：

```sh
pnpm --silent erp4 api getItemContent --param game_id=bead-bus2 --param item_id=<件 id> --out var/png/car.png
```

## `erp4 png` 示例

都在本地运行，不需要 api 在线。用法错误退出 `2`，读写或工序失败退出 `1`，错误消息是英文的一行。`erp4 png --help` 列出全部子命令。

```sh
# 清 alpha 雾
pnpm --silent erp4 png clean raw.png --out clean.png

# 按 1 行 3 列切组图：逐块写 out/cell-0.png …，并写 out/slice.json
pnpm --silent erp4 png slice sheet.png --grid 1x3 --out out

# 键色拆层（默认 #FF00FF），再上红、黑、白三色并排预览
pnpm --silent erp4 png layers car.png --out car-layered.png
pnpm --silent erp4 png tint car-layered.png --layered --colors "#E03030,#202020,#F0F0F0" --out car-tints.png

# 带标签的对照图（棋盘格底，标签默认取文件名）
pnpm --silent erp4 png sheet out/cell-0.png out/cell-1.png out/cell-2.png --title "beads" --out beads.png

# 2 × 2 网格转 4 帧横条，每帧 192 × 256
pnpm --silent erp4 png strip grid.png --grid 2x2 --frames 4 --frame 192x256 --out strip.png

# 九宫格：先裁到内容框，再规整成 360 × 240，边距 80
pnpm --silent erp4 png nine tray.png --trim --size 360x240 --slice 80,80,80,80 --out tray-360.png --json

# 缩放（等比放进透明画布、底边居中）
pnpm --silent erp4 png resize piece.png --size 192x256 --fit contain --out piece-192.png

# 读数（JSON）：尺寸、内容框、alpha 分布、键色占比、左右对称度、去溢色残留
pnpm --silent erp4 png measure car.png out/cell-0.png
```
