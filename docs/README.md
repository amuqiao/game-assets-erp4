# ERP4 文档入口

先判断这条知识由谁维护。换一款游戏仍必须遵守的约定写在平台。只对一个游戏成立的配方、参数、证据和验收场景放回该游戏。玩家操作和渠道适配跟随各自的客户端工程。

## 按任务找入口

| 任务 | 从哪里开始 | 要改的地方 |
| --- | --- | --- |
| 了解当前进度、判断要不要做 | [平台路线图](roadmap.md) | 只留当前计划、结果摘要、未解决的问题与重评条件 |
| 判断边界、找决策理由 | [架构](../ARCHITECTURE.md) · [平台需求](requirements.md) · [平台 ADR](adr/README.md) | 用户裁定回到对应需求，修订同主题 ADR，改动门槛见 [ADR-0002](adr/0002-docs-and-decision-flow.md) |
| 修改平台能力 | [新增模块](guides/new-module.md) · [编码约定](guides/conventions.md) · [接口清单](adr/0040-api-inventory.md) | 细节写在所属模块或包的 README，HTTP 字段从 OpenAPI 生成 |
| 接入或维护游戏 | [新增游戏](guides/new-game.md) · [模板](../games/example/README.md) · [卡牌实验](../games/card-lab/README.md) · [Pixel Bus](../games/pixel-bus/docs/README.md) | 在游戏包内写使用说明、裁定与算法取舍，平台只记跨游戏约束 |
| 操作、排查与交接 | [命令](guides/commands.md) · [测试](guides/testing.md) · [资料维护与清理](guides/maintenance.md) | 变更时一并更新命令、测试、恢复步骤及资料去向 |

## 平台研究

- [交付时只换一张图，怎样避免影响其他册](research/notes/delivery-boundaries.md)
- [计算线程池对响应和总耗时的不同影响](research/notes/worker-responsiveness.md)

游戏的画面、玩法与制作实验从[游戏研究](../games/pixel-bus/docs/README.md#游戏研究)进入。研究保存证据与反例，生效规则看主管 ADR。

## 日常更新

1. 开工先读对应入口和当前裁定。新游戏可以先只有 README，有独立决策再设游戏文档目录。
2. 同一个事实只维护一次。平台接口、游戏声明、配置和测试能说明的细节直接指向来源。不要复制枚举全集、当前素材数量或机器路径。
3. 一次性计划、样本和实验脚本放本地。把可复用的证据与失败经验整理成精选研究。采纳结论时写清适用条件、依据、代价及复查方法，能复现的缺陷再补回归。
4. 收尾更新对应入口，移除已关闭的待议与临时步骤。提交属于项目的代码、合同、测试和文档。清理本地资料要另行判断，先确认是否留有原件或唯一证据。
