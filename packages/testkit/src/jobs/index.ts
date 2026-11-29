// @erp4/testkit/jobs: fixture Job types and an engine harness for integration tests (ADR-0037).

export { createTestClock, type TestClock } from "./clock.ts";
export {
  FIXTURE_ERRORS,
  FIXTURE_QUEUES,
  type FixtureOptions,
  fixtureQueues,
  fixtureTypes,
  SLOW_DOUBLE,
} from "./fixtures.ts";
export {
  applyJobsSchema,
  asClient,
  createFixtureEngine,
  type EngineParts,
  type EnginePartsOptions,
  fixtureErrorRegistry,
  readJob,
  recordingAudit,
  type Submission,
  submit,
  testStorageOptions,
  waitForJob,
  waitUntil,
} from "./harness.ts";
export { createProbe, type FixtureEvent, type Probe } from "./probe.ts";
export { startWorkerProcess, type WorkerProcess, type WorkerProcessOptions } from "./worker-control.ts";
