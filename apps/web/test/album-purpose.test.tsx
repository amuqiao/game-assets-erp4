import type { components } from "@erp4/api-types";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, expect, test } from "vitest";
import { ALBUM_ID, albumCells, albumHead } from "./album-fixtures.ts";
import { page } from "./fixtures.ts";
import { CARD, COMBO } from "./item-fixtures.ts";
import { server } from "./msw.ts";
import { renderApp } from "./render.tsx";

type Exporter = components["schemas"]["Exporter"];
const LIST = "/api/games/card-lab/albums";
const contract = {
  id: "art",
  version: 2,
  digest: "a".repeat(64),
  slots: [
    {
      name: "vehicle",
      optional: false,
      product_id: "card",
      outputs: [
        { role: "drive", key: "vehicle.drive", product_id: "card", spec: { width: 64, height: 64 } },
        { role: "portrait", key: "vehicle.portrait", product_id: "card", spec: { width: 256, height: 256 } },
      ],
    },
    {
      name: "vehicle.blue",
      optional: false,
      product_id: "card",
      outputs: [
        { role: "drive", key: "blue.drive", product_id: "card", spec: { width: 72 } },
        { role: "portrait", key: "vehicle.portrait", product_id: "card", spec: { width: 256, height: 256 } },
      ],
    },
  ],
};
const exporters: Exporter[] = [
  { format: "archive", title: "整理原件", description: "归档", origin: "PLATFORM", album_kind: "GENERAL" },
  {
    format: "campaign.play",
    title: "运行包",
    description: "正式关卡",
    origin: "GAME",
    album_kind: "LEVELS",
    products: ["card"],
    release_formats: ["campaign.play", "campaign.print"],
  },
  {
    format: "campaign.print",
    title: "打印版",
    description: "只导出",
    origin: "GAME",
    album_kind: null,
    products: ["card"],
    release_formats: ["campaign.play", "campaign.print"],
  },
  {
    format: "images",
    title: "美术交付",
    description: "素材",
    origin: "PLATFORM",
    album_kind: "ASSETS",
    contracts: [contract],
  },
];
const sent: unknown[] = [];
beforeEach(() => {
  sent.length = 0;
  server.use(
    http.get(`${LIST}/${ALBUM_ID}`, () => HttpResponse.json(albumHead(1), { headers: { ETag: '"r"' } })),
    http.get(`${LIST}/${ALBUM_ID}/cells`, () => HttpResponse.json(albumCells(albumHead(1)))),
    http.get(LIST, () => HttpResponse.json(page([]))),
    http.get("/api/games/:gameId/exporters", () => HttpResponse.json(page(exporters))),
    http.post(LIST, async ({ request }) => {
      sent.push(await request.json());
      return HttpResponse.json(albumHead(1), { status: 201 });
    }),
  );
});
async function open() {
  renderApp("/games/card-lab/albums");
  fireEvent.click((await screen.findAllByRole("button", { name: "新建册" }))[0]!);
  const dialog = within(await screen.findByRole("dialog"));
  await waitFor(() => expect(dialog.getByRole("button", { name: /新\s*建/ })).toHaveProperty("disabled", false));
  return dialog;
}
async function choose(label: string, text: string) {
  fireEvent.mouseDown(screen.getByRole("combobox", { name: label }));
  fireEvent.click(await screen.findByText(text, { selector: ".ant-select-item-option-content" }));
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: label }).getAttribute("aria-expanded")).toBe("false"),
  );
}

test("creation starts with an explicit purpose and lists only declared album entry points", async () => {
  const dialog = await open();
  expect(dialog.queryByRole("spinbutton")).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: /新\s*建/ }));
  expect(await dialog.findByText("请选择册用途")).toBeDefined();
  expect(sent).toEqual([]);
  await choose("册用途", "关卡册");
  expect(dialog.getByText(/运行包.*打印版/)).toBeDefined();
  expect(dialog.queryByRole("combobox", { name: "交付方式" })).toBeNull();
});

test("level albums submit named phases with independent counts", async () => {
  const dialog = await open();
  fireEvent.change(dialog.getByRole("textbox", { name: "名称" }), { target: { value: "阶段册" } });
  await choose("册用途", "关卡册");
  fireEvent.change(dialog.getByRole("textbox", { name: "阶段 1 名称" }), { target: { value: "简单" } });
  fireEvent.change(dialog.getByRole("spinbutton", { name: "阶段 1 数量" }), { target: { value: "2" } });
  fireEvent.click(dialog.getByRole("button", { name: "添加阶段" }));
  fireEvent.change(dialog.getByRole("textbox", { name: "阶段 2 名称" }), { target: { value: "入门" } });
  fireEvent.change(dialog.getByRole("spinbutton", { name: "阶段 2 数量" }), { target: { value: "18" } });
  fireEvent.click(dialog.getByRole("button", { name: /新\s*建/ }));
  await waitFor(() =>
    expect(sent).toEqual([
      {
        name: "阶段册",
        exporter: "campaign.play",
        slots: [
          { name: "简单", requirements: [{ product_id: "card", count: 2 }] },
          { name: "入门", requirements: [{ product_id: "card", count: 18 }] },
        ],
      },
    ]),
  );
});

test("asset selection shows fixed output roles and specs and never sends stale phase requirements", async () => {
  const dialog = await open();
  fireEvent.change(dialog.getByRole("textbox", { name: "名称" }), { target: { value: "美术册" } });
  await choose("册用途", "关卡册");
  fireEvent.change(dialog.getByRole("textbox", { name: "阶段 1 名称" }), { target: { value: "不应发送" } });
  await choose("册用途", "素材册");
  expect(dialog.queryByRole("textbox", { name: "阶段 1 名称" })).toBeNull();
  expect(dialog.getByText("vehicle")).toBeDefined();
  expect(dialog.getByText("vehicle.drive")).toBeDefined();
  expect(dialog.getAllByText("vehicle.portrait")).toHaveLength(2);
  expect(dialog.getByText(/vehicle.portrait 与 vehicle.blue 共用原件/)).toBeDefined();
  expect(dialog.getAllByText(/卡/).length).toBeGreaterThan(0);
  const specs = dialog.getByText(/64/).closest("details");
  expect(specs?.open).toBe(false);
  fireEvent.click(dialog.getAllByText("查看规格")[0] as HTMLElement);
  expect(specs?.open).toBe(true);
  fireEvent.click(dialog.getByRole("button", { name: /新\s*建/ }));
  await waitFor(() => expect(sent).toEqual([{ name: "美术册", exporter: "images", contract_digest: contract.digest }]));
});

test("an asset contract with a pending required product is visible and cannot be created", async () => {
  server.use(
    http.get("/api/games/:gameId/products", () =>
      HttpResponse.json(page([{ ...CARD, pending: { kind: "IMPACT", renamed_from: null, renamed_to: null } }, COMBO])),
    ),
  );
  const dialog = await open();
  await choose("册用途", "素材册");
  expect(await dialog.findByText("合同中的产品已停用或未登记")).toBeDefined();
  expect(dialog.getByRole("button", { name: /新\s*建/ })).toHaveProperty("disabled", true);
  expect(sent).toEqual([]);
});
