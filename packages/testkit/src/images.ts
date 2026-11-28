// Container images for tests: the same digests as compose.yaml (a unit test keeps them in step).
export const POSTGRES_IMAGE =
  "postgres:17-alpine@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73";
export const MINIO_IMAGE =
  "cgr.dev/chainguard/minio:latest@sha256:bd92a45b821c0d85772c607ed7b49693efe78b3ffffae301b5d1b0981660de22";
