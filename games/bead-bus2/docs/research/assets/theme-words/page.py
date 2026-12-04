# -*- coding: utf-8 -*-
"""词表查看页（RS-18）：读游戏的两个数据文件、本目录的 words.csv（来源）与 gloss.txt（中文释义），写 <输出目录>/theme-words.html。
python3 page.py <输出目录> <本目录>"""
import csv, json, sys, html
S, A = sys.argv[1], sys.argv[2]
gloss = {}
for line in open(f"{A}/gloss.txt", encoding="utf-8"):
    for pair in line.strip().split(";"):
        if pair:
            k, v = pair.split("=", 1); gloss[k] = v
CATS = [("landscape","风景"),("ocean","海洋"),("plant","植物"),("animal","动物"),("food","食物"),("building","建筑"),("vehicle","交通"),("item","物品"),("toy","玩具"),("festival","节日"),("space","太空"),("fairy_tale","童话"),("sport","运动")]
# 数据来自游戏读的两个文件（唯一来源）；来源列取自 words.csv。
DATA_DIR = f"{A}/../../../../src/server/data"
WORDS = json.load(open(f"{DATA_DIR}/theme-words.json", encoding="utf-8"))
RULES = json.load(open(f"{DATA_DIR}/content-rules.json", encoding="utf-8"))
STATUS = {"banned": "禁用", "allowed": "可用", "pending": "待定"}
source = {(r["word"], r["kind"]): r["source"] for r in csv.DictReader(open(f"{A}/words.csv", encoding="utf-8"))}
rule_of = {(w, r["kind"]): r for r in RULES["word_rules"] for w in r["words"]}
rows = []
for category, kinds in WORDS.items():
    for kind, ws in kinds.items():
        for w in ws:
            r = rule_of.get((w, kind))
            st = STATUS[r["status"]] if r else ""
            rows.append({"word": w, "kind": kind, "category": category, "source": source.get((w, kind), "added"),
                         "rule": r["title"] if r else "", "rule_status": st, "available": "no" if st == "禁用" else "yes"})
EX = {
 "人体部位": "手、脚、眼睛、鼻子、牙齿、胡子",
 "人物与人形角色": "天使、美人鱼、瑜伽、蒙娜丽莎",
 "带脸的动物与角色": "猫、狗、鱼、鲸、企鹅、熊猫、雪人、泰迪熊、龙",
 "文字、数字与抽象图形": "计算器、日历、地图、停车标志、圆、三角、波浪线",
 "太小或难认": "钉子、回形针、橡皮、遥控器、楼梯、轮子、蚊子",
 "武器": "大炮、刀、步枪、剑",
 "危险品、医疗与危险动物": "打火机、火柴、注射器、骷髅、蝎子、蜘蛛",
 "不雅与酒类": "马桶、内衣、酒瓶、酒杯",
 "灾害与监禁": "飓风、龙卷风、监狱",
 "与场景词同名或近义": "海滩、桥、城堡、灯塔、风车、杯子（场景词表里已有同名）",
 "以人或屏幕为主的室内": "教室、办公室、机舱、超市、餐厅、卧室、浴室、手术室、电视台",
 "宗教建筑（宝塔除外）": "教堂、清真寺、犹太会堂、亚洲寺庙",
 "死亡、战争与暴力": "墓地、地下墓穴、陵墓、牢房、战壕、军营、斗牛场",
 "酒吧": "酒吧、啤酒花园、啤酒馆、小酒馆",
 "脏乱与工业": "垃圾场、填埋场、贫民窟、工地、加油站、钻井平台、医院",
 "平淡或难认": "停车场、车道、人行横道、汽车旅馆、电话亭、店面",
 "歧义": "arcade（拱廊或游戏厅）、nursery（苗圃或育婴室）",
}
ORDER = [r["title"] for r in RULES["word_rules"]]
cats = []
for key, title in CATS:
    pick = lambda kind: [{"w": r["word"], "zh": gloss.get(r["word"], ""), "s": r["source"], "p": r["rule_status"] == "待定"} for r in rows if r["available"]=="yes" and r["kind"]==kind and r["category"]==key]
    objs = pick("object"); scns = pick("scene")
    cats.append({"key": key, "t": title, "o": objs, "c": scns})
rules = []
for title in ORDER:
    rs = [r for r in rows if r["rule"] == title]
    rules.append({"t": title, "k": "物件" if rs[0]["kind"]=="object" else "场景", "st": rs[0]["rule_status"], "n": len(rs), "ex": EX.get(title, ""), "ws": [r["word"] for r in rs]})
for b in RULES["prompt_bans"]:
    rules.append({"t": b["title"], "k": "画面禁令", "st": STATUS[b["status"]], "n": 0, "ex": b["en"], "ws": [b["en"]]})
decided = sum(1 for r in rules if r["st"] != "待定")
data = json.dumps({"cats": cats, "rules": rules}, ensure_ascii=False)
kept = 0
tpl = open(f"{S}/words-page.tpl.html", encoding="utf-8").read() if False else None
page = """<title>主题灵感词表</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;600;700&display=swap" rel="stylesheet">
<style>
/* VOICE work
   IDEA 规划办公室里的分类台账：禁用清单这张表就是图
   PICTURE 禁用清单表（规则、状态、词数、例子），其下是题材词数对照条
   COLOUR 石色底、黑字、砖红标重点；夜间深石色
   TYPE Schibsted Grotesk 标题与正文
   LAYOUT 首屏：标题 + 结论 + 禁用清单；下面题材分布、逐题材的词、各规则全部词 */
:root{color-scheme:light dark;--bg:light-dark(#e7e4df,#171513);--panel:light-dark(#fff,#211e1b);--ink:light-dark(#151412,#efebe6);--mute:light-dark(#5d5952,#a8a29a);--line:light-dark(#cfcac2,#3a3530);--brick:light-dark(#c8371e,#ff6b4f);--obj:light-dark(#151412,#efebe6);--scn:light-dark(#8a8378,#7d766d)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 "Schibsted Grotesk",system-ui,sans-serif;overflow-x:clip}
.band{padding-block:clamp(24px,4vw,52px);padding-left:max(5vw,16px,env(safe-area-inset-left,0px));padding-right:max(5vw,16px,env(safe-area-inset-right,0px))}
.wrap{max-width:1240px;margin:0 auto}
h1{font-size:clamp(32px,4.4vw,48px);line-height:1.05;letter-spacing:-.02em;margin:0 0 12px;font-weight:700}
h2{font-size:24px;line-height:1.15;margin:0 0 14px;letter-spacing:-.01em}
.lead{font-size:17px;max-width:66ch;margin:0 0 24px}
.lead b{color:var(--brick)}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:18px 20px}
.top{display:grid;gap:24px;grid-template-columns:minmax(0,1fr)}
@media(min-width:900px){.top{grid-template-columns:minmax(0,1.5fr) minmax(0,1fr)}}
.bars{display:grid;grid-template-columns:max-content minmax(0,1fr) max-content;gap:6px 12px;align-items:center;font-size:14px}
.bars .lab{white-space:nowrap}
.bars .lab.thin{color:var(--brick);font-weight:600}
.track{display:flex;height:16px}
.track i{display:block;height:100%}
.track .o{background:var(--obj)}.track .c{background:var(--scn)}
.num{font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--mute)}
.key{display:flex;gap:16px;font-size:14px;color:var(--mute);margin-top:12px;flex-wrap:wrap}
.key span::before{content:"";display:inline-block;width:12px;height:12px;margin-right:6px;vertical-align:-1px;background:var(--obj)}
.key span.c::before{background:var(--scn)}
.scroll{overflow-x:auto}
table.rules{border-collapse:collapse;width:100%;font-size:15px}
.rules th,.rules td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}
.rules th{font-weight:600;color:var(--mute);font-size:14px}
.rules .r{text-align:right;font-variant-numeric:tabular-nums}
.rules td:nth-child(1),.rules td:nth-child(2),.rules td:nth-child(3){white-space:nowrap}
.st{display:inline-block;padding:0 8px;border-radius:3px;font-size:13px;font-weight:600}
.st.ban{background:var(--brick);color:#fff}.st.ok{background:var(--ink);color:var(--bg)}.st.wait{border:1px dashed var(--mute);color:var(--mute)}
.chip.p{border-style:dashed}
.cat{border-top:1px solid var(--line);padding-block:18px;display:grid;gap:10px 24px;grid-template-columns:minmax(0,1fr)}
@media(min-width:760px){.cat{grid-template-columns:9rem minmax(0,1fr) minmax(0,1fr)}}
.cat h3{margin:0;font-size:20px}
.cat h3 small{display:block;font-size:13px;color:var(--mute);font-weight:400}
.col h4{margin:0 0 6px;font-size:14px;color:var(--mute);font-weight:600}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{background:var(--panel);border:1px solid var(--line);border-radius:4px;padding:2px 8px;font-size:14px;line-height:1.5}
.chip span{color:var(--mute);margin-left:4px}
.chip.oi{border-color:var(--brick)}
.none{color:var(--mute);font-size:14px}
details{border-top:1px solid var(--line);padding-block:10px}
summary{cursor:pointer;font-weight:600}
details p{margin:8px 0 0;font-size:14px;color:var(--mute)}
.note{font-size:14px;color:var(--mute);margin-top:18px}
</style>
<section class="band"><div class="wrap">
<h1>主题灵感词表</h1>
<p class="lead">共 __TOTAL__ 个词，<b>每个词都分好了题材</b>。哪些规则要禁用由你定：下面 __RULES__ 条规则（含画面禁令）里，你已定 __DECIDED__ 条，<b>其余待你定</b>；待定的照常可用，不会被删。数据文件：<code>src/server/data/theme-words.json</code>、<code>content-rules.json</code>。</p>
<div class="panel"><div class="scroll"><table class="rules"><thead><tr><th>规则</th><th>词表</th><th>状态</th><th class="r">词数</th><th>例子</th></tr></thead><tbody id="rules"></tbody></table></div></div>
<div class="panel" style="margin-top:18px"><h2>现在可用的词：<span id="avail"></span> 个</h2><div class="bars" id="bars"></div><div class="key"><span>物件</span><span class="c">场景</span><span>虚线框 = 落在待定规则下</span></div></div>
</div></section>
<section class="band" style="padding-top:0"><div class="wrap">
<h2>各题材的词</h2>
<div id="cats"></div>
<p class="note">来源：物件 Quick, Draw!（Google，CC BY 4.0），红框为 Open Images 补充（Google，CC BY 4.0）；场景 Places365（MIT CSAIL，MIT 许可）。中文是我加的注释（原先剔除的词还没加注释），链路里只用英文词。</p>
</div></section>
<section class="band" style="padding-top:0"><div class="wrap">
<h2>各规则下的全部词</h2>
<div id="drops"></div>
</div></section>
<script>
{
const D = __DATA__;
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const stc = st => st === "禁用" ? "ban" : st === "可用" ? "ok" : "wait";
document.getElementById("rules").innerHTML = D.rules.map(r => `<tr><td>${esc(r.t)}</td><td>${esc(r.k)}</td><td><span class="st ${stc(r.st)}">${esc(r.st === "待定" ? "待你定" : "你定：" + r.st)}</span></td><td class="r">${r.n}</td><td>${esc(r.ex)}</td></tr>`).join("");
document.getElementById("avail").textContent = D.cats.reduce((n, c) => n + c.o.length + c.c.length, 0);
const max = Math.max(...D.cats.map(c => c.o.length + c.c.length));
document.getElementById("bars").innerHTML = D.cats.map(c => {
  const n = c.o.length + c.c.length;
  return `<span class="lab">${esc(c.t)}</span><div class="track"><i class="o" style="width:${c.o.length / max * 100}%"></i><i class="c" style="width:${c.c.length / max * 100}%"></i></div><span class="num">${c.o.length} + ${c.c.length}</span>`;
}).join("");
const chips = list => list.length === 0 ? '<span class="none">无</span>' : `<div class="chips">${list.map(w => `<span class="chip${w.s === "openimages" ? " oi" : ""}${w.p ? " p" : ""}">${esc(w.w)}${w.zh ? `<span>${esc(w.zh)}</span>` : ""}</span>`).join("")}</div>`;
document.getElementById("cats").innerHTML = D.cats.map(c => `<div class="cat"><h3>${esc(c.t)}<small>${c.o.length + c.c.length} 个词</small></h3><div class="col"><h4>物件 ${c.o.length}</h4>${chips(c.o)}</div><div class="col"><h4>场景 ${c.c.length}</h4>${chips(c.c)}</div></div>`).join("");
document.getElementById("drops").innerHTML = D.rules.map(r => `<details><summary>${esc(r.k)} · ${esc(r.t)}（${r.n}，${esc(r.st)}）</summary><p>${r.ws.map(esc).join("、")}</p></details>`).join("");
}
</script>
"""
page = page.replace("__TOTAL__", str(len(rows))).replace("__RULES__", str(len(rules))).replace("__DECIDED__", str(decided)).replace("__KEPT__", str(kept)).replace("__DATA__", data)
open(f"{S}/theme-words.html", "w", encoding="utf-8").write(page)
print(kept, len(page))