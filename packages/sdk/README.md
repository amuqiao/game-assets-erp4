# @erp4/sdk

游戏 SDK（细节层，ADR-0027）：游戏唯一依赖的平台包，只有声明函数与类型，不依赖平台实现。

**素材合同**　将 `defineAssetContract` 的结果登记到游戏的 `asset_contracts`。合同列出必需的交付键与规格。产品声明 `delivery` 将件映射到图片、音频或 JSON。跨槽规则放在合同的 `check` 回调。示例见 [Pixel Bus 合同](../../games/pixel-bus/src/server/export/contract.ts)。

| 子路径 | 内容 | 谁用 |
| --- | --- | --- |
| `@erp4/sdk` | `defineGame`、`defineProduct`、`defineJob`、`definePreset` / `definePreference` / `defineAllocator` / `defineExporter` / `definePlayer` / `defineSchedule`、`defineErrors`、`GameFailure`；工具（ADR-0027 §8，`src/tools.ts`）：`defineTool`（同步纯函数，字段对齐 MCP 工具规范，带 `examples`）、`invokeTool`（入参解析 → `run` → 出参解析，G11 与测试共用的唯一调用实现）、`toolExternalName`（对外名 `<游戏 id>_<工具名>`）与其长度上限 `TOOL_EXTERNAL_NAME_MAX`；`itemRef` / `gradeRef` / `evidenceRef`（生成 `x-ref`）、`choice`（带中文标题的枚举）、`jsonSchemaOf`（zod → JSON Schema 2020-12）；`GameContext` 等类型；封闭枚举（属性类型、外观、`RefKind`……）；重导出 `z` | 游戏 `module.ts`、`src/server` |
| `@erp4/sdk/play` | 试玩协议 `erp4.play/1`：消息类型、`playMessage`、`isPlayMessage`（浏览器可用，无依赖） | 游戏 `player/`、工作台 |
| `@erp4/sdk/png` | `decodePng(bytes) → { width, height, data }`（统一 RGBA8）、`encodePng({ width, height, data, channels? })`（RGBA8 / RGB8，固定 zlib 级别 6，同像素同字节）、`PngError`（`code` 指出哪项检查不过）、`PNG_LIMITS`（宽高 1–2048、文件 ≤ 32 MiB）。解码前自写逐块预检：签名、IHDR 必须第一块且 13 字节、位深与颜色类型组合、每块 CRC、块顺序（PLTE / tRNS 在 IDAT 前、IDAT 连续、IEND 收尾且其后无字节）、未知关键块拒绝；只把 IHDR / PLTE（仅调色板图）/ IDAT / IEND 交给 fast-png（iCCP、zTXt 等辅助块从不解压）；IDAT 用 fflate `Unzlib` 按 16 KB 切片累计解压，超过 IHDR 算出的精确字节数即中止，解完必须恰好等于它（防 PNG 炸弹）；位深 < 8 的隔行图拒绝（fast-png 解不对）；调色板、tRNS、16 位由本模块并入 RGBA8（绕开 fast-png 的 RGB tRNS 缺陷）。ADR-0027 §5、ADR-0004「M4 依赖」 | 游戏 `src/server`；`erp4 png`（ADR-0038 §3） |
| `@erp4/sdk/png` 批量输入 | `readPngArchive(bytes, { maxFiles, maxBytes })` 用 fflate 在内存读取平铺的 PNG 压缩包，校验目录、条目名、大小和 CRC，按顺序返回名称与字节。包错误抛出 `PngArchiveError`。图片内容由调用方继续走单图校验。 | 游戏 `src/server` |
| `@erp4/sdk/png` 帧素材工序 | ERP4 ADR-0042 §6：`resizeRgba`（面积平均、预乘 alpha）、`contentBox`、`gridLayout` / `pickGrid`（在给定画布里挑网格，最多 4 × 4）、`readGrid`、`gridToStrip`（网格图 → 等宽帧横条，读出空格、多画的格、触边）、`nineSliceFit`（按交付尺寸与边距规整四角与边带）、`joinStrip`；身份常量 `RESIZE_PROCESS`、`GRID_STRIP_PROCESS`、`NINE_SLICE_PROCESS` 写进报告 | 游戏 `src/server` |
| `@erp4/sdk/png` 着色分层 | ERP4 ADR-0042 §6、§12：`splitKeyLayers(image, key?)`（按键色拆成 shade / detail / highlight 与读数）、`composeLayers`（着色约定的合成）、`keyWeight`、`stackRows` / `rowOf`（层按行叠放）、`KEY_COLORS`、`SHADE_LAYERS`、`KEY_SPLIT_PROCESS`、`tintBase` / `TINT`（上色底色：深色亮度偏移、浅色压低）、`DESPILL_RING`；组图切分 `cleanAlpha`、`labelComponents`、`sliceSheet`、`fitContain`、`SHEET_DEFAULTS`、`SHEET_SLICE_PROCESS`；查看与量测 `measureImage`（尺寸、内容框、alpha 分布、键色占比、左右对称度、去溢色残留）、`contactSheet`（带标签的对照图）、`drawText` / `textWidth`（3 × 5 点阵字）；锚点 `parseAnchor` / `formatAnchor` 在 `@erp4/sdk` | 游戏 `src/server` |
| `@erp4/sdk/audio` | ERP4 ADR-0042 §7、§8：`decodeAudio`（按文件头认 WAV、MP3、OGG Vorbis，解码器出错或解出 0 个样本即失败）、`sniffAudio`、`resample`（多相窗函数 sinc）、`conformAudio` / `normalizeAudio`（48 kHz、定声道、截断、修首尾静音、目标响度与前视限幅补增益）、`trimPhrase`（按乐句截取）、`loopCrossfade`（循环交叉淡化）、`synthesize`（分层本地合成）、`integratedLoudness`（BS.1770，不足 400 ms 补静音）、`truePeak`（4 倍过采样）、`measureAudio` / `readPcm`（时长、声道、响度、真峰值、首尾静音、循环接缝、96 段波形）、`encodeWav` / `decodeWav`（规范格式 48 kHz 16 位）；身份常量 `AUDIO_NORMALIZE_PROCESS`、`AUDIO_TRIM_PROCESS`、`AUDIO_LOOP_PROCESS`、`AUDIO_SYNTH_PROCESS` 写进报告 | 游戏 `src/server` |
| `@erp4/sdk/seed` | 游戏种子（`games/<游戏>/seed.ts`，ADR-0027 §2、ADR-0038 §4）用的 HTTP 客户端类型 `SeedClient`（`run` 提交免费 Job 并等完成、`outputs`、`request`、`wait`、`log`）、`GameSeed`（`seed` 加它需要的 FAKE 图像模型与是否设文本模型）与通用步骤：`seedKey`（固定防重键 `seed-v1:<游戏>:<步骤>`）、`outputAt`、`seedAlbum`（册：找回或新建、手填、分配、应用、发布，逐步幂等）、`seedFakeImageProvider` / `seedFakeTextProvider`。客户端的 fetch 实现与清单在 `apps/cli/src/seed.ts`；SDK 不依赖 `@erp4/api-types`，所以响应只声明种子读到的字段 | 游戏 `seed.ts`；`erp4 dev seed` |
| `@erp4/sdk/testing` | `createFakeContext` / `createFakeOrchestrationContext`：固定输入、时间与种子，记录进度、日志与步骤，`fail` 抛 `GameFailure`，`readEvidence` / `readAudioEvidence` 按 id 返回给定证据（`evidence` / `audio_evidence`）的字节副本（未给的 id 抛 `GameFailure("EVIDENCE_EXPIRED")`，同引擎），编排的 `awaitChildren` 必需子未成功时抛 `JOB_CHILD_FAILED`（同引擎）；**`runJob(game, type, params, options)` / `runProduction`**：与引擎同形的 Job 夹具（ADR-0027 §7，逐条语义见 `src/testing/run-job.ts` 头注释与 `test/unit/run-job.test.ts`），`options` 有 `inputs`、`evidence`、`audio_evidence`、`seed`、`stubs`（平台类型与 PRODUCTION 子 Job 的替身，缺替身即失败）、`overrides`（按调用键改写子 Job 结果或让它失败，不能改子 Job 参数）、`observe`（只观察：已提交的子 Job、`compute` 原始输出、子 Job 起止，用于计时）；**`describeJobContract(game, cases)`**：生成 Job 接入测试（跑通、产出件属性合声明、同输入同种子同产出、批量计划合法、每个类型被执行到）；`attributeIssuesOf(product, values)`：按产品声明检查属性值（与 items 入库用同一个 `checkAttributes`）；**`describeToolContract(game)`**：按各工具声明里的 `examples` 生成工具接入测试（经 `invokeTool` 跑通、结果合出参、同入参同结果）。依赖 `vitest`（devDependency，只被游戏测试使用） | 游戏单元测试 |

- `ComputeTask.transfer?(input)`：列出要转移（不复制）给线程的输入 `ArrayBuffer`，调用方那边随即分离；每个缓冲只列一次、整块列（大缓冲的切片先复制成长度精确的独立缓冲）；任务文件用 piscina 的 `move` 把结果（类型化数组或 `ArrayBuffer`）转回（ADR-0014 §4、ADR-0026 §5）。
- 本机工作台：`defineGame` 的可选 `studios: [{ id, title, description, pages: [{ id, title, group? }] }]`；装配校验 id 格式（小写字母、数字、短横线、下划线，首字符为字母或数字）与唯一性（工作台内页 id 也唯一）。构建与清单见根目录 `pnpm studios:build`（`tooling/studios-build.ts`）。
- 声明的校验（重名、引用、属性类型与约束、保留参数键、错误码前缀、Job 参数与结果的对象都是 `z.strictObject`……）在 host 装配时一次报全，见 `apps/server/host/assembly/`。
- Job 参数显示游戏的词（ADR-0011、ADR-0033）：每个顶层参数写 `.meta({ title: "中文" })`；枚举用 `choice`，键是值、值是中文标题，推出的类型是键的联合：

  ```ts
  const Mood = choice({ CALM: "平静", BRIGHT: "明快" }); // z.infer<typeof Mood> = "CALM" | "BRIGHT"
  params: z.strictObject({
    mood: Mood.default("CALM").meta({ title: "心情" }),
    moods: z.array(Mood).max(2).meta({ title: "心情组合" }),
  });
  ```

  JSON Schema 为 `{ type: "string", oneOf: [{ const: "CALM", title: "平静" }, …] }`，工作台渲染成显示中文的选择框；空对象抛错。普通 `z.enum`、缺标题的参数与缺标题的字面量联合在装配时报错。
- 游戏的 Job 类型名是 `<命名空间>.<名称>`，命名空间固定为游戏 id 的 snake 写法（`jobNamespace`，如 `card_lab.card_draw`），不能是平台模块名。错误码前缀同样由 id 推出（`gameErrorPrefix`），声明里没有这个字段；装配拒绝与平台或模块错误码首段相同的前缀（如 id `game` 的 `GAME_` 与 `GAME_NOT_FOUND`）。
- 队列：不写 `queue` 时叶子进 `jobs.default`、编排进 `jobs.orchestration`、批量进 `production.batch`；调用 `ctx.compute` 的 CPU 叶子写 `queue: "jobs.compute"`；编排大量计算子 Job 的编排写 `queue: "jobs.compute_orchestration"`（`GAME_QUEUES` 是游戏能写的全部队列，装配校验；该队列并发等于线程池线程数，只收叶子，ADR-0015 §3）。
- 编排类型（`execution: "ORCHESTRATED"`）声明 `child_types`：`run` 可能提交的子类型（本游戏或平台模块的），引擎拒绝其他子类型并据此做队列死锁检查；批量类型的子类型就是 `entry_type`，不另写。
- 平台保留参数的构造函数 `productionParams(job)`、`batchParams(batch, entry)` 与属性检查 `checkAttributes(product, values)` 是引擎、装配校验、items 与 Job 夹具共用的纯函数。
- 产件类型提交时的参数 = 游戏参数 + 平台保留参数 `preference`（声明了偏好时，取值为 `allowed`，默认 `default`）与可选的 `target_grade`（该产品的档位引用）；预设按这份参数校验。
- `awaitChildren` 返回 `{ kind: "DONE", children }`：只有可选子会以非成功结束出现在这里（失败带失败码，取消带 `JOB_CANCELED`）；必需子失败、树已关闭、超时由引擎直接结束本次尝试，之后的编排代码不再执行。
- 读输入件：产件类型的每个来源角色（`inputs`）是同名的顶层参数——单件角色一个 `itemRef(产品)`，多件角色一个 `itemRef` 数组（顺序即来源顺序）。`ctx.readInput(role, index?)` 读必需角色（多件角色给 `index`，从 0 起；单件角色不给）；`ctx.readOptionalInput(role, index?) → InputItem | null` 读可选角色，未绑定（或序号越过多件角色末尾）时为 `null`。读到的原件按摘要校验，原件已不在或摘要不符时 Job 以 `JOB_INPUT_MISSING` 失败（不可重试）；读未声明的角色、必需读法读到未绑定的角色、单件角色给序号、多件角色不给序号，都是游戏代码错误。
- 指定参考：来源角色声明 `reference: true`（该角色的产品须交付 `image/png`）时，生产与批量受理把 Job 在这个角色上直接绑定的件授予 `images.generate`，排在 `propagate` 并入的件之前；游戏照常 `readInput(role, i)` 读出，把摘要放在 `references` 最前（ERP4 ADR-0042 §6）。
- 产件结果（平台固定外壳）：`{ items: [{ item_id, rank, recommended, matched }] }`，按名次排列；组合类型读子产件的 `result` 即这一形状。
- 曲线（ADR-0026 §4）：`CurveDeclaration { product, initial, cycle }`，行 `{ key, match: { grade } | { attributes }, ranges? }`；册里该产品第 k 个条目对应第 k 行，超出 `initial` 按 `cycle` 循环。纯函数 `curveRowAt`、`matchesRow`（行匹配）、`rangeMisses` / `meetsRow`（达标判定），分配算子与导出器共用。`curveAllocator({ id, title, description, curve, default? })` 构造曲线分配算子：覆盖曲线的产品、自动带上元数据 `curves`，按行匹配、达标优先、再推荐、再最新，不重复用件，缺货留空并写明原因（`EMPTY_REASONS`）。导出器检查曲线时在声明上写 `curves`。装配校验曲线：产品存在且被算子覆盖、至少一行、按档位匹配的档位在 `default_grades` 中、等值只用标量属性、范围只用数值属性。
- 分配合同：`AllocationInput { mode, slots: [{ slot_id, cells: [{ cell_id, product, item_id, target }] }], candidates }`（全部格、标出目标格）；输出对**每个目标格恰好一条**（件或留空原因）。`allocationSelectors(allocator, input)` 给出平台要读的候选选择器 `{ product, grade?, match: Condition[], limit }`：有曲线的产品按行条件去重、带范围的另出一个不带范围的，`limit` = 该产品目标格数；其余覆盖的产品取前 T 件（先匹配后限量）。
- 素材包（ADR-0044）：子路径 `@erp4/sdk/asset-pack`，zod 为单一出处，`schema/asset-pack-1.schema.json` 由它生成，示例包在 `examples/asset-pack/`；`readAssetPack`（跨运行时、不引 `node:*`）读包，`buildEntries`、`assetPackDocument` 写包；产品用 `delivery(item, slot)` 声明条目映射（`DeliveryMapping`）。
- 导出合同：`ExportSnapshotItem` 含 `title`、`recommended`、`sources: [{ role, position, item_id }]`（指向快照 `sources` 里的直接来源件）。导出器输出的文件约定：`exportFileProblems(files)`（唯一、单段，不含 `/`、`\`、`..`、控制字符，≤128 字符，扩展名与媒体类型一致，媒体类型见 `EXPORT_FILE_TYPES`）、`zipEntryProblems(path)`（ZIP 条目逐段同一规则）；平台在叶子步骤用同一函数校验，不合格为 `EXPORT_OUTPUT_INVALID`。

## 三维生产原件

游戏可在生产叶子任务上声明 `model_builder`。仅支持单件 `model_asset`，`params` 将已校验的任务参数映射为构建输入。执行时调用无参的 `ctx.buildModel()` 取得 GLB，按普通生产任务声明来源、许可和名称。普通任务无此能力。游戏不传执行路径、镜像或命令。详见[建模器发布](../../tooling/blender/README.md#发布一个建模器)。

将 `modelAsset` 从 `@erp4/sdk` 加入游戏的 `products`。渲染参数用 `RenderRecipeContent` 校验，模型的持久渲染记录由平台管理。模型原件不进游戏素材包。出图使用平台任务，见[执行器操作手册](../../tooling/blender/README.md)。

- **三维模型**　导入 `model_asset` 时填写名称 `name`、实际来源 `origin`、许可 `license`。服务端从自包含的 GLB 2.0 读取网格、材质、图元数量。文件最多 64 MiB，JSON 块最多 4 MiB。只支持单一内嵌缓冲区，图片须以缓冲视图内嵌 PNG 或 JPEG。拒绝 URI、扩展和稀疏访问器。顶点位置须为浮点 VEC3。其余结构上限见 [静态检查](src/glb.ts)。入库不验证完整场景、图片解码或最终渲染效果。
- **渲染配方**　共享渲染预设在模型详情或 API 维护，参数为 JSON。[单张出图示例](examples/render-recipe.json) 的字段均必填。用途为 `PREVIEW` 或 `RENDER`，投影为 `ORTHOGRAPHIC` 或 `PERSPECTIVE`，水平角与俯仰角分别在 ±180°、±90° 内，灯光为 `STUDIO` 或 `DAYLIGHT`，`pixel_width` 和 `pixel_height` 为 1–4096 像素的整数（首个接入游戏的正式图单边最多 2048），透明背景由布尔值指定。禁止添加路径、指令和其他字段。选择预设只复制参数，提交渲染任务才启动计算。
- **管理**　从工作台素材库按产品导入和查询。更换模型原件时新建件，旧件保留。调整预设不改历史记录，模型按现有引用检查移入回收站，恢复后可重新下载。原件 ZIP 保留 GLB，交接包另含选定渲染图及参数。命令示例见 [CLI](../../apps/cli/README.md#三维原件导入与渲染)。

## 新游戏接入音频

游戏定义动作，SDK 校验交付，工作台和 CLI 从合同读取必填性。游戏侧只需要稳定的用途键和成品，不接收提示词、收藏或试听记录。

1. 在素材合同登记直出产品 `audio`。每个动作的 `slots[].name`、`spec.target_slot`、`selections[].position` 和 `outputs.main` 使用同一键。正式规格使用 [AudioDeliverySpec](src/audio-contract.ts)，完整提供类型、循环、声道、目标响度、最长时长。可选性只在选件设 `optional: true`，缺省必填。
2. 游戏的册位用 `AudioSlotSpec` 解析制作条件，用 `audioSlotConditions` 生成音频属性约束，再附加游戏自己的用途准入规则。交付位的目标响度优先于类型预设。音乐与音效是否循环由各位置声明。
3. 按 [AudioDesignSchema](src/audio-design.ts) 给每个动作写用途、触发、目标、反例与听感验收。注册时用 `checkAudioDesign` 检查两份声明一一对应。换音色只换候选与册中的件。改描述更新设计修订，改交付规格或位置则更新合同版本并同步接收方。
4. 用 `pnpm erp4 audio matrix <game> --json` 核对 `delivery`。组合只更新已选项。正式册要静音时清空可选格并保留位置。空选择交付 `item_id: null` 和 `outputs: []`，无对应文件。接收方拒绝缺位置、必填空值、空项附文件和损坏的文件。
5. 用同合同的不同册往返验收，覆盖静音、重新启用、重复导入与失败恢复。引擎路径、编码与播放时序在游戏内维护。见 [独立游戏示例测试](test/unit/audio-contract.test.ts) 与 [素材包协议](../../docs/adr/0044-engine-neutral-asset-pack.md)。
