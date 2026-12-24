# 离线开源词库

具体词汇来自上游快照。游戏负责把来源的现有分类映射到创意用途，不手改快照，不补写自有词条，不推测翻译或同义词。内容准入和抽取权重由创意卡模块维护。

来源在 `sources.json` 登记，包含固定 revision、原始文件地址、许可证、上游 SHA-256、适配方式，以及 Corpora 的数组字段和用途。`snapshots.json` 记录落盘快照的校验和。运行时只读本地文件，损坏或缺失即报错。

| 来源 | 离线内容 | 用途 | 许可 |
| --- | --- | --- | --- |
| Corpora | `animals/common`、`foods/fruits`、`foods/vegetables` 原始 JSON | 动物、食物 | CC0-1.0，声明见 `CORPORA-LICENSE.txt` |
| Unicode CLDR 47.0.0 | 英文和简体中文标注的选用子集 | 英文词及官方中文名 | Unicode-3.0，见 `UNICODE-LICENSE.txt` |
| Unicode Emoji 16.0 | 官方 `emoji-test.txt` 中所用 subgroup 的完整形式条目 | 动物、植物、食物、物品、交通、人物、幻想、场景、活动分类 | Unicode-3.0 |

CLDR 快照保留原始 JSON 结构和选中条目的完整字段。同步时按 `sources.json` 的官方 subgroup 选择条目，跳过肤色和组合中的性别变体。每个英文名必须适合直接用作英文提示词，非 ASCII、超过 60 字符或含分隔符的名称不入抽取集。缺少官方中文时保留 `null`。

同一类别中规范化后相同的英文名只占一个候选，保留全部来源并补充官方中文。跨类别同名保留各自用途。`fox` 和 `red fox` 等不同词不自动合并。

从 ERP4 根目录运行。

```sh
# 离线校验并显示分类数量，不访问网络或模型。
node games/pixel-bus/scripts/vocabulary-sync.ts --check

# 按固定来源重新下载、验证并重建快照，不调用模型。
node games/pixel-bus/scripts/vocabulary-sync.ts --sync
```

更新词库时先核对上游 revision、原始 SHA-256 和许可，修改 `sources.json`，再运行同步和定向验证。调整适配语义时同步递增 `adapter_version` 并更新适配器校验。来源、选取配置或快照改变后，`VOCAB_VERSION` 会变化。不要把上游移动分支当成固定版本。公开数据在下载时可能不可达，失败会清晰报出，所有下载通过校验后才覆盖本地快照。

新增数据源只需补来源和适配器，已有下游继续使用 `VOCABULARY`。词条合同包括稳定的类别与规范英文名组成的 `id`、英文 `name`、可空中文 `zh`、`category` 和带版本的 `sources`。词库版本和抽样种子共同用于追溯创意原料，模型输出另行保存。
