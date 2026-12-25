import { defineModule } from "@erp4/platform";
import {
  type AnyJobDeclaration,
  choice,
  curveAllocator,
  defineRegistry,
  defineTool,
  type GameDeclaration,
  itemRef,
  type PresetDeclaration,
  registryContract,
  z,
} from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { type AssemblyInput, assemble, build, collect, type HostModule } from "../../host/assembly/assemble.ts";
import { hostModule } from "../../host/assembly/host-module.ts";
import { AssemblyError } from "../../host/assembly/problems.ts";
import { nonStrictObjectPaths } from "../../host/assembly/strict-schema.ts";
import { cardDraw, itemsModule, jobsModule, platform, productsOf, validGame } from "./fixtures.ts";

function problemsOf(run: () => unknown): readonly string[] {
  try {
    run();
  } catch (error) {
    if (error instanceof AssemblyError) return error.problems;
    throw error;
  }
  throw new Error("expected assembly to fail");
}

const input = (
  games: GameDeclaration[] = [validGame()],
  modules: HostModule[] = [itemsModule(), jobsModule()],
): AssemblyInput => ({
  modules,
  games,
});

describe("a valid assembly", () => {
  test("collects, freezes the registry and builds modules dependencies first", () => {
    const assembled = assemble(input(), { platform, settings: {} });
    expect(Object.isFrozen(assembled.registry)).toBe(true);
    expect(Object.isFrozen(assembled.registry.games)).toBe(true);
    expect(assembled.registry.game("card-lab")?.title).toBe("卡牌实验");
    expect(assembled.registry.errors.get("CARD_LAB_DECK_EMPTY")?.status).toBeNull();
    expect(assembled.registry.errors.get("INVALID_REQUEST")?.status).toBe(400);
    expect((assembled.services.get("items") as { lockAlive(): string }).lockAlive()).toBe("locked via jobs");
    expect(assembled.routes.map((r) => r.owner)).toEqual(["module items"]);
    expect(assembled.jobs.map((j) => j.value.type)).toEqual(["jobs.cleanup_files"]);
  });

  test("collect orders modules by depends", () => {
    expect(collect(input()).order.map((m) => m.module.name)).toEqual(["jobs", "items"]);
  });

  test("a module may only use the services it depends on", () => {
    const sneaky = defineModule({
      name: "albums",
      depends: [],
      build: (ctx) => ({ service: ctx.use("items") }),
    });
    const modules = [
      jobsModule(),
      itemsModule(),
      { module: sneaky, packageName: "@erp4/mod-albums", packageDependencies: [] },
    ];
    expect(() => assemble(input([validGame()], modules), { platform, settings: {} })).toThrow("not in its depends");
  });

  test("hostModule reads the package's own dependencies", () => {
    const games = hostModule(defineModule({ name: "games", depends: [], build: () => ({}) }), "@erp4/mod-games/module");
    expect(games.packageName).toBe("@erp4/mod-games");
    expect(games.packageDependencies).toContain("@erp4/platform");
  });
});

describe("a broken game fails start-up with every problem at once", () => {
  test("duplicates, missing attribute type, unprefixed error code, reserved parameter key", () => {
    const game = validGame();
    const [card, deck] = productsOf(game);
    const broken: GameDeclaration = {
      ...game,
      products: [
        {
          ...card,
          attributes: [
            ...card.attributes,
            { name: "power", title: "重复", type: "INTEGER", required: false, source: "GIVEN" },
            { name: "speed", title: "速度", required: false, source: "GIVEN" } as never,
          ],
        },
        deck,
        { ...deck, title: "又一个卡组" },
      ],
      jobs: [
        ...game.jobs,
        {
          ...cardDraw,
          params: z.strictObject({
            count: z.int().meta({ title: "张数" }),
            preference: z.string().meta({ title: "偏好" }),
            target_grade: z.string().meta({ title: "目标档位" }),
          }),
        },
      ],
      errors: [...(game.errors ?? []), { code: "DECK_TOO_BIG", status: 422, title: "卡组太大", retryable: false }],
    };
    const problems = problemsOf(() => collect(input([broken])));
    expect(problems).toEqual(
      expect.arrayContaining([
        "game card-lab: error code DECK_TOO_BIG must start with CARD_LAB_",
        'game card-lab: duplicate product id "deck"',
        'game card-lab product "card": duplicate attribute "power"',
        'game card-lab product "card" attribute "speed": type "undefined" is not one of STRING, INTEGER, DECIMAL, BOOLEAN, ENUM, LIST',
        'game card-lab: duplicate job type "card_lab.card_draw"',
        'game card-lab job "card_lab.card_draw": parameter "preference" is reserved by the platform',
        'game card-lab job "card_lab.card_draw": parameter "target_grade" is reserved by the platform',
      ]),
    );
    expect(problems).toHaveLength(7);
  });

  test("attribute types, constraints and enum values must fit the closed set", () => {
    const game = validGame();
    const [card] = productsOf(game);
    const broken: GameDeclaration = {
      ...game,
      products: [
        {
          ...card,
          title_attribute: "power",
          attributes: [
            ...card.attributes.map((a) => ({ ...a, key: false })),
            { name: "Bad-Name", title: "", type: "STRING", constraints: { min: 1 }, required: true, source: "GIVEN" },
            { name: "kind", title: "种类", type: "ENUM", required: true, source: "GIVEN" },
            {
              name: "level",
              title: "等级",
              type: "INTEGER",
              constraints: { min: 5, max: 1.5 },
              enum_values: [{ value: "x", title: "x" }],
              required: true,
              source: "GIVEN",
            },
            { name: "items", title: "列表", type: "LIST", required: true, source: "COMPUTED" as never },
            { name: "flag", title: "标记", type: "BOOLEAN", item_type: "STRING", required: true, source: "GIVEN" },
          ],
          media: { content: [] },
          appearance: { icon: "ROCKET" as never },
        },
        ...game.products.slice(1),
      ],
    };
    expect(problemsOf(() => collect(input([broken])))).toEqual([
      'game card-lab product "card" attribute "Bad-Name": name must be snake_case',
      'game card-lab product "card" attribute "Bad-Name": has no title',
      'game card-lab product "card" attribute "Bad-Name": constraint min does not apply to STRING',
      'game card-lab product "card" attribute "kind": ENUM needs enum_values',
      'game card-lab product "card" attribute "level": constraint max must be a safe integer',
      'game card-lab product "card" attribute "level": min is greater than max',
      'game card-lab product "card" attribute "level": enum_values is only for ENUM',
      'game card-lab product "card" attribute "items": source must be one of GIVEN, MEASURED, PRODUCED',
      'game card-lab product "card" attribute "items": LIST needs item_type, one of STRING, INTEGER, DECIMAL, ENUM',
      'game card-lab product "card" attribute "flag": item_type is only for LIST',
      'game card-lab product "card": title_attribute "power" must be a required STRING',
      'game card-lab product "card": needs 1–8 key attributes, has 0',
      'game card-lab product "card": media.content lists no media type',
      'game card-lab product "card": appearance icon "ROCKET" is not an AppearanceIcon',
    ]);
  });

  test("review tags require a reviewable product and unique nonblank reasons within each decision", () => {
    const game = validGame();
    const [card] = productsOf(game);
    const review = (enabled: boolean, approved: string[]) =>
      collect(
        input([
          {
            ...game,
            products: [
              { ...card, review_required: enabled, review_tags: { approved, rejected: ["失真"] } },
              ...game.products.slice(1),
            ],
          },
        ]),
      );
    expect(() => review(true, ["协调"])).not.toThrow();
    expect(() => review(false, ["协调"])).toThrow(/review_tags requires/);
    expect(() => review(true, ["协调", "协调"])).toThrow(/duplicate review_tags/);
    expect(() => review(true, [" "])).toThrow(/review_tags.approved/);
  });

  test("summary attributes must be declared attributes other than the title, listed once", () => {
    const game = validGame();
    const [card] = productsOf(game);
    const withSummary = (summary: readonly string[]): GameDeclaration => ({
      ...game,
      products: [{ ...card, summary_attributes: summary }, ...game.products.slice(1)],
    });
    expect(() => collect(input([withSummary(["rarity", "power"])]))).not.toThrow();
    expect(() => collect(input([withSummary([])]))).not.toThrow();
    expect(problemsOf(() => collect(input([withSummary(["power", "speed", "name", "power"])])))).toEqual([
      'game card-lab product "card": duplicate summary attribute "power"',
      'game card-lab product "card": summary_attributes names unknown attribute "speed"',
      'game card-lab product "card": summary_attributes lists the title attribute "name"',
    ]);
  });

  test("content products: max_bytes, fields, frames, measure_content, importable and source flags (ADR-0042 §1, §12)", () => {
    const game = validGame();
    const [card, deck] = productsOf(game);
    if (card === undefined || deck === undefined) throw new Error("fixture has card and deck");
    const withProducts = (first: typeof card, second: typeof deck = deck): GameDeclaration => ({
      ...game,
      products: [first, second, ...game.products.slice(2)],
    });
    const measure = () => ({ power: 1 });
    expect(() =>
      collect(
        input([
          withProducts(
            {
              ...card,
              media: { content: ["image/png"], max_bytes: 1024, frames: { count: "power" } },
              validate_content: () => [],
              measure_content: measure,
              importable: true,
            },
            {
              ...deck,
              sources: (deck.sources ?? []).map((s) => ({
                ...s,
                required_on_restore: true,
                propagate: true,
                reference: true,
              })),
            },
          ),
        ]),
      ),
    ).not.toThrow();
    expect(
      problemsOf(() =>
        collect(
          input([
            withProducts(
              {
                ...card,
                media: {
                  ...card.media,
                  max_bytes: 0,
                  fields: [{ key: "a", title: "甲" }],
                  frames: { count: "title", labels: "rarity", layers: "element", anchors: "nope" },
                },
                importable: true,
              },
              {
                ...deck,
                media: { ...deck.media, frames: { count: "nope" } },
                measure_content: measure,
                sources: [
                  ...(deck.sources ?? []),
                  { role: "copy_of", title: "抄自", product: "deck", required: false, reference: true },
                ],
              },
            ),
          ]),
        ),
      ),
    ).toEqual([
      'game card-lab product "card": media.max_bytes must be a positive safe integer',
      'game card-lab product "card": media.fields is only for JSON contents',
      'game card-lab product "card": media.frames.count "title" must name a required INTEGER attribute',
      'game card-lab product "card": media.frames.labels "rarity" must name a LIST of STRING attribute',
      'game card-lab product "card": media.frames.layers "element" must name a LIST of STRING attribute',
      'game card-lab product "card": media.frames.anchors "nope" must name a LIST of STRING attribute',
      'game card-lab product "card": importable but required MEASURED attributes power have no measure_content',
      'game card-lab product "deck": media.frames is only for image contents',
      'game card-lab product "deck": media.frames.count "nope" must name a required INTEGER attribute',
      'game card-lab product "deck": measure_content needs validate_content (the content is validated before it is measured)',
      'game card-lab product "deck": measure_content is declared but the product has no MEASURED attribute',
      'game card-lab product "deck" source "copy_of": reference needs a source product delivering image/png',
    ]);
  });

  test("a PRODUCED attribute (written by the producing Job) must be optional (ADR-0023 §1)", () => {
    const game = validGame();
    const [card] = productsOf(game);
    const model = { name: "model", title: "模型", type: "STRING", source: "PRODUCED" } as const;
    const withModel = (required: boolean): GameDeclaration => ({
      ...game,
      products: [{ ...card, attributes: [...card.attributes, { ...model, required }] }, ...game.products.slice(1)],
    });
    expect(() => collect(input([withModel(false)]))).not.toThrow();
    expect(problemsOf(() => collect(input([withModel(true)])))).toEqual([
      'game card-lab product "card": PRODUCED attribute "model" must not be required',
    ]);
  });

  test("media.waveform must name a MEASURED LIST of DECIMAL attribute of an audio product", () => {
    const peaks = {
      name: "peaks",
      title: "波形",
      type: "LIST",
      item_type: "DECIMAL",
      required: true,
      source: "MEASURED",
    } as const;
    const game = validGame();
    const [card, deck] = productsOf(game);
    const withProducts = (first: typeof card, second: typeof deck): GameDeclaration => ({
      ...game,
      products: [first, second, ...game.products.slice(2)],
    });
    const sound = {
      ...card,
      attributes: [...card.attributes, peaks],
      media: { content: ["audio/wav"], waveform: "peaks" },
      validate_content: () => [],
      measure_content: () => ({ power: 1, peaks: [0.5] }),
    };
    expect(() => collect(input([withProducts(sound, deck)]))).not.toThrow();
    expect(
      problemsOf(() =>
        collect(
          input([
            withProducts(
              { ...sound, media: { content: ["image/png"], waveform: "power" } },
              { ...deck, media: { ...deck.media, waveform: "peaks" } },
            ),
          ]),
        ),
      ),
    ).toEqual([
      'game card-lab product "card": media.waveform is only for audio contents',
      'game card-lab product "card": media.waveform "power" must name a MEASURED LIST of DECIMAL attribute',
      'game card-lab product "deck": media.waveform is only for audio contents',
      'game card-lab product "deck": media.waveform "peaks" must name a MEASURED LIST of DECIMAL attribute',
    ]);
  });

  test("slot_attribute names a STRING attribute; media.nine_slice four required INTEGER attributes of an image product; slot_spec has a schema JSON Schema can express", () => {
    const game = validGame();
    const [card, deck] = productsOf(game);
    const withProducts = (first: typeof card, second: typeof deck): GameDeclaration => ({
      ...game,
      products: [first, second, ...game.products.slice(2)],
    });
    const margin = (name: string) => ({ name, title: name, type: "INTEGER", required: true, source: "GIVEN" }) as const;
    const margins = ["top", "right", "bottom", "left"].map((side) => margin(`m_${side}`));
    const slotted = {
      ...card,
      attributes: [...card.attributes, ...margins],
      media: {
        content: ["image/png"],
        nine_slice: { top: "m_top", right: "m_right", bottom: "m_bottom", left: "m_left" },
      },
      slot_attribute: card.title_attribute,
      slot_spec: { schema: z.strictObject({ frames: z.int() }), conditions: () => [] },
    };
    expect(() => collect(input([withProducts(slotted, deck)]))).not.toThrow();
    expect(
      problemsOf(() =>
        collect(
          input([
            withProducts(
              {
                ...slotted,
                media: {
                  content: ["audio/wav"],
                  nine_slice: { top: "rarity", right: "m_right", bottom: "m_bottom", left: "m_left" },
                },
                slot_attribute: "power",
                slot_spec: { schema: z.strictObject({ at: z.date() }), conditions: () => [] },
              },
              deck,
            ),
          ]),
        ),
      ),
    ).toEqual([
      'game card-lab product "card": media.nine_slice is only for image contents',
      'game card-lab product "card": media.nine_slice.top "rarity" must name a required INTEGER attribute',
      'game card-lab product "card": slot_attribute "power" must name a STRING attribute',
      expect.stringContaining('game card-lab product "card": slot_spec.schema cannot be expressed as JSON Schema'),
    ]);
  });

  test("description_attribute must be a STRING attribute other than the title; media.loop a BOOLEAN of an audio product", () => {
    const game = validGame();
    const [card, deck] = productsOf(game);
    const flag = { name: "flag", title: "旗", type: "BOOLEAN", required: false, source: "GIVEN" } as const;
    const blurb = { name: "blurb", title: "说明", type: "STRING", required: false, source: "GIVEN" } as const;
    const withProducts = (first: typeof card, second: typeof deck): GameDeclaration => ({
      ...game,
      products: [first, second, ...game.products.slice(2)],
    });
    const sound = {
      ...card,
      attributes: [...card.attributes, flag, blurb],
      description_attribute: "blurb",
      media: { content: ["audio/wav"], loop: "flag" },
    };
    expect(() => collect(input([withProducts(sound, deck)]))).not.toThrow();
    expect(
      problemsOf(() =>
        collect(
          input([
            withProducts(
              {
                ...sound,
                description_attribute: card.title_attribute,
                media: { content: ["image/png"], loop: "nope" },
              },
              { ...deck, description_attribute: "missing" },
            ),
          ]),
        ),
      ),
    ).toEqual([
      'game card-lab product "card": description_attribute is the title attribute',
      'game card-lab product "card": media.loop is only for audio contents',
      'game card-lab product "card": media.loop "nope" must name a BOOLEAN attribute',
      'game card-lab product "deck": description_attribute "missing" is not an attribute',
    ]);
  });

  test("grade conditions must name attributes that exist and fit the operator", () => {
    const game = validGame();
    const [card, deck] = productsOf(game);
    const broken: GameDeclaration = {
      ...game,
      products: [
        {
          ...card,
          default_grades: [
            { id: "UNGRADED", title: "保留", groups: [[{ attribute: "nope", op: "EXISTS" }]] },
            {
              id: "B",
              title: "B",
              groups: [
                [
                  { attribute: "power", op: "EQ", value: "high" },
                  { attribute: "rarity", op: "RANGE", value: { min: 1 } },
                ],
              ],
            },
            { id: "B", title: "B2", groups: [[{ attribute: "rarity", op: "IN", value: ["UR"] }]] },
            { id: "C", title: "C", groups: [] },
          ],
        },
        {
          ...deck,
          default_grades: [{ id: "X", title: "X", groups: [[{ attribute: "others.power", op: "EXISTS" }]] }],
        },
      ],
    };
    expect(problemsOf(() => collect(input([broken])))).toEqual([
      'game card-lab product "card": duplicate grade id "B"',
      'game card-lab product "card" grade "UNGRADED": id is reserved by the platform',
      'game card-lab product "card" grade "UNGRADED" group 1 condition 1: product card has no attribute "nope"',
      'game card-lab product "card" grade "B" group 1 condition 1: EQ on power (INTEGER): value does not fit the attribute',
      'game card-lab product "card" grade "B" group 1 condition 2: RANGE on rarity (ENUM): needs INTEGER or DECIMAL',
      'game card-lab product "card" grade "B" group 1 condition 1: IN on rarity (ENUM): a value does not fit the attribute',
      'game card-lab product "card" grade "C": has no condition group',
      'game card-lab product "deck" grade "X" group 1 condition 1: path goes through many-role "others"',
    ]);
  });

  test("jobs, presets and operators must point at things that exist", () => {
    const game = validGame();
    const broken: GameDeclaration = {
      ...game,
      id: "card-lab",
      jobs: [
        {
          ...cardDraw,
          type: "Card-Draw",
          product: "monster",
          preferences: { allowed: ["luck"], default: "power_first" },
          errors: ["NO_SUCH_CODE"],
        },
        { ...cardDraw, type: "items.draw", max_items: 30, recommend: 40, inputs: ["lead"] },
        {
          type: "card_lab.card_batch",
          title: "批量",
          description: "批量",
          kind: "BATCH",
          entry_type: "card_lab.card_stats_missing",
          select: "SOME" as never,
          params: z.strictObject({ at: z.date() }),
          plan: () => [],
        },
      ],
      presets: [
        {
          key: "bad",
          title: "坏",
          description: "坏",
          job_type: "items.draw",
          params: { count: "three" },
          fill: ["nope"],
        },
      ],
      allocators: [
        {
          id: "a1",
          title: "一",
          description: "",
          products: ["card"],
          default: true,
          allocate: () => ({ assignments: [] }),
        },
        {
          id: "a2",
          title: "二",
          description: "",
          products: ["card", "ghost"],
          default: true,
          allocate: () => ({ assignments: [] }),
        },
      ],
      players: [{ id: "viewer", title: "看", products: ["card"], uses: [], entry: "../escape.html" }],
      schedules: [{ key: "nightly", name: "每夜", cron: "0 3 * *", job: { type: "card_lab.card_stats", params: {} } }],
    };
    expect(problemsOf(() => collect(input([broken])))).toEqual([
      'game card-lab job "Card-Draw": type must be <namespace>.<name> in lower snake segments',
      'game card-lab job "Card-Draw": error code NO_SUCH_CODE is not registered',
      'game card-lab job "Card-Draw": product "monster" is not a product of this game',
      'game card-lab job "Card-Draw": preference "luck" is not declared',
      'game card-lab job "Card-Draw": default preference "power_first" is not in allowed',
      `game card-lab job "items.draw": namespace must be the game's "card_lab"`,
      'game card-lab job "items.draw": input "lead" is not a source role of product card',
      'game card-lab job "items.draw": max_items must be 1–20',
      'game card-lab job "items.draw": recommend must be 0–max_items',
      expect.stringMatching(/^game card-lab job "card_lab.card_batch": params cannot be expressed as JSON Schema/),
      'game card-lab job "card_lab.card_batch": entry_type "card_lab.card_stats_missing" is not a job of this game',
      'game card-lab job "card_lab.card_batch": select must be ALL or MATCHED',
      'game card-lab preset "bad": fill key "nope" is not a parameter',
      expect.stringMatching(/^game card-lab preset "bad": params count: /),
      expect.stringMatching(/^game card-lab preset "bad": params theme: /),
      'game card-lab allocator "a2": is a second default for product card (after a1)',
      'game card-lab allocator "a2": names unknown product "ghost"',
      'game card-lab player "viewer": uses must list PLAY and/or PREVIEW',
      'game card-lab player "viewer": entry "../escape.html" must be a relative .html path',
      'game card-lab schedule "nightly": cron must have five fields',
      'game card-lab schedule "nightly": job type "card_lab.card_stats" is not a job of this game',
    ]);
  });

  test("players: titles are unique per game, one PREVIEW player per product, several PLAY players are fine", () => {
    const player = (id: string, title: string, uses: ("PLAY" | "PREVIEW")[], products = ["card"]) => ({
      id,
      title,
      products,
      uses,
      entry: `${id}.html`,
    });
    const withPlayers = (players: ReturnType<typeof player>[]): GameDeclaration => ({ ...validGame(), players });
    expect(() =>
      collect(
        input([
          withPlayers([
            player("play_a", "试玩", ["PLAY"]),
            player("play_b", "学习版", ["PLAY"]),
            player("view_a", "预览", ["PREVIEW"]),
          ]),
        ]),
      ),
    ).not.toThrow();
    expect(
      problemsOf(() =>
        collect(
          input([
            withPlayers([
              player("play_a", "试玩", ["PLAY"]),
              player("view_a", "试玩", ["PREVIEW"], ["deck"]),
              player("view_b", "预览二", ["PREVIEW"], ["card"]),
              player("view_c", "预览三", ["PREVIEW"], ["card"]),
            ]),
          ]),
        ),
      ),
    ).toEqual([
      'game card-lab: duplicate player title "试玩"',
      'game card-lab: product "card" has 2 PREVIEW players (view_b, view_c); switching between previews is not implemented (ADR-0029 §6)',
    ]);
  });

  test("parameter references must name products of the game", () => {
    const game = validGame();
    const broken: GameDeclaration = {
      ...game,
      jobs: game.jobs.map((job) =>
        job.type === "card_lab.deck_build"
          ? {
              ...job,
              params: z.strictObject({
                lead: z.string().meta({ title: "主卡", "x-ref": { kind: "ITEM", product: "ghost" } }),
              }),
            }
          : job,
      ),
    };
    expect(problemsOf(() => collect(input([broken])))).toEqual([
      'game card-lab job "card_lab.deck_build": params references unknown product "ghost"',
      'game card-lab job "card_lab.deck_build": parameter "lead" must be itemRef("card")',
    ]);
  });

  test("a game's job namespace is its snake id, and may not be a platform module name", () => {
    const game = validGame();
    const named: GameDeclaration = { ...game, id: "items", jobs: [] };
    expect(problemsOf(() => collect(input([named])))).toContain(
      'game items: job namespace "items" is a platform module name',
    );
  });
});

// Curves are allocator and exporter parameters (ADR-0026 §4, ADR-0027 §3): the metadata `curves` carried by
// `curveAllocator` (or set on an exporter) is checked against the products, and grades must be default grades.
describe("curves named by allocators and exporters", () => {
  test("a curve allocator over default grades and plain attributes is valid", () => {
    const game: GameDeclaration = {
      ...validGame(),
      allocators: [
        curveAllocator({
          id: "power_curve",
          title: "战力曲线",
          description: "按档位与战力",
          curve: {
            product: "card",
            initial: [{ key: "start", match: { grade: "A" } }],
            cycle: [
              { key: "ssr", match: { attributes: { rarity: "SSR" } }, ranges: { power: { min: 80 } } },
              { key: "s", match: { grade: "S" } },
            ],
          },
        }),
      ],
    };
    expect(() => collect(input([game]))).not.toThrow();
  });

  test("unknown products, grades outside default_grades, unusable attributes and empty curves are reported", () => {
    const game: GameDeclaration = {
      ...validGame(),
      allocators: [
        {
          ...curveAllocator({
            id: "bad_curve",
            title: "坏曲线",
            description: "",
            curve: {
              product: "card",
              initial: [
                { key: "", match: { grade: "B" } },
                { key: "x", match: { attributes: { tags: "hero", ghost: 1 } } },
                { key: "y", match: { attributes: {} }, ranges: { name: { min: 1 }, power: {} } },
              ],
              cycle: [],
            },
          }),
          products: ["deck"],
        },
      ],
      exporters: [
        {
          format: "card-lab.curve",
          title: "曲线检查",
          description: "",
          curves: [
            { product: "ghost", initial: [], cycle: [] },
            { product: "deck", initial: [], cycle: [] },
          ],
          export: () => ({ files: [] }),
        },
      ],
    };
    expect(problemsOf(() => collect(input([game])))).toEqual([
      'game card-lab allocator "bad_curve": curve of card is for a product the allocator does not cover',
      'game card-lab allocator "bad_curve": curve of card row 1 needs a key (1–40 characters)',
      'game card-lab allocator "bad_curve": curve of card row 1 grade "B" is not a default grade of card',
      'game card-lab allocator "bad_curve": curve of card row 2 attribute "tags" is not a scalar attribute of card',
      'game card-lab allocator "bad_curve": curve of card row 2 attribute "ghost" is not a scalar attribute of card',
      'game card-lab allocator "bad_curve": curve of card row 3 matches no attribute',
      'game card-lab allocator "bad_curve": curve of card row 3 range "name" is not on a numeric attribute of card',
      'game card-lab allocator "bad_curve": curve of card row 3 range "power" needs min or max, min ≤ max',
      'game card-lab exporter "card-lab.curve": curve of ghost names unknown product "ghost"',
      'game card-lab exporter "card-lab.curve": curve of deck has no row',
    ]);
  });
});

describe("production, batch, composite and presets (ADR-0025, ADR-0027 §3)", () => {
  type Mutation = (game: GameDeclaration) => GameDeclaration;
  const jobs = (game: GameDeclaration, type: string, change: (job: AnyJobDeclaration) => object): GameDeclaration => ({
    ...game,
    jobs: game.jobs.map((job) => (job.type === type ? ({ ...job, ...change(job) } as AnyJobDeclaration) : job)),
  });
  const presets = (game: GameDeclaration, ...extra: PresetDeclaration[]): GameDeclaration => ({
    ...game,
    presets: [...(game.presets ?? []), ...extra],
  });
  const quick =
    (params: Record<string, unknown>): Mutation =>
    (game) => ({
      ...game,
      presets: (game.presets ?? []).map((p) => (p.key === "quick" ? { ...p, params } : p)),
    });

  const rules: [string, Mutation, readonly (string | RegExp)[]][] = [
    [
      "a game parameter may not take a reserved key",
      (g) =>
        jobs(g, "card_lab.card_draw", () => ({
          params: cardDraw.params.extend({ target_grade: z.string().meta({ title: "目标档位" }) }),
        })),
      ['game card-lab job "card_lab.card_draw": parameter "target_grade" is reserved by the platform'],
    ],
    [
      "max_items is 1–20",
      (g) => jobs(g, "card_lab.deck_build", () => ({ max_items: 21 })),
      ['game card-lab job "card_lab.deck_build": max_items must be 1–20'],
    ],
    [
      "inputs are source roles of the product",
      (g) => jobs(g, "card_lab.deck_build", () => ({ inputs: ["lead", "cover"] })),
      ['game card-lab job "card_lab.deck_build": input "cover" is not a source role of product deck'],
    ],
    [
      "an input role is the parameter of the same name, an item reference of the source's product",
      (g) =>
        jobs(g, "card_lab.deck_build", () => ({
          params: z.strictObject({ lead: z.string().meta({ title: "主卡" }) }),
        })),
      ['game card-lab job "card_lab.deck_build": parameter "lead" must be itemRef("card")'],
    ],
    [
      "the parameter of a required source role is required",
      (g) =>
        jobs(g, "card_lab.deck_build", () => ({
          params: z.strictObject({ lead: itemRef("card").optional().meta({ title: "主卡" }) }),
        })),
      ['game card-lab job "card_lab.deck_build": parameter "lead" must be required: the source role is required'],
    ],
    [
      "an input role needs its parameter",
      (g) =>
        jobs(g, "card_lab.deck_build", () => ({
          params: z.strictObject({ other: z.string().meta({ title: "其他" }) }),
        })),
      ['game card-lab job "card_lab.deck_build": input "lead" needs a parameter "lead"'],
    ],
    [
      "the default preference is one of the allowed",
      (g) => jobs(g, "card_lab.card_draw", () => ({ preferences: { allowed: ["power_first"], default: "luck" } })),
      ['game card-lab job "card_lab.card_draw": default preference "luck" is not in allowed'],
    ],
    [
      "allowed preferences are declared by the game",
      (g) =>
        jobs(g, "card_lab.card_draw", () => ({
          preferences: { allowed: ["power_first", "cheap"], default: "power_first" },
        })),
      ['game card-lab job "card_lab.card_draw": preference "cheap" is not declared'],
    ],
    [
      "a batch runs a production type of the same game",
      (g) => jobs(g, "card_lab.card_draw_many", () => ({ entry_type: "card_lab.card_stats" })),
      ['game card-lab job "card_lab.card_draw_many": entry_type "card_lab.card_stats" is not a PRODUCTION job'],
    ],
    [
      "a ranking batch recommends 0–50 by declared preferences, selects ALL, and its entries rank nothing",
      (g) =>
        jobs(g, "card_lab.card_draw_many", () => ({
          select: "MATCHED",
          ranking: { recommend: 51, preferences: { allowed: ["power_first", "cheap"], default: "power_first" } },
        })),
      [
        'game card-lab job "card_lab.card_draw_many": ranking.recommend must be 0–50',
        'game card-lab job "card_lab.card_draw_many": preference "cheap" is not declared',
        'game card-lab job "card_lab.card_draw_many": a ranking batch must select ALL',
        'game card-lab job "card_lab.card_draw_many": entry_type "card_lab.card_draw" of a ranking batch must declare no preferences and recommend 0',
      ],
    ],
    [
      "a game job's queue is one the platform offers games",
      (g) => jobs(g, "card_lab.card_stats", () => ({ queue: "images.generate" })),
      ['game card-lab job "card_lab.card_stats": queue must be one of jobs.compute, jobs.compute_orchestration'],
    ],
    [
      "a composite job is orchestrated",
      (g) => jobs(g, "card_lab.card_stats", () => ({ kind: "COMPOSITE" })),
      [
        'game card-lab job "card_lab.card_stats": a COMPOSITE job orchestrates children, so execution must be ORCHESTRATED',
      ],
    ],
    [
      "child types are named job types, each listed once",
      (g) =>
        jobs(g, "card_lab.deck_build", () => ({
          child_types: ["Stats", "card_lab.card_stats", "card_lab.card_stats"],
        })),
      [
        'game card-lab job "card_lab.deck_build": duplicate child type "card_lab.card_stats"',
        'game card-lab job "card_lab.deck_build": child type "Stats" must be <namespace>.<name>',
      ],
    ],
    [
      "preset parameters fit the type's parameters, preference included",
      quick({ count: 3, preference: "cheapest" }),
      [/^game card-lab preset "quick": params preference: /],
    ],
    [
      "a preset's target_grade is a grade id",
      quick({ count: 3, target_grade: 3 }),
      [/^game card-lab preset "quick": params target_grade: /],
    ],
    [
      "a batch preset is complete",
      (g) =>
        presets(g, {
          key: "many",
          title: "多抽",
          description: "批量",
          job_type: "card_lab.card_draw_many",
          params: {},
          fill: ["rounds"],
        }),
      ['game card-lab preset "many": a batch preset must be complete (no fill)'],
    ],
    [
      "an object action cannot be preset",
      (g) =>
        presets(
          jobs(g, "card_lab.card_stats", () => ({ kind: "OBJECT_ACTION" })),
          { key: "act", title: "动作", description: "对象动作", job_type: "card_lab.card_stats", params: {} },
        ),
      [
        'game card-lab job "card_lab.card_stats": kind must be one of PRODUCTION, BATCH, COMPOSITE, PLAIN',
        'game card-lab preset "act": job_type "card_lab.card_stats" is an object action, which cannot be preset',
      ],
    ],
  ];

  test.each(rules)("%s", (_rule, mutate, expected) => {
    const found = problemsOf(() => collect(input([mutate(validGame())])));
    expect(found).toEqual(expected.map((e) => (typeof e === "string" ? e : expect.stringMatching(e))));
  });

  test("every broken rule of one game is reported at once", () => {
    // Rules that break different fields; the ones sharing a field with another are left out.
    const overlapping = new Set([
      "allowed preferences are declared by the game",
      "a preset's target_grade is a grade id",
      "a composite job is orchestrated",
      "a ranking batch recommends 0–50 by declared preferences, selects ALL, and its entries rank nothing",
      "an input role is the parameter of the same name, an item reference of the source's product",
      "the parameter of a required source role is required",
    ]);
    const chosen = rules.filter(([rule]) => !overlapping.has(rule));
    const found = problemsOf(() => collect(input([chosen.reduce((game, [, mutate]) => mutate(game), validGame())])));
    const expected = chosen.flatMap(([, , messages]) => messages);
    expect(found).toEqual(
      expect.arrayContaining(expected.map((e) => (typeof e === "string" ? e : expect.stringMatching(e)))),
    );
    expect(found).toHaveLength(expected.length);
  });

  test("a production preset may leave preference and target_grade to the user, or set them", () => {
    const game = presets(
      validGame(),
      {
        key: "aim",
        title: "冲档",
        description: "抽到 S 档",
        job_type: "card_lab.card_draw",
        params: { count: 5, theme: "火", preference: "power_first", target_grade: "S" },
      },
      {
        key: "pick",
        title: "自选",
        description: "自己选档位",
        job_type: "card_lab.card_draw",
        params: { count: 5 },
        fill: ["theme", "target_grade"],
      },
    );
    expect(() => collect(input([game]))).not.toThrow();
  });

  test("child types must be registered once modules are built", () => {
    const game = jobs(validGame(), "card_lab.deck_build", () => ({
      child_types: ["card_lab.card_stats", "images.generate"],
    }));
    expect(problemsOf(() => assemble(input([game]), { platform, settings: {} }))).toEqual([
      'game card-lab job "card_lab.deck_build": child type images.generate is not registered',
    ]);
  });
});

describe("parameters show game words, not keys (ADR-0011, ADR-0033)", () => {
  // The extra parameters are optional so the fixture's preset still fits.
  const withParam = (shape: Record<string, z.ZodType>): GameDeclaration => {
    const optional = Object.fromEntries(Object.entries(shape).map(([key, schema]) => [key, schema.optional()]));
    const game = validGame();
    return {
      ...game,
      jobs: game.jobs.map((job) =>
        job.type === "card_lab.card_draw"
          ? ({ ...job, params: cardDraw.params.extend(optional) } as AnyJobDeclaration)
          : job,
      ),
    };
  };
  const at = 'game card-lab job "card_lab.card_draw"';

  test.each<[string, Record<string, z.ZodType>, string]>([
    ["a parameter without a title", { mode: z.string() }, `${at}: parameter "mode" has no title`],
    [
      "a plain z.enum",
      { mode: z.enum(["FAST", "SLOW"]).meta({ title: "模式" }) },
      `${at}: parameter "mode": enum values need titles (use choice())`,
    ],
    [
      "a plain enum inside an array",
      { modes: z.array(z.enum(["FAST", "SLOW"])).meta({ title: "模式" }) },
      `${at}: parameter "modes" items: enum values need titles (use choice())`,
    ],
    [
      "a union of literals without titles",
      { mode: z.union([z.literal("FAST"), z.literal("SLOW")]).meta({ title: "模式" }) },
      `${at}: parameter "mode": enum values need titles (use choice())`,
    ],
  ])("%s is rejected", (_case, shape, expected) => {
    expect(problemsOf(() => collect(input([withParam(shape)])))).toEqual([expected]);
  });

  test("choice() gives every value a title, alone, optional, defaulted or in an array", () => {
    const mode = choice({ FAST: "快", SLOW: "慢" });
    const game = withParam({
      mode: mode.meta({ title: "模式" }),
      maybe: mode.optional().meta({ title: "可选模式" }),
      usual: mode.default("FAST").meta({ title: "默认模式" }),
      modes: z.array(mode).meta({ title: "多个模式" }),
    });
    expect(() => collect(input([game]))).not.toThrow();
  });
});

describe("Job schemas are strict (ADR-0027 §7)", () => {
  const withJob = (type: string, patch: (job: AnyJobDeclaration) => Record<string, unknown>): GameDeclaration => {
    const game = validGame();
    return {
      ...game,
      jobs: game.jobs.map((job) => (job.type === type ? ({ ...job, ...patch(job) } as AnyJobDeclaration) : job)),
    };
  };
  const titled = (schema: z.ZodType) => schema.meta({ title: "字段" });

  test("a loose object in the parameters, nested or in an array, is reported with type and path", () => {
    const game = withJob("card_lab.card_draw", (job) => ({
      params: job.params.extend({
        loose: titled(z.object({ a: z.string() })).optional(),
        list: titled(z.array(z.looseObject({ b: z.string() }))).optional(),
      }),
    }));
    expect(problemsOf(() => collect(input([game])))).toEqual([
      'game card-lab job "card_lab.card_draw": params object at /properties/loose is not strict: write it with z.strictObject (ADR-0027 §7)',
      'game card-lab job "card_lab.card_draw": params object at /properties/list/items is not strict: write it with z.strictObject (ADR-0027 §7)',
    ]);
  });

  test("a loose object in a result is reported; a record is fine", () => {
    const game = withJob("card_lab.card_stats", () => ({
      result: z.strictObject({ ok: z.object({ n: z.int() }), counts: z.record(z.string(), z.int()) }),
    }));
    expect(problemsOf(() => collect(input([game])))).toEqual([
      'game card-lab job "card_lab.card_stats": result object at /properties/ok is not strict: write it with z.strictObject (ADR-0027 §7)',
    ]);
  });

  test("a loose root object is reported as (root)", () => {
    expect(nonStrictObjectPaths({ type: "object", properties: {} })).toEqual(["(root)"]);
  });

  test("strict objects and records pass", () => {
    const game = withJob("card_lab.card_draw", (job) => ({
      params: job.params.extend({
        nested: titled(z.strictObject({ a: z.strictObject({ b: z.string() }) })).optional(),
        bag: titled(z.record(z.string(), z.int())).optional(),
      }),
    }));
    expect(() => collect(input([game]))).not.toThrow();
  });
});

describe("tools (ADR-0027 §8)", () => {
  const tool = (patch: Record<string, unknown> = {}) => ({
    ...defineTool({
      name: "count_beads",
      title: "数珠子",
      description: "数一行里有几颗珠子",
      input: z.strictObject({ row: z.string() }),
      output: z.strictObject({ beads: z.int() }),
      run: ({ row }) => ({ beads: row.length }),
      examples: [{ row: "ab" }],
    }),
    ...patch,
  });
  const withTools = (...tools: ReturnType<typeof tool>[]): GameDeclaration =>
    ({ ...validGame(), tools }) as GameDeclaration;

  test("a well-formed tool passes", () => {
    expect(() => collect(input([withTools(tool())]))).not.toThrow();
  });

  test("names, words, strictness, field names, references and the external name length are checked together", () => {
    expect(
      problemsOf(() =>
        collect(
          input([
            withTools(
              tool(),
              tool(),
              tool({ name: "Bad-Name", title: "", description: " " }),
              tool({
                name: "loose",
                input: z.object({ row: z.string() }),
                output: z.strictObject({ beadCount: z.int(), item: itemRef("card") }),
              }),
              tool({ name: `x${"_y".repeat(25)}` }),
            ),
          ]),
        ),
      ),
    ).toEqual([
      'game card-lab: duplicate tool name "count_beads"',
      'game card-lab tool "Bad-Name": name must be snake_case',
      'game card-lab tool "Bad-Name": has no title',
      'game card-lab tool "Bad-Name": has no description',
      'game card-lab tool "loose": input object at (root) is not strict: write it with z.strictObject (ADR-0027 §7)',
      'game card-lab tool "loose": output must not reference items, grades or evidence (x-ref)',
      'game card-lab tool "loose": output field "beadCount" must be snake_case',
      `game card-lab tool "x${"_y".repeat(25)}": external name "card-lab_x${"_y".repeat(25)}" is longer than 50 characters`,
    ]);
  });
});

describe("registries (ADR-0027 §9)", () => {
  const contract = registryContract({ kind: "process_craft", input: z.int(), output: z.int(), examples: [1] });
  const crafts = defineRegistry({
    title: "加工工艺",
    contract,
    entries: [contract.define({ key: "a", version: 1, title: "甲" }, (n) => n)],
  });
  const rulerContract = registryContract({ kind: "size_ruler", input: z.int(), output: z.int(), examples: [1] });
  const rulers = defineRegistry({
    title: "尺寸尺子",
    contract: rulerContract,
    entries: [rulerContract.define({ key: "s", version: 1, title: "尺寸" }, (n) => n)],
  });
  const withRegistries = (...registries: unknown[]): GameDeclaration =>
    ({ ...validGame(), registries }) as GameDeclaration;

  test("factory-made tables with unique kinds pass", () => {
    expect(() => collect(input([withRegistries(crafts, rulers)]))).not.toThrow();
  });

  test("a hand-made table and a repeated kind are reported together", () => {
    expect(
      problemsOf(() => collect(input([withRegistries(crafts, crafts, { kind: "fake_craft", entries: [] })]))),
    ).toEqual([
      "game card-lab: registry #3 is not made by defineRegistry",
      'game card-lab: duplicate registry kind "process_craft"',
    ]);
  });
});

describe("modules and error codes", () => {
  test("names, depends, cycles, package.json consistency and code ownership are checked together", () => {
    const albums: HostModule = {
      module: defineModule({
        name: "albums",
        depends: ["items", "trash", "albums"],
        errors: [
          { code: "ITEM_HAS_HOLDERS", status: 409, title: "重复", retryable: false },
          { code: "CARD_LAB_ALBUM", status: 409, title: "借用前缀", retryable: false },
          { code: "album_bad", status: 99, title: "", retryable: false },
        ],
        build: () => ({}),
      }),
      packageName: "@erp4/mod-albums",
      packageDependencies: ["@erp4/platform", "@erp4/jobs"],
    };
    const cyclicJobs: HostModule = {
      ...jobsModule(),
      module: { ...jobsModule().module, depends: ["items"] },
      packageDependencies: ["@erp4/mod-items"],
    };
    expect(problemsOf(() => collect(input([validGame()], [itemsModule(), cyclicJobs, albums])))).toEqual([
      "module albums: depends on items but package.json does not list @erp4/mod-items",
      'module albums: depends on unknown module "trash"',
      "module albums: depends on itself",
      "module albums: package.json lists @erp4/jobs but depends does not name jobs",
      "modules: dependency cycle among items, jobs",
      "module albums: error code ITEM_HAS_HOLDERS is already registered by module items",
      "module albums: error code CARD_LAB_ALBUM uses game prefix CARD_LAB_",
      'module albums: error code "album_bad" must be UPPER_SNAKE',
      'module albums: error code "album_bad" has status 99; use a 4xx/5xx status or null for Job-only codes',
      'module albums: error code "album_bad" has no title',
    ]);
  });

  test("a game may not register a code another owner has", () => {
    const game = validGame();
    const broken = {
      ...game,
      errors: [...(game.errors ?? []), { code: "INVALID_REQUEST", status: 400, title: "x", retryable: false }],
    };
    expect(problemsOf(() => collect(input([broken])))).toEqual([
      "game card-lab: error code INVALID_REQUEST is already registered by platform",
      "game card-lab: error code INVALID_REQUEST must start with CARD_LAB_",
    ]);
  });
});

describe("what modules build is validated too", () => {
  test("routes, job names, queues, error codes, schedules, trash order and config checkers", () => {
    const albums: HostModule = {
      module: defineModule({
        name: "albums",
        depends: [],
        build: () => ({
          routes: [{ method: ["GET", "HEAD"], url: "/api/games/:game_id/items", handler: async () => [] }],
          jobs: [
            { type: "export_album", queue: "default", errors: [] },
            {
              type: "albums.allocate",
              queue: "albums_partitioned",
              errors: ["NO_SUCH_CODE"],
              childTypes: ["albums.ghost"],
            },
            { type: "albums.export", kind: "OBJECT_ACTION", queue: "default", errors: [] },
          ],
          queues: [{ name: "default", workerConcurrency: 0 }],
          schedules: [
            { key: "Purge", name: "清理", scope: "GAME", cron: "@daily", job: { type: "albums.ghost", params: {} } },
            {
              key: "nightly_export",
              name: "每夜导出",
              scope: "GAME",
              cron: "0 3 * * *",
              job: { type: "albums.export", params: {} },
            },
          ],
          trashKinds: [
            {
              kind: "ALBUM",
              restoreAfter: ["ITEM", "SHARE"],
              list: async () => ({ entries: [], total: 0 }),
              order: async (_tx, _game, ids) => ids,
              restore: async () => null,
              purge: async () => {},
            },
          ],
          configCheckers: [
            { code: "ALBUM_X", check: async () => [] },
            { code: "ALBUM_X", check: async () => [] },
          ],
        }),
      }),
      packageName: "@erp4/mod-albums",
      packageDependencies: ["@erp4/platform"],
    };
    const items = itemsModule();
    const itemsWithCycle: HostModule = {
      ...items,
      module: {
        ...items.module,
        build: (ctx) => {
          const built = items.module.build(ctx);
          return { ...built, trashKinds: (built.trashKinds ?? []).map((t) => ({ ...t, restoreAfter: ["ALBUM"] })) };
        },
      },
    };
    const game = validGame();
    const withQueue = {
      ...game,
      jobs: game.jobs.map((j) => (j.type === "card_lab.card_stats" ? { ...j, queue: "jobs.compute" as const } : j)),
    };
    const collected = collect(input([withQueue], [itemsWithCycle, jobsModule(), albums]));
    expect(problemsOf(() => build(collected, { platform, settings: {} }))).toEqual([
      'routes: duplicate route "GET /api/games/:game_id/items"',
      'queues: duplicate queue "default"',
      "module albums: queue default: workerConcurrency must be a positive integer",
      "module albums: job type export_album must be named albums.<name>",
      "module albums: job type albums.allocate uses undeclared queue albums_partitioned",
      "module albums: job type albums.allocate: error code NO_SUCH_CODE is not registered",
      "module albums: job type albums.allocate: child type albums.ghost is not registered",
      'game card-lab job "card_lab.card_stats": uses undeclared queue jobs.compute',
      "module albums: schedule key Purge must be snake_case",
      "module albums: schedule Purge: cron must have five fields",
      "module albums: schedule Purge: job type albums.ghost is not registered",
      "module albums: schedule nightly_export: job type albums.export is an object action",
      "module albums: trash kind ALBUM restores after unknown kind SHARE",
      "trash: restoreAfter has a cycle among ALBUM, ITEM",
      'config checkers: duplicate config checker "ALBUM_X"',
      "module albums: config checker code ALBUM_X is not a registered error code",
      "module albums: config checker code ALBUM_X is not a registered error code",
    ]);
  });
});

describe("a game's error prefix and local studios", () => {
  test("the prefix may not equal the first segment of a platform error code", () => {
    // `game` → `GAME_`，与平台的 GAME_NOT_FOUND 同段；游戏自己的码本就以 `GAME_` 开头，所以只剩前缀这一条冲突。
    const clash: GameDeclaration = { ...validGame(), id: "game", jobs: [], schedules: [], errors: [] };
    expect(problemsOf(() => collect(input([clash])))).toContain(
      "game game: error code prefix GAME_ equals the first segment of platform error codes",
    );
    // 多段前缀不撞：`card-lab` → `CARD_LAB` 不等于任何码的首段。
    expect(() => collect(input())).not.toThrow();
  });

  const studio = {
    id: "atelier",
    title: "工作室",
    description: "说明",
    pages: [
      { id: "model", title: "造型" },
      { id: "motion_2", title: "动作" },
    ],
  };
  const withStudios = (studios?: GameDeclaration["studios"]) =>
    input([studios === undefined ? validGame() : { ...validGame(), studios }]);

  test("valid studios pass; a game without studios passes", () => {
    expect(() => collect(withStudios([studio]))).not.toThrow();
    expect(() => collect(withStudios())).not.toThrow();
  });

  test("studio and page ids: format, uniqueness (also across a studio's pages)", () => {
    const problems = problemsOf(() =>
      collect(
        withStudios([
          studio,
          { ...studio, title: "重名" },
          { ...studio, id: "Bad_Id", pages: [{ id: "-x", title: "页" }] },
          {
            ...studio,
            id: "dup-pages",
            pages: [
              { id: "a", title: "甲" },
              { id: "a", title: "乙" },
            ],
          },
        ]),
      ),
    );
    expect(problems).toEqual([
      'game card-lab: duplicate studio id "atelier"',
      "game card-lab studio \"Bad_Id\": id must be lowercase letters, digits, '-' or '_', starting with a letter or digit",
      "game card-lab studio \"Bad_Id\": page id \"-x\" must be lowercase letters, digits, '-' or '_', starting with a letter or digit",
      'game card-lab studio "dup-pages": duplicate page id "a"',
    ]);
  });

  test("a studio needs a title, a description and at least one page", () => {
    expect(problemsOf(() => collect(withStudios([{ ...studio, title: " ", description: "", pages: [] }])))).toEqual([
      'game card-lab studio "atelier": has no title',
      'game card-lab studio "atelier": has no description',
      'game card-lab studio "atelier": has no pages',
    ]);
  });
});

describe("exporter formerly and game upgrades (ADR-0043 §8)", () => {
  const withExporters = (...exporters: { format: string; formerly?: string[] }[]): GameDeclaration => ({
    ...validGame(),
    exporters: exporters.map((e) => ({
      title: "导出",
      description: "",
      export: () => ({ files: [] }),
      ...e,
    })),
  });
  const upgrade = (id: string, extra: object = {}) => ({
    id,
    revision: 1,
    title: "升级",
    run: async () => {},
    ...extra,
  });

  test("a valid formerly and valid upgrades assemble", () => {
    const game = {
      ...withExporters({ format: "card-lab.sheet", formerly: ["card-lab.table"] }),
      upgrades: [upgrade("fix_recipe"), upgrade("fix_slots")],
    } as GameDeclaration;
    expect(() => collect(input([game]))).not.toThrow();
  });

  test("a former name must be well formed, no longer declared and claimed once", () => {
    const game = withExporters(
      { format: "card-lab.sheet", formerly: ["Bad Name", "card-lab.other", "card-lab.old"] },
      { format: "card-lab.other" },
      { format: "card-lab.second", formerly: ["card-lab.old"] },
    );
    expect(problemsOf(() => collect(input([game])))).toEqual([
      'game card-lab exporter "card-lab.sheet": formerly "Bad Name" must be lower case segments separated by dots',
      'game card-lab exporter "card-lab.sheet": formerly "card-lab.other" is still declared',
      'game card-lab exporter "card-lab.second": formerly "card-lab.old" is also claimed by exporter "card-lab.sheet"',
    ]);
  });

  test.each([undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    "an upgrade rejects invalid revision %s",
    (revision) => {
      const game = { ...validGame(), upgrades: [upgrade("repair", { revision })] } as unknown as GameDeclaration;
      expect(problemsOf(() => collect(input([game])))).toContain(
        'game card-lab upgrade "repair": revision must be a positive safe integer',
      );
    },
  );

  test("an upgrade needs a snake_case id, a title and a function, and ids are unique", () => {
    const game = {
      ...validGame(),
      upgrades: [upgrade("Bad-Id"), upgrade("ok", { title: "" }), upgrade("run_x", { run: "no" }), upgrade("ok")],
    } as unknown as GameDeclaration;
    expect(problemsOf(() => collect(input([game])))).toEqual(
      expect.arrayContaining([
        'game card-lab upgrade "Bad-Id": id must be snake_case',
        'game card-lab upgrade "ok": has no title',
        'game card-lab upgrade "run_x": run must be a function',
        expect.stringContaining("duplicate upgrade id"),
      ]),
    );
  });
});

describe("game data of modules (ADR-0043 §8)", () => {
  const withGameData = (name: string, gameData: object[]): HostModule => ({
    module: defineModule({ name, depends: [], build: () => ({ gameData }) as never }),
    packageName: `@erp4/mod-${name}`,
    packageDependencies: ["@erp4/platform"],
  });
  const data = (owner: string, after: string[] = []) => ({
    owner,
    after,
    inventory: async () => ({ rows: 0, objects: 0, bytes: 0, cost: null }),
    purge: async () => {},
  });

  test("a module may only register game data under its own name", () => {
    const collected = collect(
      input([validGame()], [itemsModule(), jobsModule(), withGameData("probe", [data("items")])]),
    );
    expect(problemsOf(() => build(collected, { platform, settings: {} }))).toEqual(
      expect.arrayContaining([expect.stringContaining("probe")]),
    );
  });

  test("purge orders that name an unknown owner, or loop, are reported at assembly", () => {
    const collected = collect(
      input([validGame()], [itemsModule(), jobsModule(), withGameData("probe", [data("probe", ["ghost"])])]),
    );
    expect(problemsOf(() => build(collected, { platform, settings: {} }))).toEqual(
      expect.arrayContaining([expect.stringContaining("unknown owner ghost")]),
    );
  });
});

test("MATCHED batches require the output product to opt into grading", () => {
  const base = validGame();
  const game: GameDeclaration = {
    ...base,
    products: base.products.map((p) => ({ ...p, default_grades: [] })),
    jobs: [
      cardDraw,
      {
        type: "card_lab.card_matched",
        title: "筛选批量",
        description: "筛选",
        kind: "BATCH",
        entry_type: cardDraw.type,
        select: "MATCHED",
        params: z.strictObject({}),
        plan: () => [{ count: 1 }],
      },
    ],
    presets: [],
    allocators: [],
    exporters: [],
  };
  const problems = problemsOf(() => assemble(input([game]), { platform, settings: {} }));
  expect(problems).toContain(
    'game card-lab job "card_lab.card_matched": MATCHED batch requires grading for product "card"',
  );
});
