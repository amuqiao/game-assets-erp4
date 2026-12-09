# bead-bus2 设计稿

页面的线框、流程图、高保真样板与页面规格（[ADR-0002](../../../../docs/adr/0002-docs-and-decision-flow.md) §1「游戏设计稿」）。

- 一个页面一个子目录：`<页面>.md` 规格 + 线框源文件 `*.html`（单文件，不引外部资源）+ 导出的 `*.png`。
- PNG 只由脚本生成：`pnpm --filter @erp4/game-bead-bus2 design:shots`。
- 「为什么这么设计」写在游戏内 ADR，这里只写「长什么样、怎么动」。
- 只放自己画的东西；竞品截图留在本地 `docs/research/`。

| 页面 | 规格 | 状态 | 对应 ADR |
| --- | --- | --- | --- |
| 关卡页 | [level-page/level-page.md](level-page/level-page.md) | 线框已确认（倒车入库、单车道）；高保真样板待做 | [B2-0018](../adr/0018-level-page-presentation.md) §11 |
