# -*- coding: utf-8 -*-
"""一次性迁移（2026-12-04，用户「按建议」）：把 classify.py 的分类与规则转成游戏读的两个数据文件
src/server/data/theme-words.json（题材 → 类型 → 词）与 src/server/data/content-rules.json（词表规则与画面禁令）。
此后两个 JSON 是唯一来源、直接改；本脚本与 classify.py 只留作来历，不再重跑（会覆盖手改）。
python3 to-json.py"""
import csv
import json
import os

import classify

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "../../../../src/server/data")
STATUS = {classify.BANNED: "banned", classify.ALLOWED: "allowed", classify.PENDING: "pending"}

rows = list(csv.DictReader(open(os.path.join(HERE, "words.csv"), encoding="utf-8")))
words = {c: {"object": [], "scene": []} for c in classify.CATEGORIES}
for r in rows:
    words[r["category"]][r["kind"]].append(r["word"])
for c in words:
    for k in words[c]:
        words[c][k].sort(key=str.lower)

word_rules = []
for kind, rules in (("object", classify.OBJECT_RULES), ("scene", classify.SCENE_RULES)):
    for rid, title, status, note, _ in rules:
        members = sorted((r["word"] for r in rows if r["rule"] == title and r["kind"] == kind), key=str.lower)
        word_rules.append({"id": rid, "title": title, "kind": kind, "status": STATUS[status], "note": note, "words": members})

# 画面禁令：原先写死在扩写提示词里的几项（agent 自加，未经用户裁定），全部记为待定。
prompt_bans = [
    {"id": "people", "title": "人物", "status": "pending", "note": "", "en": "people", "word_rules": ["people"]},
    {"id": "text", "title": "文字与数字", "status": "pending", "note": "", "en": "text, letters or numbers", "word_rules": []},
    {"id": "logo", "title": "标志、品牌与签名", "status": "pending", "note": "", "en": "logos, brands or signatures", "word_rules": []},
]

with open(os.path.join(DATA, "theme-words.json"), "w", encoding="utf-8") as f:
    json.dump(words, f, ensure_ascii=False, indent=2)
    f.write("\n")
with open(os.path.join(DATA, "content-rules.json"), "w", encoding="utf-8") as f:
    json.dump({"word_rules": word_rules, "prompt_bans": prompt_bans}, f, ensure_ascii=False, indent=2)
    f.write("\n")
print(sum(len(v) for c in words.values() for v in c.values()), "words;", len(word_rules), "word rules;",
      sum(len(r["words"]) for r in word_rules), "ruled words")
