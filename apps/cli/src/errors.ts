// CLI 的机读失败合同。业务 problem 保留服务端 code，传输错误明确区分读失败与写入结果未知。
import { Failure, UsageError } from "./cli-types.ts";

export interface CliProblem {
  readonly code: string;
  readonly title: string;
  readonly request_id: string | null;
  readonly retryable: boolean;
  readonly issues: readonly unknown[];
  readonly next_action: string;
  readonly status?: number;
  readonly job_id?: string;
  readonly state?: string;
  readonly job?: unknown;
  readonly outcome?: "unknown";
}

export class CliFailure extends Failure {
  readonly problem: CliProblem;
  constructor(message: string, problem: CliProblem) {
    super(message);
    this.problem = problem;
  }
}

export function machineProblem(error: UsageError | Failure): CliProblem {
  if (error instanceof CliFailure) return error.problem;
  return {
    code: error instanceof UsageError ? "CLI_USAGE_ERROR" : "CLI_EXECUTION_FAILED",
    title: error.message,
    request_id: null,
    retryable: false,
    issues: [],
    next_action: error instanceof UsageError ? "fix_request" : "inspect_failure",
  };
}
