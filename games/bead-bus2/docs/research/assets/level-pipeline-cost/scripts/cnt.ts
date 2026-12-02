import { readFileSync } from "node:fs";
import { RuleCore } from "/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/src/shared/rules/core.ts";
const P:any = RuleCore.prototype; const c:Record<string,number>={};
for (const m of ["prepare","spreadFrontier","restore","advanceCache","opened","dispatchInto","lockNormal","unpack"]) { const o=P[m]; c[m]=0; P[m]=function(...a:any[]){c[m]++; return o.apply(this,a);}; }
const [file,size]=process.argv.slice(2);
await import("./prof.ts");
console.log(JSON.stringify(c));
