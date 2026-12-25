# 画作实验室

实验室把来源、规整和评估组合起来。先在文件中比较原画与规整结果，再把值得选片的技术合格图交给 ERP4。来源可以是第三方 Skill、远端模型、本地工具给出的 PNG，也可以是标准像素矩阵或现有程序生成器。外部工具先完成绘制，实验室接它的输出文件，不启动任意命令。

## 从哪里运行

在 ERP4 仓库根目录执行免费基线。

```sh
node games/pixel-bus/labs/artwork/cli.ts --help
node games/pixel-bus/labs/artwork/cli.ts --plan games/pixel-bus/labs/artwork/example.json
```

输出到 `var/scratch/games/pixel-bus/artwork-lab/<run_id>/`，打开其中的 `index.html`。该轮目录必须不存在，下一轮修改计划的 `run_id`。计划、逐个原件、规整图、完整评估与 `manifest.json` 保留在同一轮中。输出均不提交 Git。

- `file` 读取本地 PNG。相对路径相对于计划文件，也可以显式指定绝对路径。
- `grid` 读取 JSON，字段为 `width`、`height`、`rows`。每行一个调色板键代表一格，透明键沿用游戏定义。只接受合法行列与颜色键。
- `chibi` 直接调用现有程序 Q 版绘制函数，同参数同种子同图。

每个来源须指定 `source.usage`。自有候选用 `candidate`，竞品对照用 `reference`，即使技术合格也禁止转入生产。来源的 `source` 记录策略名、版本、描述、可选提示词和创意卡 UUID、角色用途、许可说明，以及费用。未知费用必须写 `null`，已知免费写 `0`。`role` 记录来源用于整图、角色或背景的用途，最终评估构图由计划的 `transparent` 决定。未填时沿用该尺寸预设。

```json
{
  "version": 1,
  "run_id": "external-skill-01",
  "size": "s38x52",
  "colors": 16,
  "processors": ["native", "erp4", "perfect_pixel"],
  "samples": [{
    "kind": "file",
    "id": "otter-a",
    "title": "溪边水獭",
    "file": "originals/otter.png",
    "source": {
      "usage": "candidate",
      "strategy": "third-party-skill",
      "version": "fixed-revision",
      "description": "一个主体与一个动作，简化五官和背景",
      "prompt": "the actual submitted prompt",
      "cost_usd": null,
      "role": "whole"
    }
  }]
}
```

## 从已有整图任务取回原图

在仓库根目录用本地 API 读取已结束的 `pixel_bus.art_pixel_openai` 任务。每份清单是形如 `[{"job_id":"整图根任务 UUID"}]` 的数组。可重复传 `--jobs` 合并批次，每次实验用新的名称。同一任务或同一购买证据不得重复计算，画幅必须统一。

```sh
node --env-file=.env games/pixel-bus/labs/artwork/collect.ts \
  --jobs batch-a.json --jobs batch-b.json --run replay-01 --size s38x52 --processors erp4,pixel_art --colors 16
node games/pixel-bus/labs/artwork/cli.ts \
  --plan var/scratch/games/pixel-bus/artwork-sources/replay-01/plan.json
```

第一步只读任务、子任务和原图证据，保存实际提示词、创意卡引用（如有）、冻结指纹与历史根任务费用。任务没有可用原图时保留失败行并返回非零退出码，仍可用生成的计划回放。第二步离线运行，两个步骤都不新建生产、不入库、不产生模型费用。原图、提示词、计划和报告留在本机。

## 怎样读同卡报告

打开轮次目录的 `index.html`。先看同一创意卡下的原图、规整图，再展开来源与结果。按创意卡 UUID 分组，未登记或只有一次尝试时保留逐图记录。不要用同名题材冒充同卡，或将相同创意卡当作相同原图。比较规整方法时看同一行样本的原图摘要。

- 来源按策略和冻结版本汇总，每个整图样本只计一次费用。竞品参考、单独的角色和背景不计入候选整图汇总。
- 规整按来源版本、规整器及其版本拆开统计。尺寸吻合、技术通过的分母都是规整尝试数。画面命中只统计有评估结果的样本，分母为零显示未评估。
- 画面命中是机器读数。查看逐图记录，核对眼睛、动作、轮廓和前后层，再决定是否送审。

## 规整器与可比较的条件

| 规整器 | 输入与行为 | 结果 |
| --- | --- | --- |
| `native` | 直接读取已符合游戏调色板的原格 PNG，不缩放和改色 | 保留精确网格，尺寸与准入另验 |
| `pixel_art` | 原生像素图或整数倍像素稿逐格映射色板，其他放大像素稿按已知格数还原 | 与正式像素画导入共用处理 |
| `illustration` | 插画或照片按画幅居中取景，保轮廓缩小 | 与正式插画导入共用处理，拒绝透明原图 |
| `erp4` | 调用当前整图链路的格距检测、取景、轮廓保护与合色。透明单主体沿用正式去背景规则 | 与现有生产共享实现，版本带配方和算法摘要 |
| `perfect_pixel` | 官方算法在相同目标比例取景中拟合格线、majority 取色。只有得到精确目标尺寸才映射游戏调色板并共用合色 | 尺寸不符保留实际输出与原因，不重新缩放伪装成通过 |

原格图配 `native`，放大或模型原图配后两种。计划允许交叉比较，某种组合不适用时明确记录。现有 `evaluate` 完成技术准入、p3 与结构读数，保真缺测为 `null`。原生格图不需要经过网格识别。

每个结果包含 `processor`、`version` 与状态。`READY` 只表示技术准入通过，软性画面分数未命中仍可进入候选。`REJECTED` 保存技术不合格原因，`FAILED` 保存环境或执行失败。来源失败单列 `sample.error`，不会换用其他来源补齐。CLI 遇到来源或执行失败退出码为 1，已有结果仍保留；仅有技术拒收时退出码为 0。

候选输入合同在 `contracts.ts` 的 `LabManifest`。只有带 PNG、sha256 和合格评估的 `READY` 结果可被 ERP4 候选导入器消费。转入前核对原件与结果文件摘要、完整画作用途及唯一身份。导入任务按标准网格重新验收，颜色不合格直接拒绝，保留创意卡引用和实验来源记录。实验原画和对照报告只保存在本机轮次目录，请保留需要复盘的轮次。ERP4 保存最终网格、两份摘要、来源说明和重新计算的报告。人工审核与采用在 ERP4 完成，本地报告无自动入库与采用能力。

## PerfectPixel 的固定来源

官方项目为 <https://github.com/theamusing/perfectPixel>，按仓库 MIT 许可使用。适配器实际调用其 NumPy 后端，不复制算法到生产代码。读过官方 `get_perfect_pixel`、`refine_grids` 与三种采样方法的实现，采用其公开 API 和 majority 采样。

| 项目 | 固定值 |
| --- | --- |
| Git revision | `72096de5cf1bff9102687c4f89af6f62c4273a86` |
| 文件 | `src/perfect_pixel/perfect_pixel_noCV2.py` |
| SHA-256 | `99cbd4e0a9febae704a9637aeba79c68d3e0731e494db17424533c4ef1642522` |
| 本轮验证环境 | Python 3.9、NumPy 2.0.2、Pillow 11.3.0 |

在本机忽略目录准备官方源码和独立 Python 环境，显式传入目录及解释器。实验 CLI 不下载依赖或权重。适配器在执行前校验实际源码摘要。官方网格拟合可能改变行列数，不能假设传入目标尺寸就一定输出相同行列。

```sh
node games/pixel-bus/labs/artwork/cli.ts \
  --plan var/scratch/games/pixel-bus/artwork-lab-tools/plan.json \
  --perfect-pixel-root var/scratch/games/pixel-bus/artwork-lab-tools/perfect-pixel \
  --python var/scratch/games/pixel-bus/artwork-lab-tools/venv/bin/python
```

当前适配使用 RGB 后端，透明输入明确报错。第三方输出只有在游戏标准尺寸与调色板约束下重新评估后才有准入结论。调用是固定程序与参数数组，执行超时 90 秒，不接受计划中的命令和脚本。

### 转入选中的整图

先从报告选择样本和规整器。下列命令默认只预检文件，末尾加 `--submit` 才向本机 ERP4 提交 `pixel_bus.art_import`。同一内容重跑使用相同的防重键。导入失败查 Job，成功后按返回的件 ID 在素材库审核。不要把未经授权的参考图转成生产用料。

```sh
node --env-file=.env games/pixel-bus/labs/artwork/submit.ts \
  --manifest var/scratch/games/pixel-bus/artwork-lab/chibi-baseline-01/manifest.json \
  --sample chibi-1739 --processor native
```

## 如何增加来源或规整方法

`strategies.ts` 的 `SOURCE_STRATEGIES` 与 `PROCESSOR_STRATEGIES` 分别登记普通异步函数，严格输入见 `contracts.ts`。新增方式同时补名称、参数和确定的版本依据。网络模型仍经现有 ERP4 Job 购买，实验室读取其原图回执，保持计费和重试归属。实验代码、提示词与固定来源入 Git，模型、下载项目、输出和环境放 `var/scratch/`。

这里复用现有 PNG、来源元数据、画作规整和评估函数。未建立新的调度器、Agent 执行器或编排引擎。参考 Kiln 的用例边界，文件实验不碰数据库，正式审核使用 ERP4 合同。

## 验证

```sh
pnpm exec tsc -p games/pixel-bus/labs/artwork/tsconfig.json
pnpm exec vitest run --project unit games/pixel-bus/test/unit/artwork-{lab,collect,comparison}.test.ts
```

测试覆盖重复样本、非法目录、未知策略、原件保留、尺寸拒收、来源失败、环境缺失、报告转义与消费者合同。真实第三方算法应另做本机配对回放，记录全部通过和拒收，不能用公开项目的宣传指标替代本游戏数据。
