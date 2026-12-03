# -*- coding: utf-8 -*-
# 用法：python3 rs15-status.py <清单文件>；打印每个 Job 的状态、失败码，以及扩写子 Job 的 usage（手算文本花费）。
import json, sys, urllib.request
B = "http://127.0.0.1:5401/api/games/bead-bus2"
H = {"X-Client": "CLI"}
PRICE = {"gpt-6.2-sol": (2.0, 0.1, 10.0), "gpt-6.1-terra": (1.0, 0.05, 5.0), "gpt-6-luna": (0.1, 0.01, 0.5)}
def get(p):
    return json.loads(urllib.request.urlopen(urllib.request.Request(B + p, headers=H)).read())
text_cost = 0.0
image_cost = 0.0
pending = 0
for line in open(sys.argv[1], encoding="utf-8"):
    title, st, jid = line.split()[:3]
    j = get("/jobs/" + jid)
    kids = get("/jobs?root_job_id=%s&visibility=PUBLIC&visibility=INTERNAL&page_size=50" % jid)["items"]
    usage = []
    for k in kids:
        if k["type"] == "texts.generate" and k["state"] == "SUCCEEDED":
            d = get("/jobs/" + k["id"])
            u = (d.get("result") or {}).get("usage")
            m = (d.get("result") or {}).get("model")
            if u and m in PRICE:
                pi, pc, po = PRICE[m]
                c = ((u["input_tokens"] - u["cached_input_tokens"]) * pi + u["cached_input_tokens"] * pc + u["output_tokens"] * po) / 1e6
                text_cost += c
                usage.append("%s %d/%d(r%d)" % (k["call_key"], u["input_tokens"], u["output_tokens"], u["reasoning_tokens"]))
        if k["type"] == "images.generate" and k.get("cost"):
            image_cost += k["cost"]["micros"].get("USD", 0) / 1e6
    if j["state"] not in ("SUCCEEDED", "FAILED", "CANCELLED"):
        pending += 1
    f = j.get("failure") or {}
    print(title, st, j["state"], f.get("code", ""), (f.get("detail") or "").split("\n")[0][:90], " ".join(usage))
print("pending", pending, "text_usd %.4f" % text_cost, "image_usd %.4f" % image_cost)
