# 词表（卡池的词）

抽卡用的词，一个池一个文件。规则的出处是 [B2-0005 §1](../../../../docs/adr/0005-artwork-data.md)，这里只写维护时要知道的事。

- 每个签引用哪些词表、池权重和「无」的权重，写在 [`../card-pools.json`](../card-pools.json)。
- 美术设计的指令和生图模板，写在 [`../card-prompts.json`](../card-prompts.json)。
- 禁用词写在 [`../content-rules.json`](../content-rules.json)，由用户裁定。

## 格式

```text
# title: 场景 · Places365
# source: Places365
# license: MIT
# note: 取场景类名，去掉 /indoor 一类后缀，下划线换空格
airfield
amusement park
```

- UTF-8，一行一个词，空行忽略。
- 文件头必须有 `# title:`（中文名，工作台选池时显示）、`# source:` 和 `# license:`，`# note:` 可选。自有词表写 `source: GAERP`、`license: 自有`。
- 词用英文：可打印 ASCII，不超过 60 个字符，不含 `;` 和 `=`，同一文件内不重复（不分大小写）。
- 没有单个词的权重，也没有任何语法。
- 词只是素材，不必成句、不管语法，由文本模型按画幅取舍。
- 加载时严格校验，不合格就启动失败，并报出文件名和行号。

## 常见操作

| 要做的事 | 怎么做 |
| --- | --- |
| 加词、删词 | 改对应的 `.txt`。来源词表只按上游重新同步，不手改；不想要的词去 `content-rules.json` 禁 |
| 让某些词多出现 | 把它们拆成一个新词表，在 `card-pools.json` 里给更高的池权重 |
| 新建一个池 | 新建 `<key>.txt`（文件名用小写字母、数字和 `-`），挂到某个签的 `pools` 上，再在下面的索引加一行 |
| 新建一个签 | 在 `card-pools.json` 的 `slots` 里加一项。其他签同种子的抽签结果不变 |
| 从上游重新同步 | 按文件头的 `note` 重新筛一遍，整个文件替换，在交付说明里写明来源版本 |
| 看效果 | 用工具 `art_card` 预览某个种子抽到的卡，不花钱 |

改了任何词表，数据版本 `vocab_version` 都会变，同一个种子可能抽到别的卡。

## 索引

单元测试会核对这张表和目录里的文件一一对应，且「中文名」与文件头的 `# title:` 相同。每一行的「用途」只写这个词表装什么；挂在哪个签上，看 `card-pools.json`。

| 文件 | 中文名 | 用途 |
| --- | --- | --- |
| `animals.txt` | 动物 | 常见动物（Wikidata） |
| `fantasy-creatures.txt` | 幻想生物 | 神话与传说生物（Wikidata） |
| `fairy-tales.txt` | 童话 | 公有领域童话与寓言的故事名，主角由模型选 |
| `people.txt` | 人物 | 天使、女巫、公主一类人物 |
| `dinosaurs.txt` | 恐龙 | 常见恐龙 |
| `foods.txt` | 食物 | 做主体时画成带小脸的食物，做道具时是手里拿的 |
| `objects.txt` | 物件 | 带小脸的可爱物件（南瓜、海盗船…） |
| `framing-full.txt` | 取景 · 全身 | 全身的几种说法 |
| `framing-half.txt` | 取景 · 半身 | 半身的几种说法 |
| `framing-head.txt` | 取景 · 头部特写 | 头部特写 |
| `framing-peek.txt` | 取景 · 局部探出 | 从画边探进来 |
| `poses.txt` | 姿势 | 挥手、跳、睡… |
| `activities.txt` | 做事 | 做饭、弹琴、钓鱼… |
| `interactions.txt` | 互动 | 坐进大碗、骑大鱼、裹进卷饼… |
| `quickdraw-props.txt` | 道具 | 可画物件的类别名（Quick, Draw! / Open Images） |
| `accessories.txt` | 配饰 | 围巾、眼镜、披风… |
| `hats.txt` | 帽子 | 圣诞帽、礼帽、牛仔帽… |
| `outfits.txt` | 服装 | 整套服装（盔甲、西装、蜜蜂装…） |
| `roles.txt` | 职业 | 国王、厨师、海盗… |
| `expressions-happy.txt` | 表情 · 开心 | 开心一类 |
| `expressions-more.txt` | 表情 · 其他 | 平静与反差表情 |
| `nature.txt` | 场景 · 自然 | 草地、森林、山… |
| `water.txt` | 场景 · 水边 | 海、水下、池塘… |
| `abstract.txt` | 场景 · 抽象 | 放射线、彩虹条、纯色… |
| `indoor.txt` | 场景 · 室内 | 卧室、厨房、教室… |
| `food-scenes.txt` | 场景 · 餐桌 | 早餐盘、寿司台… |
| `sky.txt` | 场景 · 天空 | 云、晚霞、星空… |
| `simple-scenes.txt` | 场景 · 简单场景 | 带两三件大物件的场景（糖果店、玩具房…） |
| `places365.txt` | 场景 · Places365 | 场景类名（Places365） |
| `time.txt` | 时间节日 | 夜晚、季节、节日 |
| `schemes-common.txt` | 配色 · 常见 | 竞品常见的主色组合 |
| `schemes-more.txt` | 配色 · 其他 | 其余主色组合 |
