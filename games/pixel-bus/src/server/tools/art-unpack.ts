import { defineTool, z } from "@erp4/sdk";
import { PngArchiveError } from "@erp4/sdk/png";
import { BASE64_MAX, unpackPictures } from "../art/archive.ts";

// 复用成品包的归档限制与命名规则，仅取回原文件。在预览或入库时才解码所选的 PNG。
export const unpackTool = defineTool({
  name: "art_unpack",
  title: "打开画作 ZIP",
  description:
    "传入标准 Base64 的 PNG 包，返回文件名、画名和每张原始 PNG 的 Base64。仅拆包，不写库存、不要求母版已经是关卡尺寸。",
  input: z
    .strictObject({
      archive: z.base64().min(4).max(BASE64_MAX),
    })
    .superRefine(({ archive }, c) => {
      try {
        unpackPictures(archive);
      } catch (e) {
        if (!(e instanceof PngArchiveError)) throw e;
        c.addIssue({ code: "custom", path: ["archive"], message: e.message });
      }
    }),
  output: z.strictObject({
    entries: z.array(z.strictObject({ name: z.string(), title: z.string(), image: z.string() })),
  }),
  run: ({ archive }) => ({ entries: unpackPictures(archive) }),
  examples: [
    {
      archive:
        "UEsDBBQAAAAAAAMDil1V/iwQtQAAALUAAAAHAAAAY2F0LnBuZ4lQTkcNChoKAAAADUlIRFIAAAARAAAAEggGAAAAvfk1VAAAAHxJREFUeJxjgIH/Cy3/gzBcAA3A5PGqo44ht73/gzFU0etaIxQMNwCqjiibCGHqG4IuieF8HOJEuQCuCS2siPMOTBM6pr8huAxD04zVQGJdAlOPnIaoawhGbOAwBFsSQGjGFSYEkgDYJThTJQFDUFxCW0MoykO4AhZPEQAArs6a6O/NnywAAAAASUVORK5CYIJQSwECFAMUAAAAAAADA4pdVf4sELUAAAC1AAAABwAAAAAAAAAAAAAApIEAAAAAY2F0LnBuZ1BLBQYAAAAAAQABADUAAADaAAAAAAA=",
    },
  ],
});
