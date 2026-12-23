// 生产表单的选件弹窗（ADR-0033）：产品有档位阶梯时可按档位筛选、每件带档位标签；不分级的产品（阶梯来源 NONE）两者都不显示
// （ADR-0034 §2）。
import { fireEvent, screen, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { page } from "./fixtures.ts";
import { CARD_LADDER, CARD_ROWS, EMPTY_LADDER } from "./item-fixtures.ts";
import { CARD_LAB_JOB_TYPES } from "./job-fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

let ladder = CARD_LADDER as typeof CARD_LADDER | ReturnType<typeof EMPTY_LADDER>;

beforeEach(() => {
  ladder = CARD_LADDER;
  server.use(
    http.get("/api/games/card-lab/job-types", () => HttpResponse.json(CARD_LAB_JOB_TYPES)),
    http.get("/api/games/card-lab/presets", () => HttpResponse.json(page([]))),
    http.get("/api/games/card-lab/grade-ladders/:productId", () => HttpResponse.json(ladder)),
    http.post(/\/api\/games\/card-lab\/items:search$/, () => HttpResponse.json({ ...page(CARD_ROWS), page_size: 24 })),
  );
});

async function openPicker() {
  renderApp("/games/card-lab/production/new?type=%22card_lab.combo_make%22");
  fireEvent.click(await screen.findByRole("button", { name: /主卡/ }));
  const dialog = within((await screen.findAllByRole("dialog")).at(-1) as HTMLElement);
  await dialog.findByRole("region", { name: "可选的件" });
  return dialog;
}

test("a graded product offers the grade filter and tags each item with its grade", async () => {
  const dialog = await openPicker();
  expect(dialog.getByRole("combobox", { name: "按档位筛选" })).toBeDefined();
  expect(dialog.getAllByText("挑战").length).toBeGreaterThan(0);
});

test("a product without a grade ladder shows neither the grade filter nor grade tags", async () => {
  ladder = EMPTY_LADDER("card");
  const dialog = await openPicker();
  expect(dialog.queryByRole("combobox", { name: "按档位筛选" })).toBeNull();
  expect(dialog.queryByText("未分级")).toBeNull();
  expect(dialog.queryByText("挑战")).toBeNull();
});
