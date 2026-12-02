const { RuleCore } = await import(process.env.SHARED_DIR + "/rules/core.ts");
const P:any = RuleCore.prototype; const c:Record<string,number>={};
for (const m of ["prepare","spreadFrontier","restore","advanceCache","advanceWork","opened"]) { const o=P[m]; if(!o) continue; c[m]=0; P[m]=function(...a:any[]){c[m]++; return o.apply(this,a);}; }
process.argv.splice(2,0); await import("./run.ts"); console.log(JSON.stringify(c));
