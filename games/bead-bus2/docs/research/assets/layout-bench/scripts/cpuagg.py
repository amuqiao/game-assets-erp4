# Inclusive and self time per function from a V8 .cpuprofile (each sample counted once per distinct function on its stack).
import json, sys, collections
p = json.load(open(sys.argv[1]))
nodes = {n["id"]: n for n in p["nodes"]}
parent = {}
for n in p["nodes"]:
    for c in n.get("children", []): parent[c] = n["id"]
def name(n):
    cf = n["callFrame"]; return f"{cf['functionName'] or '(anon)'}@{cf['url'].split('/')[-1]}:{cf['lineNumber']+1}"
incl = collections.Counter(); selfc = collections.Counter()
deltas = p["timeDeltas"]; total = 0
for sid, dt in zip(p["samples"], deltas[1:] + [0]):
    total += dt
    n = nodes[sid]; selfc[name(n)] += dt
    seen = set(); i = sid
    while i is not None:
        nm = name(nodes[i])
        if nm not in seen: seen.add(nm); incl[nm] += dt
        i = parent.get(i)
print("total ms", total / 1000)
print("--- inclusive")
for k, v in incl.most_common(45): print(f"{v/total*100:6.1f}%  {k}")
print("--- self")
for k, v in selfc.most_common(20): print(f"{v/total*100:6.1f}%  {k}")
