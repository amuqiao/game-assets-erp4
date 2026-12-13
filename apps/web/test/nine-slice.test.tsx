// 界面图的九宫格边距预览（ADR-0042 §12，2b 块 8）：读产品声明的四个边距属性；几个尺寸下用 CSS `border-image` 画；
// 边距缺失或把图切没时显式说明，不静默当作没有。图的自然尺寸从图本身量，jsdom 不加载图片，这里替换 `Image`。
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { NineSlicePreview, previewSizes } from "../src/components/content/nine-slice-preview.tsx";
import { nineSliceOf } from "../src/lib/nine-slice.ts";

const MARGINS = { top: 4, right: 6, bottom: 4, left: 6 };

beforeEach(() => {
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 48;
      naturalHeight = 32;
      onload: (() => void) | null = null;
      set src(_: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

test("each size is drawn with border-image slices equal to the margins", async () => {
  render(<NineSlicePreview src="/x.png" margins={MARGINS} alt="面板" />);
  const group = within(await screen.findByRole("group", { name: "九宫格预览" }));
  const sizes = previewSizes({ width: 48, height: 32 }, MARGINS);
  expect(group.getAllByRole("img")).toHaveLength(sizes.length);
  const box = group.getByRole("img", { name: "面板 96×64" });
  // jsdom folds the equal pairs of the shorthand (4 6 4 6 → 4 6).
  expect(box.style.borderImage).toMatch(/^url\("\/x\.png"\) 4 6 fill/);
  expect(box.style.width).toBe("96px");
  // Every size is wide and tall enough to hold the corners.
  for (const size of sizes) {
    expect(size.width).toBeGreaterThan(MARGINS.left + MARGINS.right);
    expect(size.height).toBeGreaterThan(MARGINS.top + MARGINS.bottom);
  }
});

test("margins that cut the image away are said so", async () => {
  render(<NineSlicePreview src="/x.png" margins={{ top: 4, right: 30, bottom: 4, left: 30 }} alt="面板" />);
  expect(await screen.findByText(/已把图（48×32）切没了/)).toBeDefined();
});

test("nineSliceOf reads the declared attributes; a bad value is reported, not skipped", () => {
  const product = {
    media: { nine_slice: { top: "t", right: "r", bottom: "b", left: "l" } },
  } as unknown as Parameters<typeof nineSliceOf>[0];
  expect(nineSliceOf(product, { t: 4, r: 6, b: 4, l: 6 })).toEqual({ kind: "margins", margins: MARGINS });
  expect(nineSliceOf(product, { t: 4, r: 6, b: 4 })).toEqual({ kind: "invalid", attribute: "l" });
  expect(nineSliceOf(product, { t: 4, r: 6.5, b: 4, l: 6 })).toEqual({ kind: "invalid", attribute: "r" });
  expect(nineSliceOf({ media: { nine_slice: null } } as never, {})).toEqual({ kind: "none" });
});
