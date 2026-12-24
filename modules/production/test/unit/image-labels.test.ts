// 建模镜像标签核对：配置检查按镜像分组报告，执行时同样比对并如实拒绝。
import type { Tx } from "@erp4/platform";
import type { GameDeclaration, ModelBuilderDeclaration } from "@erp4/sdk";
import { expect, test, vi } from "vitest";
import { freezeBuild, inspectBuildImage } from "../../application/model-build.ts";
import type { BlenderExecutor } from "../../application/ports.ts";
import type { ImageInspection } from "../../domain/image-labels.ts";
import { builderImageChecker } from "../../interface/config-checker.ts";

const imageId = `sha256:${"a".repeat(64)}`;
const bakeId = `sha256:${"b".repeat(64)}`;
const sha = (c: string) => c.repeat(64);
const tx = {} as Tx;

const builder = (id: string, source: string, bake = false): ModelBuilderDeclaration => ({
  id,
  version: 1,
  source_sha256: source,
  params: () => ({}),
  ...(bake ? { bake: { operation: "LABEL", modelAttributes: () => ({ name: "n", origin: "o", license: "l" }) } } : {}),
});
function game(id: string, ...jobs: [string, ModelBuilderDeclaration][]): GameDeclaration {
  return { id, jobs: jobs.map(([type, model_builder]) => ({ type, model_builder })) } as unknown as GameDeclaration;
}
const found = (source?: string): ImageInspection => ({
  state: "found",
  labels: source === undefined ? {} : { "erp4.source_sha256": source },
});
const executor = (id: string, inspection: ImageInspection) => ({
  imageId: id,
  run: vi.fn(),
  inspect: vi.fn(async () => inspection),
});

function checker(
  games: GameDeclaration[],
  blender?: ReturnType<typeof executor>,
  bake?: ReturnType<typeof executor>,
  builders?: ReadonlyMap<string, BlenderExecutor>,
) {
  return builderImageChecker({ registry: { games }, blender, bake, builders });
}
const coach = game("lab", ["lab.coach", builder("coach", sha("c"))]);

test("a matching label reports nothing", async () => {
  const blender = executor(imageId, found(sha("c")));
  expect(await checker([coach], blender).check(tx, "lab")).toEqual([]);
  expect(blender.inspect).toHaveBeenCalledWith(imageId);
});

test("each failure is reported on its own with the image, expected and actual values", async () => {
  const cases: [ImageInspection, RegExp][] = [
    [found(sha("d")), new RegExp(`${sha("d")}.*${sha("c")}`)],
    [found(), /没有 erp4\.source_sha256 标签/],
    [{ state: "missing" }, /不存在/],
    [{ state: "unavailable" }, /Docker 不可用/],
  ];
  for (const [inspection, detail] of cases) {
    const issues = await checker([coach], executor(imageId, inspection)).check(tx, "lab");
    expect(issues).toHaveLength(1);
    expect(issues[0]?.detail).toMatch(detail);
    expect(issues[0]?.detail).toContain(imageId);
    expect(issues[0]?.object).toEqual({ kind: "JOB_TYPE", id: "lab.coach", name: "lab.coach" });
  }
});

test("two builders of the same source share one image without conflict", async () => {
  const twin = game("lab", ["lab.coach", builder("coach", sha("c"))], ["lab.van", builder("van", sha("c"))]);
  expect(await checker([twin], executor(imageId, found(sha("c")))).check(tx, "lab")).toEqual([]);
});

test("one image with different sources is a structural conflict, for every game involved", async () => {
  const other = game("lab2", ["lab2.van", builder("van", sha("e"))]);
  const blender = executor(imageId, found(sha("c")));
  for (const id of ["lab", "lab2"]) {
    const issues = await checker([coach, other], blender).check(tx, id);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.title).toMatch(/多个不同的源码摘要/);
  }
  expect(blender.inspect).not.toHaveBeenCalled();
});

test("bake builders use the bake image and are checked separately", async () => {
  const title = game("lab", ["lab.coach", builder("coach", sha("c"))], ["lab.title", builder("title", sha("f"), true)]);
  const issues = await checker([title], executor(imageId, found(sha("c"))), executor(bakeId, found(sha("0")))).check(
    tx,
    "lab",
  );
  expect(issues).toHaveLength(1);
  expect(issues[0]?.detail).toContain(bakeId);
});

test("an unconfigured image, or a game without builders, is not inspected or reported", async () => {
  const bake = executor(bakeId, found());
  expect(await checker([coach], undefined, bake).check(tx, "lab")).toEqual([]);
  expect(await checker([game("empty")], executor(imageId, found())).check(tx, "empty")).toEqual([]);
  expect(bake.inspect).not.toHaveBeenCalled();
});

test("execution refuses every mismatch and reports Docker failure as retryable", async () => {
  const b = builder("coach", sha("c"));
  const ok = executor(imageId, found(sha("c")));
  expect(freezeBuild(ok, "lab", b, {})).toMatchObject({ image_id: imageId, source_sha256: sha("c") });
  expect(ok.inspect).not.toHaveBeenCalled();
  await inspectBuildImage(ok, b, new AbortController().signal);
  for (const [inspection, detail] of [
    [found(sha("d")), new RegExp(`${imageId}.*${sha("d")}.*${sha("c")}`)],
    [found(), /缺少源码摘要标签/],
    [{ state: "missing" }, /不存在/],
    [{ state: "unavailable" }, /Docker 不可用/],
  ] as [ImageInspection, RegExp][])
    await expect(
      inspectBuildImage(executor(imageId, inspection), b, new AbortController().signal),
    ).rejects.toMatchObject({
      code: inspection.state === "unavailable" ? "PRODUCTION_BUILDER_UNAVAILABLE" : "PRODUCTION_BUILDER_IMAGE_INVALID",
      detail: expect.stringMatching(detail),
    });
  expect(() => freezeBuild(undefined, "lab", b, {})).toThrow(expect.objectContaining({ code: "VALIDATION_FAILED" }));
});

test("series builders select each source independently of ordinary and title images", async () => {
  const first = {
    ...builder("fleet", sha("d")),
    series: {
      operations: ["DRIVE", "PORTRAIT"],
      modelAttributes: () => ({ name: "甲", origin: "test", license: "test" }),
    },
  };
  const second = {
    ...builder("frames", sha("e")),
    series: {
      operations: ["DRIVE", "PORTRAIT"],
      modelAttributes: () => ({ name: "甲", origin: "test", license: "test" }),
    },
  };
  const source = game(
    "lab",
    ["lab.fleet", first],
    ["lab.frames", second],
    ["lab.coach", builder("coach", sha("c"))],
    ["lab.title", builder("title", sha("f"), true)],
  );
  const fleet = executor(imageId, found(sha("d")));
  const frame = executor(bakeId, found(sha("e")));
  const ordinary = executor(imageId, found(sha("c")));
  const title = executor(bakeId, found(sha("f")));
  expect(
    await checker(
      [source],
      ordinary,
      title,
      new Map([
        [sha("d"), fleet],
        [sha("e"), frame],
      ]),
    ).check(tx, "lab"),
  ).toEqual([]);
  expect(fleet.inspect).toHaveBeenCalledOnce();
  expect(frame.inspect).toHaveBeenCalledOnce();
  expect(ordinary.inspect).toHaveBeenCalledOnce();
  expect(title.inspect).toHaveBeenCalledOnce();
});

test("missing series image is explicit and never borrows an ordinary or bake executor", async () => {
  const source = game("lab", [
    "lab.fleet",
    {
      ...builder("fleet", sha("d")),
      series: {
        operations: ["DRIVE", "PORTRAIT"],
        modelAttributes: () => ({ name: "甲", origin: "test", license: "test" }),
      },
    },
  ]);
  const ordinary = executor(imageId, found(sha("d")));
  const bake = executor(bakeId, found(sha("d")));
  const issues = await checker([source], ordinary, bake, new Map()).check(tx, "lab");
  expect(issues).toEqual([
    expect.objectContaining({
      title: "未配置成套制作镜像",
      detail: expect.stringContaining(sha("d")),
      object: { kind: "JOB_TYPE", id: "lab.fleet", name: "lab.fleet" },
    }),
  ]);
  expect(ordinary.inspect).not.toHaveBeenCalled();
  expect(bake.inspect).not.toHaveBeenCalled();
});

test("one shared series source is checked once and a wrong label reports its own job", async () => {
  const series = {
    ...builder("fleet", sha("d")),
    series: {
      operations: ["DRIVE", "PORTRAIT"],
      modelAttributes: () => ({ name: "甲", origin: "test", license: "test" }),
    },
  };
  const source = game("lab", ["lab.tour", series], ["lab.swift", series]);
  const image = executor(imageId, found(sha("e")));
  const issues = await checker([source], undefined, undefined, new Map([[sha("d"), image]])).check(tx, "lab");
  expect(issues).toHaveLength(1);
  expect(issues[0]?.detail).toContain(sha("d"));
  expect(issues[0]?.detail).toContain(sha("e"));
  expect(image.inspect).toHaveBeenCalledOnce();
  expect(await checker([source], undefined, undefined, new Map([[sha("d"), image]])).check(tx, "other")).toEqual([]);
});
