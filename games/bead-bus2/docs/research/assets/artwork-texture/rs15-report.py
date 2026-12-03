# -*- coding: utf-8 -*-
# RS-15 §6 离线报告：读开发库里 strategy-jobs.txt 列出的 Job（扩写子 Job 的 usage 与计划、生图证据、画作件与报告），
# 生成一份自带全部图片的 HTML。用法：python3 rs15-report.py <strategy-jobs.txt> <输出.html>
# 清单行「主题 策略 job_id」，按 sol 在前、terra 在后的顺序；以文本子 Job 的 result.model 判定模型。
import base64
import html
import io
import json
import sys
import urllib.request

from PIL import Image

B = "http://127.0.0.1:5401/api/games/bead-bus2"
H = {"X-Client": "CLI"}
PRICE = {"gpt-6.2-sol": (2.0, 0.1, 10.0), "gpt-6.1-terra": (1.0, 0.05, 5.0)}
THEMES = ["灯塔海岸", "火箭升空", "城市夜景", "海底珊瑚礁"]
STRATS = ["llm_expand", "llm_layered", "llm_layered_contrast", "llm_art_director"]
STRAT_TITLE = {
    "llm_expand": "基线",
    "llm_layered": "正例",
    "llm_layered_contrast": "正例 + 反例",
    "llm_art_director": "美术指导两步",
}
MODELS = ["gpt-6.2-sol", "gpt-6.1-terra"]


def get(path, raw=False):
    body = urllib.request.urlopen(urllib.request.Request(B + path, headers=H)).read()
    return body if raw else json.loads(body)


def b64(data, mime):
    return "data:%s;base64,%s" % (mime, base64.b64encode(data).decode())


def thumb(png):
    img = Image.open(io.BytesIO(png)).convert("RGB")
    img.thumbnail((384, 576))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=82)
    return b64(buf.getvalue(), "image/jpeg")


def text_cost(model, u):
    pi, pc, po = PRICE[model]
    return ((u["input_tokens"] - u["cached_input_tokens"]) * pi + u["cached_input_tokens"] * pc + u["output_tokens"] * po) / 1e6


def walk(blocks):
    for b in blocks:
        yield b
        yield from walk(b.get("blocks", []))


def collect(path):
    runs = []
    for line in open(path, encoding="utf-8"):
        theme, strategy, jid = line.split()[:3]
        job = get("/jobs/" + jid)
        kids = get("/jobs?root_job_id=%s&visibility=PUBLIC&visibility=INTERNAL&page_size=50" % jid)["items"]
        run = {"theme": theme, "strategy": strategy, "job": jid, "state": job["state"], "rounds": [], "brief": None,
               "plan": None, "original": None, "artwork": None, "prompt": None, "model": None,
               "text_usd": 0.0, "image_usd": 0.0, "failure": job.get("failure")}
        for k in sorted(kids, key=lambda k: k.get("call_key") or ""):
            if k["type"] == "texts.generate":
                d = get("/jobs/" + k["id"])
                res = d.get("result") or {}
                u = res.get("usage")
                if res.get("model"):
                    run["model"] = res["model"]
                if u and res.get("model") in PRICE:
                    run["text_usd"] += text_cost(res["model"], u)
                if k["call_key"] == "brief":
                    run["brief"] = res.get("text")
                elif res.get("output") is not None:
                    run["plan"] = res["output"]  # 最后一轮（expand_2 排在 expand_1 后）
                run["rounds"].append({"key": k["call_key"], "state": d["state"], "usage": u})
            elif k["type"] == "images.generate":
                if k.get("cost"):
                    run["image_usd"] += k["cost"]["micros"].get("USD", 0) / 1e6
                d = get("/jobs/" + k["id"])
                ev = (d.get("result") or {}).get("evidence_id")
                if ev:
                    run["original"] = thumb(get("/image-evidence/%s/content" % ev, raw=True))
        if job["state"] == "SUCCEEDED":
            iid = job["outputs"]["first"]["ref_id"]
            item = get("/items/" + iid)
            run["attrs"] = item["attributes"]
            run["artwork"] = b64(get("/items/%s/content" % iid, raw=True), "image/png")
            report = get("/items/%s/report" % iid)
            for blk in walk(report["blocks"]):
                if blk.get("kind") == "LIST" and blk.get("title") == "最终提示词":
                    run["prompt"] = blk["entries"][0]
                if blk.get("kind") == "TABLE" and str(blk.get("title", "")).startswith("扩写"):
                    checks = {r["key"]: r["check"] for r in blk["rows"]}
                    for r in run["rounds"]:
                        r["check"] = checks.get(r["key"])
        else:
            detail = (run["failure"] or {}).get("detail", "")
            for r in run["rounds"]:
                for ln in detail.split("\n"):
                    if ln.startswith(r["key"] + "："):
                        r["check"] = ln.split("：", 1)[1]
        runs.append(run)
        print(theme, strategy, run["model"], run["state"], file=sys.stderr)
    return runs


esc = html.escape


def plan_html(plan):
    if not isinstance(plan, dict):
        return ""
    rows = []
    objects = [(layer, o) for layer in ("background", "midground", "foreground")
               for o in plan.get("layers", {}).get(layer, []) or []]
    layered = any("look" in o for _, o in objects)
    for layer, o in objects:
        look = "<td>%s</td>" % esc(o.get("look", "")) if layered else ""
        rows.append("<tr><td>%s</td><td>%s</td>%s<td class=muted>%s</td></tr>" % (
            esc(layer), esc(o.get("name", "")), look, esc(", ".join(o.get("colors", [])))))
    acc = plan.get("accents")
    head = "<th>层</th><th>物体</th>%s<th>颜色</th>" % ("<th>画法 look</th>" if layered else "")
    out = "<table class=plan><thead><tr>%s</tr></thead><tbody>%s</tbody></table>" % (head, "".join(rows))
    if acc is not None:
        out += "<p><b>点缀</b>：%s</p>" % (esc("；".join(acc)) if acc else "（无）")
    out += "<p><b>场景描述</b>：%s</p>" % esc(plan.get("scene_prompt", ""))
    return out


def rounds_html(run):
    rows = []
    for r in run["rounds"]:
        u = r.get("usage") or {}
        rows.append("<tr><td>%s</td><td>%s</td><td>%s</td><td>%s</td><td>%s</td></tr>" % (
            esc(r["key"]), u.get("input_tokens", "—"), u.get("output_tokens", "—"), u.get("reasoning_tokens", "—"),
            esc(r.get("check") or ("合格" if run["state"] == "SUCCEEDED" else "—"))))
    return "<table class=rounds><thead><tr><th>轮次</th><th>输入</th><th>输出</th><th>推理</th><th>校验</th></tr></thead><tbody>%s</tbody></table>" % "".join(rows)


def card(run, final):
    a = run.get("attrs") or {}
    title = "%s · %s" % (run["model"].replace("gpt-", ""), STRAT_TITLE[run["strategy"]])
    version = a.get("prompt_version")
    if run["state"] == "SUCCEEDED":
        stats = ("<dl class=stats><div><dt>边界密度</dt><dd>%.3f</dd></div><div><dt>平均色块</dt><dd>%.1f</dd></div>"
                 "<div><dt>颜色</dt><dd>%s</dd></div><div><dt>保真分</dt><dd>%.1f%%</dd></div></dl>") % (
            a["edge_density"], a["mean_region"], a["colors"], a["fidelity"] * 100)
        art = "<img class=art src='%s' alt='珠子画'>" % run["artwork"]
    else:
        f = run["failure"] or {}
        stats = "<p class=fail>%s：%s</p>" % (esc(f.get("code", "")), esc((f.get("detail") or "").split("\n")[0][:220]))
        art = "<div class='art empty'>未出图</div>"
    orig = "<img class=orig src='%s' alt='生图原图'>" % run["original"] if run["original"] else "<div class='orig empty'>未买图</div>"
    details = []
    if run["brief"]:
        details.append("<h4>美术指导构思（brief）</h4><p class=brief>%s</p>" % esc(run["brief"]))
    details.append("<h4>扩写计划（最后一轮）</h4>" + plan_html(run["plan"]))
    details.append("<h4>扩写轮次与 token</h4>" + rounds_html(run))
    if run["prompt"]:
        details.append("<h4>最终生图提示词（%d 字符）</h4><pre>%s</pre>" % (len(run["prompt"]), esc(run["prompt"])))
    details.append("<p class=muted>Job %s · 扩写约 %.4f USD · 生图 %.4f USD</p>" % (run["job"], run["text_usd"], run["image_usd"]))
    cls = "card" + ("" if final else " superseded")
    tag = "" if final else "<span class=tag>已被重跑取代</span>"
    return ("<article class='%s' data-model='%s' data-strategy='%s'><header><h3>%s</h3><span class=ver>%s</span>%s</header>"
            "<div class=pics><figure>%s<figcaption>珠子画 38×52</figcaption></figure><figure>%s<figcaption>生图原图</figcaption></figure></div>"
            "%s<details><summary>扩写与提示词</summary>%s</details></article>") % (
        cls, run["model"], run["strategy"], esc(title), "v%s" % version if version else "", tag, art, orig, stats, "".join(details))


def median(xs):
    xs = sorted(xs)
    n = len(xs)
    return None if n == 0 else (xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2)


def main():
    runs = collect(sys.argv[1])
    # 同一 (模型, 主题, 策略) 取最后一次（成功的重跑取代失败的首跑）
    final = {}
    for r in runs:
        final[(r["model"], r["theme"], r["strategy"])] = r
    summary = []
    for m in MODELS:
        for s in STRATS:
            ok = [r for r in final.values() if r["model"] == m and r["strategy"] == s and r["state"] == "SUCCEEDED"]
            tried = [r for r in runs if r["model"] == m and r["strategy"] == s]
            summary.append("<tr><td>%s</td><td>%s</td><td>%d / %d</td><td>%.2f</td><td>%.1f</td><td>%.1f%%</td><td>%.3f</td></tr>" % (
                m, STRAT_TITLE[s], len(ok), len(tried), median([r["attrs"]["edge_density"] for r in ok]),
                median([r["attrs"]["mean_region"] for r in ok]), median([r["attrs"]["fidelity"] for r in ok]) * 100,
                sum(r["text_usd"] + r["image_usd"] for r in tried)))
    total = sum(r["text_usd"] + r["image_usd"] for r in runs)
    sections = []
    for t in THEMES:
        cards = []
        for m in MODELS:
            for s in STRATS:
                for r in runs:
                    if r["model"] == m and r["theme"] == t and r["strategy"] == s:
                        cards.append(card(r, r is final[(m, t, s)]))
        sections.append("<section><h2>%s</h2><div class=grid>%s</div></section>" % (esc(t), "".join(cards)))
    page = TEMPLATE.replace("{{SUMMARY}}", "".join(summary)).replace("{{SECTIONS}}", "".join(sections)).replace(
        "{{TOTAL}}", "%.2f" % total).replace("{{COUNT}}", str(len(runs)))
    open(sys.argv[2], "w", encoding="utf-8").write(page)


TEMPLATE = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>画作策略对比</title>
<style>
:root{--bg:#f6f5f2;--panel:#fff;--ink:#1d1d1f;--muted:#6b6b70;--line:#e2e0db;--accent:#2f6fde;--bad:#c2410c;--chip:#ecebe7}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#151517;--panel:#1f1f22;--ink:#ececef;--muted:#9a9aa2;--line:#333338;--accent:#7aa7ff;--bad:#fb923c;--chip:#2a2a2e}}
:root[data-theme=dark]{--bg:#151517;--panel:#1f1f22;--ink:#ececef;--muted:#9a9aa2;--line:#333338;--accent:#7aa7ff;--bad:#fb923c;--chip:#2a2a2e}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.6 -apple-system,"PingFang SC","Helvetica Neue",sans-serif}
main{max-width:1500px;margin:0 auto;padding:24px 16px 64px}h1{font-size:24px;margin:0 0 4px}h2{font-size:19px;margin:40px 0 12px}
h3{font-size:14px;margin:0}h4{margin:14px 0 6px;font-size:13px}.muted{color:var(--muted)}
.lead{color:var(--muted);margin:0 0 20px}.box{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:16px 18px;margin:16px 0}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:5px 8px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-weight:600;color:var(--muted);font-size:12px}.summary td:nth-child(n+3){font-variant-numeric:tabular-nums}
.filters{position:sticky;top:0;z-index:2;background:var(--bg);padding:10px 0;display:flex;flex-wrap:wrap;gap:8px;border-bottom:1px solid var(--line)}
.filters button{border:1px solid var(--line);background:var(--chip);color:var(--ink);border-radius:999px;padding:4px 12px;font:inherit;cursor:pointer}
.filters button[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:#fff}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:14px;align-items:start}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px;min-width:0}
.card.superseded{opacity:.6}.card header{display:flex;gap:8px;align-items:baseline;margin-bottom:8px}
.ver{color:var(--muted);font-size:12px}.tag{font-size:11px;background:var(--chip);border-radius:4px;padding:0 6px}
.pics{display:grid;grid-template-columns:1fr 1fr;gap:8px}figure{margin:0}figcaption{font-size:11px;color:var(--muted);text-align:center}
.art,.orig{width:100%;aspect-ratio:38/52;object-fit:contain;display:block;border-radius:4px;background:var(--chip)}
.art{image-rendering:pixelated}.empty{display:flex;align-items:center;justify-content:center;color:var(--muted)}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin:10px 0 0}.stats div{background:var(--chip);border-radius:6px;padding:4px 6px}
dt{font-size:11px;color:var(--muted)}dd{margin:0;font-weight:600;font-variant-numeric:tabular-nums}
.fail{color:var(--bad);font-size:12px;margin:10px 0 0}details{margin-top:10px}summary{cursor:pointer;color:var(--accent)}
pre{white-space:pre-wrap;word-break:break-word;background:var(--chip);padding:8px;border-radius:6px;font-size:12px}
.plan,.rounds{font-size:12px}.brief{font-size:12px;background:var(--chip);padding:8px;border-radius:6px}
.hidden{display:none}ul{padding-left:20px}
@media (max-width:480px){.grid{grid-template-columns:1fr}.stats{grid-template-columns:repeat(2,1fr)}}
</style></head><body><main>
<h1>画作提示词策略对比</h1>
<p class="lead">珠车 2 · RS-15 §6 · 2026-12-04 · 38×52 场景，P = 20 · 生图 gpt-image-2.5-flare · {{COUNT}} 个 Job，合计约 {{TOTAL}} USD</p>
<div class="box"><b>结论</b><ul>
<li><b>正例 + 反例（llm_layered_contrast）最稳</b>：8 个 Job 全部出图、全部首轮合格；平涂倾向的灯塔、火箭、城市从基线的边界密度 0.20–0.33 升到 0.30–0.42，多了浪花、云团、岩层、窗格，没有单珠噪点。</li>
<li>美术指导两步在 terra 上好，在 sol 上灯塔与火箭反而更平（0.27、0.24），且多一次调用。</li>
<li>gpt-6.1-terra 不比 gpt-6.2-sol 差，价格一半；sol 在 low 档几乎不推理、写得更长、更容易超长。</li>
<li>代价：保真分从基线 83–87% 降到约 82%；颜色数都在 19–20。</li>
<li>读法：边界密度 = 相邻两珠异色的比例（越高越层叠）；平均色块 = 珠子数 ÷ 同色连通块数（越大越是大片平涂）。半透明的卡片是已被重跑取代的首跑（v1 失败）。</li>
</ul></div>
<div class="box"><b>汇总</b>（中位数取每格最终那次）
<table class="summary"><thead><tr><th>模型</th><th>策略</th><th>出图 / Job</th><th>边界密度</th><th>平均色块</th><th>保真分</th><th>花费 USD</th></tr></thead><tbody>{{SUMMARY}}</tbody></table></div>
<nav class="filters" aria-label="筛选">
<button data-f="model" data-v="" aria-pressed="true">全部模型</button><button data-f="model" data-v="gpt-6.2-sol" aria-pressed="false">sol</button><button data-f="model" data-v="gpt-6.1-terra" aria-pressed="false">terra</button>
<span style="width:12px"></span>
<button data-f="strategy" data-v="" aria-pressed="true">全部策略</button><button data-f="strategy" data-v="llm_expand" aria-pressed="false">基线</button><button data-f="strategy" data-v="llm_layered" aria-pressed="false">正例</button><button data-f="strategy" data-v="llm_layered_contrast" aria-pressed="false">正例 + 反例</button><button data-f="strategy" data-v="llm_art_director" aria-pressed="false">美术指导</button>
<span style="width:12px"></span><button data-f="superseded" data-v="hide" aria-pressed="false">隐藏被取代的首跑</button>
</nav>
{{SECTIONS}}
<p class="muted">扩写费用按 usage 与参考价手算（sol 2 / 0.1 / 10，terra 1 / 0.05 / 5 USD 每百万 token），生图费用取 Job 的 cost。生成脚本：rs15-report.py。</p>
</main>
<script>
const state={model:"",strategy:"",superseded:""};
document.querySelectorAll(".filters button").forEach(b=>b.addEventListener("click",()=>{
  const f=b.dataset.f;
  if(f==="superseded"){state.superseded=state.superseded?"":"hide";b.setAttribute("aria-pressed",String(!!state.superseded));}
  else{state[f]=b.dataset.v;document.querySelectorAll(`.filters button[data-f=${f}]`).forEach(x=>x.setAttribute("aria-pressed",String(x===b)));}
  document.querySelectorAll(".card").forEach(c=>{
    const hide=(state.model&&c.dataset.model!==state.model)||(state.strategy&&c.dataset.strategy!==state.strategy)||(state.superseded&&c.classList.contains("superseded"));
    c.classList.toggle("hidden",!!hide);
  });
}));
</script>
</body></html>
"""

if __name__ == "__main__":
    main()
