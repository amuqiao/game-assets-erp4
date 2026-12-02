// runJob 测试用的线程池任务文件：由夹具按 `task.file` 动态导入（同引擎的 compute-runner）。

export function double(input: { n: number }): { n: number } {
  return { n: input.n * 2 };
}

/** 返回非 JSON 值（Map）：在编排里作为检查点应被拒绝。 */
export function mapResult(): { m: Map<string, number> } {
  return { m: new Map([["a", 1]]) };
}

/** 返回类型化数组：叶子里的 compute 不是检查点，允许。 */
export function bytes(input: { n: number }): { data: Uint8Array } {
  return { data: new Uint8Array(input.n).fill(7) };
}

/** 报告收到的缓冲长度，证明 transfer 后线程侧拿到了数据。 */
export function length(input: { buf: Uint8Array }): { length: number } {
  return { length: input.buf.byteLength };
}
