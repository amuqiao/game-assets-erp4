// 建模镜像标签核对：配置检查按镜像分组报告，受理时同样比对并如实拒绝。
import type { Tx } from "@erp4/platform";
import type { GameDeclaration, ModelBuilderDeclaration } from "@erp4/sdk";
import { expect, test, vi } from "vitest";
import { admitBuild } from "../../application/model-build.ts";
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

function checker(games: GameDeclaration[], blender?: ReturnType<typeof executor>, bake?: ReturnType<typeof executor>) {
  return builderImageChecker({ registry: { games }, blender, bake });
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

test("admission refuses every mismatch and reports Docker failure as is", async () => {
  const b = builder("coach", sha("c"));
  const ok = executor(imageId, found(sha("c")));
  expect(await admitBuild(ok, "lab", b, {})).toMatchObject({ image_id: imageId, source_sha256: sha("c") });
  for (const [inspection, detail] of [
    [found(sha("d")), new RegExp(`${imageId}.*${sha("d")}.*${sha("c")}`)],
    [found(), /缺少源码摘要标签/],
    [{ state: "missing" }, /不存在/],
    [{ state: "unavailable" }, /Docker 不可用/],
  ] as [ImageInspection, RegExp][])
    await expect(admitBuild(executor(imageId, inspection), "lab", b, {})).rejects.toMatchObject({
      code: "PRODUCTION_BUILDER_IMAGE_INVALID",
      detail: expect.stringMatching(detail),
    });
  await expect(admitBuild(undefined, "lab", b, {})).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
});
