# @erp4/sdk

游戏 SDK（细节层，ADR-0027）：游戏唯一依赖的平台包，只有声明函数与类型，不依赖平台实现。

| 子路径 | 内容 | 谁用 |
| --- | --- | --- |
| `@erp4/sdk` | `defineGame`、`defineProduct`、`defineJob`、`definePreset` / `definePreference` / `defineAllocator` / `defineExporter` / `definePlayer` / `defineSchedule`、`defineErrors`、`GameFailure`；`itemRef` / `gradeRef` / `evidenceRef`（生成 `x-ref`）、`choice`（带中文标题的枚举）、`jsonSchemaOf`（zod → JSON Schema 2020-12）；`GameContext` 等类型；封闭枚举（属性类型、外观、`RefKind`……）；重导出 `z` | 游戏 `module.ts`、`src/server` |
| `@erp4/sdk/play` | 试玩协议 `erp4.play/1`：消息类型、`playMessage`、`isPlayMessage`（浏览器可用，无依赖） | 游戏 `player/`、工作台 |
| `@erp4/sdk/testing` | `createFakeContext`：固定输入、时间与种子，记录进度与日志，`fail` 抛 `GameFailure`；`createFakeOrchestrationContext`：另有 `step`（按序执行并记录名称）、`submitChild`（记录）、`awaitChildren`（按测试给的结局或扮演子 Job 的函数回答；必需子未成功时抛 `JOB_CHILD_FAILED`，同引擎） | 游戏单元测试 |

- 声明的校验（重名、引用、属性类型与约束、保留参数键、错误码前缀……）在 host 装配时一次报全，见 `apps/server/host/assembly/`。
- Job 参数显示游戏的词（ADR-0011、ADR-0033）：每个顶层参数写 `.meta({ title: "中文" })`；枚举用 `choice`，键是值、值是中文标题，推出的类型是键的联合：

  ```ts
  const Mood = choice({ CALM: "平静", BRIGHT: "明快" }); // z.infer<typeof Mood> = "CALM" | "BRIGHT"
  params: z.strictObject({
    mood: Mood.default("CALM").meta({ title: "心情" }),
    moods: z.array(Mood).max(2).meta({ title: "心情组合" }),
  });
  ```

  JSON Schema 为 `{ type: "string", oneOf: [{ const: "CALM", title: "平静" }, …] }`，工作台渲染成显示中文的选择框；空对象抛错。普通 `z.enum`、缺标题的参数与缺标题的字面量联合在装配时报错。
- 游戏的 Job 类型名是 `<命名空间>.<名称>`（如 `card.draw`），命名空间不能是平台模块名。
- 编排类型（`execution: "ORCHESTRATED"`）声明 `child_types`：`run` 可能提交的子类型（本游戏或平台模块的），引擎拒绝其他子类型并据此做队列死锁检查；批量类型的子类型就是 `entry_type`，不另写。
- 产件类型提交时的参数 = 游戏参数 + 平台保留参数 `preference`（声明了偏好时，取值为 `allowed`，默认 `default`）与可选的 `target_grade`（该产品的档位引用）；预设按这份参数校验。
- `awaitChildren` 返回 `{ kind: "DONE", children }`：只有可选子会以非成功结束出现在这里（失败带失败码，取消带 `JOB_CANCELED`）；必需子失败、树已关闭、超时由引擎直接结束本次尝试，之后的编排代码不再执行。
- 读输入件：产件类型的每个来源角色（`inputs`）是同名的顶层参数——单件角色一个 `itemRef(产品)`，多件角色一个 `itemRef` 数组（顺序即来源顺序）。`ctx.readInput(role, index?)` 读必需角色（多件角色给 `index`，从 0 起；单件角色不给）；`ctx.readOptionalInput(role, index?) → InputItem | null` 读可选角色，未绑定（或序号越过多件角色末尾）时为 `null`。读到的原件按摘要校验，原件已不在或摘要不符时 Job 以 `JOB_INPUT_MISSING` 失败（不可重试）；读未声明的角色、必需读法读到未绑定的角色、单件角色给序号、多件角色不给序号，都是游戏代码错误。
- 产件结果（平台固定外壳）：`{ items: [{ item_id, rank, recommended, matched }] }`，按名次排列；组合类型读子产件的 `result` 即这一形状。
- 曲线纯函数与曲线分配辅助随 M3 加入。
