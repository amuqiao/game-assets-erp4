// `erp4 mcp` 命令（ADR-0038 §3）：MCP SDK 只在这条命令里按需加载（`mcp-server.ts`）。其他命令（含 `pnpm install`
// 之前就要跑的 `dev new-game`，见 `pnpm drill:game`）不依赖它已安装。
import type { Call, Command } from "./cli-types.ts";

export const mcpCommand: Command = {
  name: "mcp",
  usage: "mcp",
  summary: "以 stdio MCP 服务器运行，把各游戏声明的工具交给 agent（Claude Code 等）",
  details: [
    "配置：claude mcp add erp4 -- pnpm --silent erp4 mcp（或项目 .mcp.json）；标准输出只写协议消息。",
    "工具清单每次列出时经 api 现取：增删工具后 ./run.sh up 重启 api，客户端重新连接即可见。",
    "标准输入关闭时以 0 退出；api 不可达时调用返回 MCP 错误，进程不退出。",
  ],
  options: {},
  async run(call: Call) {
    const { mcpServer } = await import("./mcp-server.ts");
    await call.io.serveMcp(mcpServer(call.io));
    return 0;
  },
};
