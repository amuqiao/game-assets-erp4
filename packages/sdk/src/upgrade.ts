// 游戏数据升级（ADR-0043 §8）：游戏在声明里写 `upgrades: [{ id, revision, title, run }]`，平台以 `games.upgrade` Job 执行一次并记台账。
// `run(ctx)` 只能经 `ctx` 上的模块合同读写，不能写 SQL；每个写操作是所属模块的合同，在该模块自己的事务里执行并写审计
// （动作 `GAME_UPGRADE`，来源 `STARTUP`）。合同随第一个需要它的升级加入（ADR-0041 §4），首批取自迁移 0032 的需要。

/** 已发布册里一个放了件的册位及其交付规格。 */
export interface PublishedSlotSpec {
  readonly album_id: string;
  readonly slot_id: string;
  readonly product_id: string;
  readonly item_id: string;
  /** 册位的交付规格，原样（只有清单应用会写它）。 */
  readonly spec: Readonly<Record<string, unknown>>;
}

/** 渲染记录（出图）的配方。 */
export interface RenderRecipe {
  readonly render_id: string;
  readonly model_id: string;
  readonly recipe: Readonly<Record<string, unknown>>;
}

/** albums 的升级合同：只读。 */
export interface AlbumsUpgrade {
  /** 本游戏已发布册里带规格的册位（每格一行，按册、册位序）。 */
  publishedSlotSpecs(): Promise<readonly PublishedSlotSpec[]>;
}

/** items 的升级合同。 */
export interface ItemsUpgrade {
  /** 本游戏的渲染记录配方；不属于本游戏或不存在的 id 不返回。 */
  renderRecipes(renderIds: readonly string[]): Promise<readonly RenderRecipe[]>;
  /**
   * 把 `fields` 的顶层成员并入渲染记录的配方（已有同名成员被覆盖），不动出图的图像与摘要。渲染记录不属于本游戏时
   * 抛 `NOT_FOUND`。
   */
  mergeRecipe(renderId: string, fields: Readonly<Record<string, unknown>>): Promise<void>;
}

export interface UpgradeContext {
  readonly game_id: string;
  readonly albums: AlbumsUpgrade;
  readonly items: ItemsUpgrade;
}

/** 升级 id 与产品、属性一样只增不改；成功后可从声明里删除，台账保留历史。 */
export interface UpgradeDeclaration {
  /** 小写 snake_case，游戏内唯一。 */
  readonly id: string;
  readonly title: string;
  /** 正整数。修改 run 或它引用的函数、常量时递增，成功的升级应使用新 id 表达后续动作。 */
  readonly revision: number;
  /** 可重复执行（中断后会再跑）；失败即抛错，不吞。 */
  run(ctx: UpgradeContext): Promise<void>;
}

export const defineUpgrade = (declaration: UpgradeDeclaration): UpgradeDeclaration => declaration;
