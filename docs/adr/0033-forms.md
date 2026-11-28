# ADR-0033：表单与参数表单

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

ERP3 自写 `SchemaForm`（641 行）、`condition-builder`（467 行）、`item-picker`（572 行）、`time-rule`（329 行），且参数表单有两套逻辑。需求：新建生产按参数 schema 生成表单（件引用用缩略图选件器、枚举用中文、高级区折叠）、填写时自动提交前检查、记住上次参数与草稿；档位用条件构建器「不露 DSL」；定时用日期 / 频率组件，cron 只在高级。

## 决定

| 表单 | 用什么 | 自写部分 |
| --- | --- | --- |
| 普通表单（册名、设置册位、分享时长、设置项） | antd `Form` | 无 |
| Job 参数（游戏声明，运行时才知道） | `@rjsf/antd` + `@rjsf/validator-ajv8`，输入 `params_schema` | 一个自定义控件：选件器（`x-ref.kind = ITEM`）；档位引用（`GRADE`）、证据引用（`EVIDENCE`）用 antd `Select` 配档位阶梯 / `image-evidence` 数据 |
| 条件（档位阶梯、素材库属性筛选、候选筛选） | `react-querybuilder` + `@react-querybuilder/antd`（须先过下文 spike） | 字段列表由产品属性声明生成（含来源角色路径）；运算符按属性类型限定；与 `Condition` 结构互转的纯函数（组内且、组间或） |
| 执行方式（一次性 / 重复 / 条件） | antd `Segmented`、`DatePicker`、`TimePicker`、`Select` | 「每 N 分钟 / 每天 / 每周几 / 每月几号」↔ cron 的纯函数；效果文字与未来 5 次时间由前端用 croner 计算（与服务端同一精确版本，契约测试比对，ADR-0017 §4）；规则合法性以 `POST /schedules?validate_only=true` 为准 |

### 参数表单规则

- 枚举中文来自 schema 的 `oneOf[].title`；字段说明来自 `description`；`x-ref` 由自定义控件处理。
- 后端不下发 `ui_schema`；前端按 `x-ref` 遍历 schema 生成 uiSchema，只允许在 `components/params-form` 一处（防止长成引擎）；后端 `errors[]` 的 JSON Pointer 转 rjsf `extraErrors` 是一个纯函数。
- 即时提示用 ajv；停止输入 400 ms 后调 `POST /jobs?validate_only=true`（ADR-0008 §4），以后端 `errors[]`（JSON Pointer）为准标在字段上。
- 记住每类型上次参数、草稿暂存（`localStorage`，键带游戏与类型）；「以此参数再生产」「用它生产」通过网址参数预填。
- 幂等键与优先级在「高级」折叠区。

### 条件构建器的 spike 与备选

开工先做 1 天 spike，判据：react-querybuilder + antd 6 能压成两层结构（禁止内层再加组、组间固定「或」、组内固定「且」），值编辑器覆盖 `RANGE` / `LENGTH { min?, max? }` 与无值的 `EXISTS`，字段支持来源角色路径（≤4 层、不经多件角色），与 `Condition` 互转往返测试通过，控制台无 antd 弃用告警。不过关则改用 antd `Form.List` 自写（预计 200 行内），并从 ADR-0004 删去该库。

### 选件器

缩略图网格 + 搜索 + 档位筛选，只列 `x-ref.product` 对应产品的在库件，记住最近选过；数据来自 `items:search`。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 自写 schema 表单渲染器 | rjsf 已支持 antd 6 |
| Formily | 体系大，学习成本高 |
| 自写条件构建器 | react-querybuilder 是成熟方案，有 antd 适配 |
| 直接让用户写 cron | 用户：「cron 语法是 cli 用的」 |

## 后果

- 新增依赖：`@rjsf/core`、`@rjsf/utils`、`@rjsf/antd`、`@rjsf/validator-ajv8`、`react-querybuilder`、`@react-querybuilder/antd`（ADR-0004 登记）。
- 自写代码只剩选件器、参数表单外壳与几处转换纯函数（条件构建器视 spike 结果而定）。

## 依据

- 需求基线 §2.3、§2.9、§6.5；npm 核实（2026-11-28）。
