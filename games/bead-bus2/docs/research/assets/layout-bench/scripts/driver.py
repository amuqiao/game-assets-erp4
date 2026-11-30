# Run the experiment matrix with at most 4 concurrent node processes; merge into results.json.
import json, os, subprocess, sys, time, threading
LOCK = threading.Lock()
def running():
    return int(subprocess.run('pgrep -f "[b]ench/unit[.]ts" | wc -l', shell=True, capture_output=True, text=True).stdout)
from concurrent.futures import ThreadPoolExecutor
B = os.path.dirname(os.path.abspath(__file__))
T = os.path.join(B, "..", "testset")
PRESET = {"s17x18": "dock3", "s24x28": "dock3", "s30x32": "dock4", "s38x42": "dock4", "s38x52": "dock4"}
LAYOUTS = ["peel_round_robin", "peel_cluster", "peel_seeded"]
SEEDS = [1, 2]
ORDER = ["s17x18", "s24x28", "s30x32", "s38x42", "s38x52"]
LARGE_SEEDS = [1]
TIMEOUT = 1200
SKIP = set(sys.argv[1:])  # in-flight units left from the first driver
pngs = sorted(f for f in os.listdir(T) if f.startswith("s") and f.endswith(".png"))
jobs = []
for size in ORDER:
    for f in pngs:
        if not f.startswith(size): continue
        for seed in (LARGE_SEEDS if size in ('s38x42', 's38x52') else SEEDS):
            for lay in LAYOUTS:
                out = os.path.join(B, "units", f"{f[:-4]}__{lay}__{seed}.json")
                jobs.append((f, size, lay, seed, out))
def run(j):
    f, size, lay, seed, out = j
    if os.path.exists(out) or os.path.basename(out) in SKIP: return
    with LOCK:
        while running() >= 4: time.sleep(5)
        t = time.time()
        p = subprocess.Popen(["node", os.path.join(B, "unit.ts"), os.path.join(T, f), PRESET[size], lay, str(seed), "4", "60", out],
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        time.sleep(0.5)
    try:
        _, err = p.communicate(timeout=TIMEOUT)
        if p.returncode != 0:
            json.dump({"png": f, "layout": lay, "seed": str(seed), "error": err[-3000:]}, open(out, "w"))
    except subprocess.TimeoutExpired:
        p.kill(); p.communicate()
        json.dump({"png": f, "size": size, "layout": lay, "seed": str(seed), "timeout": TIMEOUT}, open(out, "w"))
    print(f"{time.strftime('%H:%M:%S')} {f} {lay} {seed} {time.time()-t:.1f}s", flush=True)
t0 = time.time()
with ThreadPoolExecutor(4) as ex: list(ex.map(run, jobs))
res = [json.load(open(os.path.join(B, "units", n))) for n in sorted(os.listdir(os.path.join(B, "units"))) if n.endswith(".json")]
json.dump({"matrix": {"presets": PRESET, "layouts": LAYOUTS, "seeds": SEEDS, "large_seeds": LARGE_SEEDS, "timeout_s": TIMEOUT, "candidates": 4, "evaluations": 60, "count": 1}, "units": res},
          open(os.path.join(B, "results.json"), "w"), ensure_ascii=False)
print(f"done {time.time()-t0:.0f}s", flush=True)
