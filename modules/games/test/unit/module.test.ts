import { expect, test } from "vitest";
import { gamesModule } from "../../module.ts";

test("module id comes from its contract", () => {
  expect(gamesModule.id).toBe("games");
});
