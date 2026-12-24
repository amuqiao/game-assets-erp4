# ADR-0033：表单与参数表单

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-12-02

## 背景

ERP3 自写 `SchemaForm`（641 行）、`condition-builder`（467 行）、`item-picker`（572 行）、`time-rule`（329 行），且参数表单有两套逻辑。需求：新建生产按参数 schema 生成表单（件引用用缩略图选件器、枚举用中文、高级区折叠）、填写时自动提交前检查、记住上次参数与草稿；档位用条件构建器「不露 DSL」；定时用日期 / 频率组件，cron 只在高级。

## 决定

| 表单 | 用什么 | 自写部分 |
| --- | --- | --- |
| 普通表单（册名、设置册位、分享时长、设置项） | antd `Form` | 无 |
| Job 参数（游戏声明，运行时才知道） | `@rjsf/antd` + `@rjsf/validator-ajv8`，输入 `params_schema` | 一个自定义控件：选件器（`x-ref.kind = ITEM`）；档位引用（`GRADE`）、证据引用（`EVIDENCE`）用 antd `Select` 配档位阶梯 / `image-evidence` 数据 |
| 条件（档位阶梯、素材库属性筛选、候选筛选） | `react-querybuilder` + `@react-querybuilder/antd`（M1 已验证） | 字段列表由产品属性声明生成（含来源角色路径）；运算符按属性类型限定；与 `Condition` 结构互转的纯函数（组内且、组间或） |
| 执行方式（一次性 / 重复 / 条件） | antd `Segmented`、`DatePicker`、`TimePicker`、`Select` | 「每 N 分钟 / 每天 / 每周几 / 每月几号」↔ cron 的纯函数；效果文字与未来 5 次时间由前端用 croner 计算（与服务端同一精确版本，契约测试比对，ADR-0017 §4）；规则合法性以 `POST /schedules?validate_only=true` 为准 |

### 参数表单规则

- 枚举中文来自 schema 的 `oneOf[].title`；字段说明来自 `description`；`x-ref` 由自定义控件处理。
- 后端不下发 `ui_schema`；前端按 `x-ref` 遍历 schema 生成 uiSchema，只允许在 `components/params-form` 一处（防止长成引擎）；后端 `errors[]` 的 JSON Pointer 转 rjsf `extraErrors` 是一个纯函数。
- 即时提示用 ajv；停止输入 400 ms 后调 `POST /jobs?validate_only=true`（ADR-0008 §4），以后端 `errors[]`（JSON Pointer）为准标在字段上。
- 记住每类型上次参数、草稿暂存（`localStorage`，键带游戏与类型）；「以此参数再生产」「用它生产」通过网址参数预填。
- 幂等键与优先级在「高级」折叠区。

### Job 参数合同与生成规则

- 注册的 Job 参数 schema 是生产校验和表单的共同来源。工作台按 Job 类型从 `params_schema` 读取参数。主题、画作、单关、批量与组合 Job 使用同一入口，组合 Job 只展示自身声明的参数，子 Job 的参数由编排映射。
- 需要在图片上选区的任务，可在 `params_schema.properties.left` 声明 `x-image-focus`，由游戏提供来源字段、适用属性、成对锚点、初始保护框、构图参考线、预览舞台、统计样本和生成任务类型。素材详情按产品和属性匹配，拖动与预览只改变本地值，保存走原有提交任务接口。重新生成沿取景来源回到生成任务，复用新建生产的预填流程，用户提交才创建任务。
- 参数用 `title`、`description`、`default`、取值范围和带标题的选项说明如何填写。只有提交时可用的值进入公开选项。按上下文计算的默认值写明取值规则，由服务端解析。
- 普通文本参数可用 JSON Schema 的 `examples` 提供可独立使用的示例。工作台将首个非空文本示例用作占位提示，字段说明通过帮助图标展示，支持悬停、键盘聚焦和点按。CLI 与 Agent 从同一份 `params_schema` 读取。查看示例不算编辑，只有主动输入或选择才会成为参数。示例不参与默认值计算，也不覆盖预填值。无示例字段沿用原说明布局。
- 保留 `@rjsf/antd` 渲染类型控件、数组和分支，AJV 提供即时反馈。带公共常量标记的对象分支用分支标题选择，标记随分支值提交，只展示该策略的可调字段。预设与内联对象共用一个选择入口，已填的数据用于识别活动分支。
- **生产前实时预览（2026-12-20，用户确认）**。参数属性的 `x-draft-preview` 声明已注册的 `player` 及允许用于草稿的字段 `fields`，投影限于 ParamsForm。预览按[试玩协议](0029-players-and-play-gateway.md)隔离，无需新的 API。受限百分比整数可用 `x-parameter-role: PERCENT` 表达，范围和步长取自参数 schema。工作台不解释游戏画法。游戏可用同一声明的 `delivery` 给出交付条件（JSON Schema），工作台复用表单校验器对有效草稿提示匹配结果。条件不传入播放器，不写入素材，不代替服务端交付校验。
- 新建生产以 G3 的 `production_method` 组织公开任务。单次（画作为单张）和批量共享入口，切换后采用各自的任务类型、参数、草稿与账单，编辑定时任务时固定类型。通过能力矩阵选定或在表单里改过的规格，在单次与批量都支持时随切换带入，其余字段保留目标草稿。多产物入口归属主产品，在其他产物下显示关联。推荐和实验用途由游戏声明。CLI 与历史记录仍可定位每个具体任务。产品声明了 `importable` 时复用素材库的文件导入流程，导入不创建生产任务。
- 参数角色 `MODEL_RENDER` 通过 `x-model-field` 关联模型字段。切换模型清空原选择，正式渲染图的归属由服务端核验。`CONTRACT_ACTIVATION` 以参数声明中的默认值展示当前合同，已有草稿的旧摘要只在用户确认后更新，提交时仍由服务端严格校验。
- 若 `x-preflight.rows` 指向条目数组，逐行预检，错误定位到对应条目。修改或重排后按当前参数与行号核对结果。预检未完成或失败时不能从该表单提交，正式受理仍由服务端校验。
- 出画表单由 `x-parameter-role` 标记驱动。指定内容（`ART_SUBJECTS`）允许随机、手动或省略，主体（`REQUIRED_SUBJECT`）不可省略。已有描述（`ART_STORY`）和原图（`REPLAY_EVIDENCE`）用于复用。程序主题（`SCENE_THEME`）与背景原图（`SCENE_EVIDENCE`）互斥。只有主动选择生成背景才可从复用模式回到 AI 模式，清空原图应阻止提交。表单展示计划用量，实际调用和账单由服务端决定。
- Job 可用 `x-parameter-role: TUNING` 声明调参字段。它属于运行时 Job 参数合同，说明参数用途。工作台用现有参数表单把这类根字段放进可展开的调参区。新建时默认折叠，恢复或预填的覆盖值及字段错误自动展开。固定默认值不会触发展开。把扩展从参数合同投影到界面只在 `components/params-form` 发生。
- 分支切换、草稿、按 Job 预填与提交前校验使用同一份参数值。切换分支清理已退出分支的专属值。旧草稿若含已退役的选项，应可更改并重新校验。
- HTTP 层继续用统一的 Job 提交结构，Job 类型各自的参数形状由运行时合同提供。若以后把每种 Job 的参数投影到可导出的 OpenAPI 文档，从同一份注册合同生成。

### 条件构建器

M1 验证通过（ADR-0004 §M1 验证结论）：react-querybuilder + `@react-querybuilder/antd` 能压成两层结构（组间固定「或」、组内固定「且」、内层不再加组），值编辑器覆盖 `RANGE` / `LENGTH` / `EXISTS`，字段支持来源角色路径。用户裁定采用该成熟库，不手写 `Form.List`。适配（字段与运算符映射、值编辑器、与 `Condition` 互转）是白名单部件 `ConditionBuilder`，往返转换有单元测试。两种形态：档位阶梯用两层（组间或、组内且，ADR-0023 §4）；素材库的属性条件用一组「且」，对应 `ItemQuery.conditions`（平铺数组）——档位筛选已承担「按规则分类」的或关系，M2 不为查询加组（agent 裁决，2026-11-29；需要在素材库按「或」筛选时，给 `ItemQuery` 加与阶梯同构的 `condition_groups`，先改 ADR-0040）。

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
- 自写代码只剩选件器、参数表单外壳与几处转换纯函数（条件构建器用 react-querybuilder 适配）。

## 依据

- 需求基线 §2.3、§2.9、§6.5；npm 核实（2026-11-28）。
- [RJSF 分支与 UI schema](https://rjsf-team.github.io/react-jsonschema-form/docs/api-reference/uiSchema/)；工作流参考 Kiln 的 `docs/runbooks/api-docs.md`，接口文档和其他入口共享注册合同。
