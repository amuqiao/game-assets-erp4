# RS-13 附件：机制密度出关实测

- `cases.txt`：每行「画作 规格 叠加 种子」，172 例（只用种子 1）。
- `run-case.mjs`：进程内跑一例（同 `level_make` 流程），输出一行 JSON。
- `run.sh`：4 路并发逐例跑，已有结果跳过，合并成 `out/runs.jsonl`。用法（仓库根）：`sh games/bead-bus2/docs/research/assets/mechanism-density/run.sh games/bead-bus2/docs/research/assets/mechanism-density/out`。
- `analyze.mjs`：汇总，输出 `out/levels.csv` 与 Markdown 表（`out/summary.md`）。
- `commit.txt`：跑数时的代码提交。
