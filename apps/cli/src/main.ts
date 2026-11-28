// erp4 CLI entry: talks to the api over HTTP only, typed by @erp4/api-types (ADR-0038). Commands arrive in M1 step 6.
import type { paths } from "@erp4/api-types";

export const knownPaths = (spec: Partial<paths>): string[] => Object.keys(spec);
