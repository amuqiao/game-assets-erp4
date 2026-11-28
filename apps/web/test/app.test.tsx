import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "../src/App.tsx";

test("renders the workbench title", () => {
  render(<App />);
  expect(screen.getByRole("heading", { name: "GAERP" })).toBeDefined();
});
