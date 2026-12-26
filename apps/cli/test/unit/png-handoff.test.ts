import { createHash } from "node:crypto";
import { encodePng } from "@erp4/sdk/png";
import { readPngTrace } from "@erp4/sdk/png/trace";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, beforeAll, expect, test } from "vitest";
import { run } from "../../src/main.ts";
import { API, io } from "./io.ts";

const base = API + "/api/games/g";
const bytes = encodePng({ width: 1, height: 1, data: new Uint8Array(4) });
const sha256 = createHash("sha256").update(bytes).digest("hex");
const type = "g.derive";
const server = setupServer(
  http.get(base + "/job-types", () =>
    HttpResponse.json({
      total: 1,
      items: [{ type, visibility: "PUBLIC", params_schema: { "x-png-source-product": "original" } }],
    }),
  ),
  http.get(base + "/items/s", () =>
    HttpResponse.json({ product_id: "original", content: { media_type: "image/png", sha256 } }),
  ),
  http.get(base + "/items/s/content", () => HttpResponse.arrayBuffer(new Uint8Array(bytes).buffer)),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterAll(() => server.close());
test("only declared handoffs can export verified originals and submit a binary", async () => {
  const cli = io();
  expect(await run(["image", "source", "g", "s", "--out", "s.png"], cli.value), cli.err.join("")).toBe(0);
  const png = cli.written.get("s.png");
  if (!png) throw Error("Missing exported PNG");
  expect(readPngTrace(png).metadata).toMatchObject({ source: { id: "s", sha256 } });
  const submitted: unknown[] = [];
  server.use(
    http.post(base + "/jobs", async ({ request }) => {
      submitted.push(await request.json());
      return HttpResponse.json({ id: "j" }, { status: 202 });
    }),
    http.get(base + "/jobs/j", () => HttpResponse.json({ id: "j", state: "SUCCEEDED" })),
  );
  const attempt = (method: string) =>
    run(["image", "derive", "g", "out.png", "--type", method, "--json"], io({ binaries: { "out.png": bytes } }).value);
  expect(await attempt("g.other")).not.toBe(0);
  expect(await attempt(type)).toBe(0);
  expect(submitted).toEqual([{ type, params: { image: Buffer.from(bytes).toString("base64") } }]);
});
