import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ImageRegenerate } from "../src/pages/items/image-regenerate.tsx";
import { COMBO_ITEM } from "./item-fixtures.ts";

const api = vi.hoisted(() => ({ navigate: vi.fn(), job: vi.fn(), item: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => api.navigate }));
vi.mock("../src/api/queries/jobs.ts", () => ({ useJob: api.job }));
vi.mock("../src/api/queries/items.ts", () => ({ useItem: api.item }));
const props = { gameId: "test", generateType: "make", focusType: "mark", sourceRole: "base", disabled: false };
const image = (id: string, previous?: string) => ({
  ...COMBO_ITEM,
  id,
  producer_job_id: id,
  media_type: "image/png",
  sources: previous ? [{ role: "base", position: 0, missing: false, item: { ...COMBO_ITEM, id: previous } }] : [],
});
beforeEach(() => {
  api.job.mockImplementation((_: string, id: string) => ({
    data: { id, type: id === "origin" ? "make" : "mark", actions: { rerun: { allowed: true } } },
  }));
  api.item.mockImplementation((_: string, id: string) => ({ data: image(id, id === "v1" ? "origin" : undefined) }));
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
test("regeneration opens the editable generator prefill through successive annotations without submitting", () => {
  render(<ImageRegenerate {...props} item={image("v2", "v1")} />);
  expect(api.navigate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "重新生成" }));
  expect(api.navigate).toHaveBeenCalledWith({
    to: "/games/$gameId/production/new",
    params: { gameId: "test" },
    search: { type: "make", from_job: "origin" },
  });
  expect(api.item).toHaveBeenCalledTimes(2);
});
test("a generated picture uses its own job even when that job had references", () => {
  render(<ImageRegenerate {...props} item={image("origin", "some-reference")} />);
  fireEvent.click(screen.getByRole("button", { name: "重新生成" }));
  expect(api.item).not.toHaveBeenCalled();
  expect(api.navigate).toHaveBeenCalledWith(expect.objectContaining({ search: { type: "make", from_job: "origin" } }));
});
test("imports, missing or cyclic origins and refused jobs cannot trigger regeneration", () => {
  const { rerender } = render(<ImageRegenerate {...props} item={{ ...image("import"), producer_job_id: null }} />);
  expect(api.job).not.toHaveBeenCalled();
  rerender(<ImageRegenerate {...props} item={image("v1", "v1")} />);
  expect(api.item).not.toHaveBeenCalled();
  rerender(<ImageRegenerate {...props} item={image("v1")} />);
  expect(screen.queryByRole("button", { name: "重新生成" })).toBeNull();
  api.job.mockReturnValue({
    data: { id: "origin", type: "make", actions: { rerun: { allowed: false, reason: "不可用" } } },
  });
  rerender(<ImageRegenerate {...props} item={image("origin")} />);
  expect(screen.getByRole("button", { name: "重新生成" }).hasAttribute("disabled")).toBe(true);
  expect(api.navigate).not.toHaveBeenCalled();
});
