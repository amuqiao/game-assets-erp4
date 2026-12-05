# -*- coding: utf-8 -*-
import json, os, sys, glob
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from metrics import image_metrics, rule_metrics, load_png
S = os.path.dirname(__file__)
LV = {'098204d0':2,'1095a84e':11,'1862770d':8,'2ef127f4':12,'5db09be7':354,'7c28be4f':5,'7ca07de5':350,'822424bb':357,'8e7aaecb':6,
      '94a61e8b':20,'970f3a68':331,'98ffe21f':1,'a8ba095e':9,'ae337851':348,'b296c2ee':355,'b4f29172':351,'bb8ee94c':7,'c4fa3b9f':328,
      'cddae08f':10,'ce22a930':4,'d23a004b':352,'dc3000f5':3,'e974becd':353,'f55e7751':19}
EMPTY_CORNER = {'098204d0', '98ffe21f'}
g = json.load(open(S + '/grids/grids.json')); out = []
for f, r in g.items():
    k = f[:8]
    if k not in LV: continue
    a = np.array(r['grid'])
    if k in EMPTY_CORNER: a = np.where(a == a[0, 0], -1, a)
    m = dict(src='竞品', id=k, level=LV[k], size=f"{r['w']}x{r['h']}"); m.update(image_metrics(a)); m.update(rule_metrics(a)); out.append(m)
    print(m, flush=True)
T = sys.argv[1]
for run in ['r1', 'r5', 'hold']:
    for p in sorted(glob.glob(f'{T}/{run}/img/s*.png')):
        if p.endswith('-raw.png'): continue
        n = os.path.basename(p)[:-4]; a = load_png(p)
        m = dict(src={'r1':'第14版','r5':'第18版','hold':'第18版验证'}[run], id=n, size=n.split('-')[0][1:]); m.update(image_metrics(a)); m.update(rule_metrics(a)); out.append(m)
        print(m, flush=True)
json.dump(out, open(S + '/metrics.json', 'w'), ensure_ascii=False, indent=0)
