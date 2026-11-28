// `pnpm contract:export`: writes openapi.json and the generated @erp4/api-types (ADR-0005 §2).
import { writeFileSync } from "node:fs";
import { generateContract, OPENAPI_FILE, TYPES_FILE } from "./contract.ts";

const contract = await generateContract();
writeFileSync(OPENAPI_FILE, contract.openapiJson);
writeFileSync(TYPES_FILE, contract.types);
process.stdout.write(`wrote ${OPENAPI_FILE.pathname} and ${TYPES_FILE.pathname}\n`);
