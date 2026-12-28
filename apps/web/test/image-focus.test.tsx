import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  fitFocus,
  focusCoverage,
  focusDeclaration,
  focusJob,
  initialFocus,
  validFocus,
} from "../src/pages/items/image-focus.ts";
import { FocusCanvas } from "../src/pages/items/image-focus-canvas.tsx";
import { ImageFocusAction } from "../src/pages/items/image-focus-editor.tsx";
import { JOB_TYPES } from "./fixtures.ts";
import { COMBO_ITEM } from "./item-fixtures.ts";

vi.mock("../src/pages/items/image-regenerate.tsx", () => ({ ImageRegenerate: () => null }));

const api = vi.hoisted(() => ({ jobs: [] as unknown[], submit: vi.fn(), pending: false }));
vi.mock("../src/api/queries/games.ts", () => ({
  useJobTypes: () => ({ data: { items: api.jobs }, isPending: false, isError: false }),
}));
vi.mock("../src/api/queries/jobs.ts", () => ({
  useSubmitJob: () => ({ mutate: api.submit, isPending: api.pending, isError: false }),
}));
const declaration = {
  source: "derived_from_picture",
  match: { target_slot: "home.illustration", frames: 1, alpha: false },
  anchors: ["focus_min", "focus_max"],
  initial: [0.13, 0.17, 0.87, 0.67],
  guide: [0.15, 0.19, 0.85, 0.65],
  generateType: "example.picture_generate",
  samples: Array.from({ length: 22 }, (_, i) => ({
    title: `样本 ${i + 1}`,
    width: 390,
    height: 844,
    top: 95,
    bottom: 650,
  })),
  views: [
    { title: "标准屏", width: 390, height: 844, top: 95, bottom: 650 },
    { title: "长屏", width: 390, height: 975, top: 95, bottom: 781 },
  ],
};
const first = JOB_TYPES.items[0];
if (!first) throw Error("Missing job fixture");
const job = {
  ...first,
  type: "example.picture_focus",
  product_ids: ["picture"],
  inputs: [{ role: declaration.source, product_id: "picture" }],
  params_schema: { type: "object", properties: { left: { type: "integer", "x-image-focus": declaration } } },
};
const item = {
  ...COMBO_ITEM,
  id: "image-1",
  product_id: "picture",
  media_type: "image/png",
  attributes: { width: 1024, height: 2048, target_slot: "home.illustration", frames: 1, alpha: false },
  deleted_at: null,
};
function loaded() {
  const img = screen.getByAltText("取景原图");
  Object.defineProperties(img, {
    naturalWidth: { configurable: true, value: 1024 },
    naturalHeight: { configurable: true, value: 2048 },
  });
  fireEvent.load(img);
}
beforeEach(() => {
  api.jobs = [job];
  api.submit.mockReset();
  api.pending = false;
});

test("focus declaration is product-bound, data-driven and rejects malformed views", () => {
  expect(focusJob([job], item)?.job.type).toBe(job.type);
  for (const change of [
    { product_id: "other" },
    { deleted_at: "2026-12-20" },
    { media_type: "audio/wav" },
    { attributes: { ...item.attributes, target_slot: "home.bus" } },
  ])
    expect(focusJob([job], { ...item, ...change })).toBeNull();
  expect(() =>
    focusDeclaration({
      ...job,
      params_schema: {
        properties: {
          left: { "x-image-focus": { ...declaration, views: [{ ...declaration.views[0], bottom: 2000 }] } },
        },
      },
    }),
  ).toThrow("声明无效");
  expect(() => focusJob([job, job], item)).toThrow("多个取景任务");
});

test("focus restores exact saved anchors and rejects partial, duplicate or inverted anchors", () => {
  const config = focusDeclaration(job);
  if (!config) throw Error("Missing declaration");
  expect(initialFocus(item, config, 1024, 2048)).toEqual({ box: [133, 348, 891, 1372], saved: false });
  const restore = (anchors: string[]) =>
    initialFocus({ ...item, attributes: { ...item.attributes, anchors } }, config, 1024, 2048);
  expect(restore(["focus_min@0.1,0.2", "focus_max@0.8,0.7"])).toEqual({ box: [102, 410, 819, 1434], saved: true });
  for (const anchors of [
    ["focus_min@0.1,0.2"],
    ["focus_min@0.1,0.2", "focus_min@0.2,0.3", "focus_max@0.8,0.7"],
    ["focus_min@0.9,0.2", "focus_max@0.8,0.7"],
  ])
    expect(() => restore(anchors)).toThrow();
  expect(validFocus([0, 0, 1025, 2000], 1024, 2048)).toBe(false);
});

test("view fit keeps focus inside safe vertical bounds and exposes insufficient scenery", () => {
  for (const view of declaration.views) {
    const box = [134, 350, 890, 1374] as const,
      fit = fitFocus(1024, 2048, box, view),
      scale = fit.width / 1024;
    expect(fit.x + box[0] * scale).toBeGreaterThanOrEqual(-1e-9);
    expect(fit.x + box[2] * scale).toBeLessThanOrEqual(view.width + 1e-9);
    expect(fit.y + box[1] * scale).toBeGreaterThanOrEqual(view.top - 1e-9);
    expect(fit.y + box[3] * scale).toBeLessThanOrEqual(view.bottom + 1e-9);
    expect(fit.gap).toBe(false);
  }
  expect(
    fitFocus(
      1024,
      1536,
      [0, 0, 1024, 1536],
      declaration.views[0] ??
        (() => {
          throw Error("Missing view");
        })(),
    ).gap,
  ).toBe(true);
});

test("editor loads previews, blocks invalid coordinates and saves a derived image through the declared job", () => {
  render(<ImageFocusAction gameId="example" item={item} />);
  fireEvent.click(screen.getByRole("button", { name: "取景预览" }));
  expect(screen.getByText("尚未标注，当前使用构图参考框")).toBeDefined();
  const save = screen.getByRole("button", { name: "保存为新件" });
  expect(save.hasAttribute("disabled")).toBe(true);
  loaded();
  expect(save.hasAttribute("disabled")).toBe(false);
  expect(screen.getByRole("img", { name: "长屏取景" })).toBeDefined();
  fireEvent.change(screen.getByLabelText("主体框左边"), { target: { value: "950" } });
  fireEvent.blur(screen.getByLabelText("主体框左边"));
  expect(save.hasAttribute("disabled")).toBe(true);
  expect(screen.queryByRole("img", { name: "长屏取景" })).toBeNull();
  fireEvent.change(screen.getByLabelText("主体框左边"), { target: { value: "140" } });
  fireEvent.blur(screen.getByLabelText("主体框左边"));
  fireEvent.click(save);
  expect(api.submit).toHaveBeenCalledTimes(1);
  const [request, callbacks] =
    api.submit.mock.calls[0] ??
    (() => {
      throw Error("Missing request");
    })();
  expect(request).toMatchObject({
    submission: {
      type: "example.picture_focus",
      params: { derived_from_picture: ["image-1"], left: 140, top: 348, right: 891, bottom: 1372 },
    },
    key: expect.any(String),
  });
  act(() => callbacks.onSuccess({ id: "saved-job" }));
  expect(screen.getByRole("link", { name: "查看任务进度与产出" }).getAttribute("href")).toContain("saved-job");
  expect(save.hasAttribute("disabled")).toBe(true);
});

test("switching items resets unsaved coordinates and refuses an image-size mismatch", () => {
  const view = render(<ImageFocusAction gameId="example" item={item} />);
  fireEvent.click(screen.getByRole("button", { name: "取景预览" }));
  loaded();
  fireEvent.change(screen.getByLabelText("主体框左边"), { target: { value: "180" } });
  view.rerender(<ImageFocusAction gameId="example" item={{ ...item, id: "image-2" }} />);
  expect((screen.getByLabelText("主体框左边") as HTMLInputElement).value).toBe("133");
  const img = screen.getByAltText("取景原图");
  Object.defineProperties(img, {
    naturalWidth: { configurable: true, value: 512 },
    naturalHeight: { configurable: true, value: 2048 },
  });
  fireEvent.load(img);
  expect(screen.getByText("原图尺寸与登记不符，请核对素材")).toBeDefined();
  expect(screen.getByRole("button", { name: "保存为新件" }).hasAttribute("disabled")).toBe(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("pointer move clamps the original box and a corner keeps positive dimensions", () => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  Object.defineProperty(SVGElement.prototype, "setPointerCapture", { configurable: true, value: vi.fn() });
  vi.spyOn(SVGElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    width: 512,
    height: 1024,
    right: 512,
    bottom: 1024,
    toJSON: () => ({}),
  });
  const onChange = vi.fn();
  const view = render(
    <FocusCanvas
      src="/image.png"
      width={1024}
      height={2048}
      box={[134, 350, 890, 1374]}
      onChange={onChange}
      onLoaded={() => {}}
      onError={() => {}}
      disabled={false}
    />,
  );
  const svg = screen.getByRole("img", { name: "主体框，可拖动边角或使用下方数字调整" });
  const rects = svg.querySelectorAll("rect");
  fireEvent.pointerDown(rects[0] as Element, { button: 0, clientX: 100, clientY: 200 });
  fireEvent.pointerMove(svg, { clientX: 1000, clientY: -200 });
  expect(onChange).toHaveBeenLastCalledWith([268, 0, 1024, 1024]);
  fireEvent.pointerUp(svg);
  fireEvent.pointerDown(rects[1] as Element, { button: 0, clientX: 67, clientY: 175 });
  fireEvent.pointerMove(svg, { clientX: 1000, clientY: 1000 });
  expect(onChange).toHaveBeenLastCalledWith([889, 1373, 890, 1374]);
  fireEvent.pointerCancel(svg);
  onChange.mockClear();
  fireEvent.pointerMove(svg, { clientX: 1, clientY: 1 });
  expect(onChange).not.toHaveBeenCalled();
  view.unmount();
});

test("saving the same coordinates retries the same idempotency key and closing discards draft", () => {
  render(<ImageFocusAction gameId="example" item={item} />);
  fireEvent.click(screen.getByRole("button", { name: "取景预览" }));
  loaded();
  fireEvent.click(screen.getByRole("button", { name: "保存为新件" }));
  fireEvent.click(screen.getByRole("button", { name: "保存为新件" }));
  expect(api.submit.mock.calls[0]?.[0].key).toBe(api.submit.mock.calls[1]?.[0].key);
  fireEvent.change(screen.getByLabelText("主体框左边"), { target: { value: "170" } });
  fireEvent.click(screen.getByRole("button", { name: "保存为新件" }));
  expect(api.submit.mock.calls[2]?.[0].key).not.toBe(api.submit.mock.calls[1]?.[0].key);
  fireEvent.click(screen.getByRole("button", { name: /^关\s*闭$/ }));
  fireEvent.click(screen.getByRole("button", { name: "取景预览" }));
  expect((screen.getByLabelText("主体框左边") as HTMLInputElement).value).toBe("133");
});

test("coverage checks every declared screen and excludes invalid coordinates", () => {
  const full = focusCoverage(1024, 2048, [134, 350, 890, 1374], declaration.samples);
  expect(full).toEqual({ total: 22, covered: 22, gaps: [] });
  const gap = { title: "超长屏", width: 390, height: 1400, top: 95, bottom: 1200 };
  expect(focusCoverage(1024, 2048, [134, 350, 890, 1374], [...declaration.samples, gap])).toEqual({
    total: 23,
    covered: 22,
    gaps: ["超长屏"],
  });
  expect(() => focusCoverage(1024, 2048, [134, 350, 10, 1374], declaration.samples)).toThrow();
});

test("editor toggles reference lines without changing the selected box and clears stale coverage", () => {
  render(<ImageFocusAction gameId="example" item={item} />);
  fireEvent.click(screen.getByRole("button", { name: "取景预览" }));
  expect(screen.getByRole("status").textContent).toContain("图片加载完成");
  loaded();
  expect(screen.getByRole("status").textContent).toContain("22 种屏幕中 22 种可直接铺满");
  expect(screen.getByLabelText("推荐构图范围").getAttribute("pointer-events")).toBe("none");
  const left = (screen.getByLabelText("主体框左边") as HTMLInputElement).value;
  fireEvent.click(screen.getByRole("checkbox", { name: "显示推荐构图范围" }));
  expect(screen.queryByLabelText("推荐构图范围")).toBeNull();
  expect((screen.getByLabelText("主体框左边") as HTMLInputElement).value).toBe(left);
  fireEvent.change(screen.getByLabelText("主体框左边"), { target: { value: "999" } });
  fireEvent.blur(screen.getByLabelText("主体框左边"));
  expect(screen.getByRole("status").textContent).not.toContain("22 种屏幕");
  expect(screen.queryByRole("img", { name: "长屏取景" })).toBeNull();
});

test("declaration rejects invalid guides, samples and generation targets", () => {
  for (const changed of [
    { guide: [0.1, 0.2, 0.8, 0.6] },
    { guide: [0.15, 0.7, 0.85, 0.65] },
    { samples: [] },
    { samples: [...declaration.samples, declaration.samples[0]] },
    { samples: [{ title: "bad", width: 390, height: 844, top: 95, bottom: 900 }] },
    { generateType: "" },
    { generateType: "../../somewhere" },
  ])
    expect(() =>
      focusDeclaration({
        ...job,
        params_schema: { properties: { left: { "x-image-focus": { ...declaration, ...changed } } } },
      }),
    ).toThrow("声明无效");
});

test("coverage disclosure names exposed screens and recomputes after changing the frame", () => {
  const samples = declaration.samples.map((view, i) => (i < 6 ? { ...view, height: 1400, bottom: 1200 } : view));
  api.jobs = [{ ...job, params_schema: { properties: { left: { "x-image-focus": { ...declaration, samples } } } } }];
  render(<ImageFocusAction gameId="example" item={item} />);
  fireEvent.click(screen.getByRole("button", { name: "取景预览" }));
  loaded();
  expect(screen.getByRole("status").textContent).toContain("22 种屏幕中 16 种可直接铺满");
  const disclosure = screen.getByText("查看 6 种需补边的屏幕");
  expect(disclosure.closest("details")?.hasAttribute("open")).toBe(false);
  fireEvent.click(disclosure);
  expect(disclosure.closest("details")?.hasAttribute("open")).toBe(true);
  expect(screen.getByRole("status").textContent).toContain("样本 6");
  fireEvent.change(screen.getByLabelText("主体框右边"), { target: { value: "600" } });
  fireEvent.blur(screen.getByLabelText("主体框右边"));
  expect(screen.getByRole("status").textContent).toContain("22 种屏幕中 22 种可直接铺满");
  expect(screen.queryByText("查看 6 种需补边的屏幕")).toBeNull();
});

test("unmarked coverage is an estimate until a person adjusts the box", () => {
  render(<ImageFocusAction gameId="example" item={item} />);
  fireEvent.click(screen.getByRole("button", { name: "取景预览" }));
  loaded();
  expect(screen.getByRole("status").textContent).toContain("参考框估算");
  const originalLeft = (screen.getByLabelText("主体框左边") as HTMLInputElement).value;
  expect(screen.getByText("请先框住完整画作和整车。统计仅针对框内，框外内容可能被裁切。")).toBeDefined();
  expect(screen.queryByText("主体完整 · 铺满")).toBeNull();
  const guide = screen.getByLabelText("推荐构图范围");
  expect(guide.getAttribute("pointer-events")).toBe("none");
  expect(guide.querySelectorAll("rect")).toHaveLength(2);
  fireEvent.click(screen.getByRole("checkbox", { name: "显示推荐构图范围" }));
  expect(screen.getByRole("status").textContent).toContain("参考框估算");
  fireEvent.change(screen.getByLabelText("主体框左边"), { target: { value: "140" } });
  fireEvent.blur(screen.getByLabelText("主体框左边"));
  expect(screen.getByText("已调整主体框，请核对画作和整车")).toBeDefined();
  expect(screen.getByRole("status").textContent).toContain("当前选框");
  expect(screen.getByRole("status").textContent).not.toContain("参考框估算");
  fireEvent.change(screen.getByLabelText("主体框左边"), { target: { value: originalLeft } });
  fireEvent.blur(screen.getByLabelText("主体框左边"));
  expect(screen.getByRole("status").textContent).toContain("参考框估算");
});
