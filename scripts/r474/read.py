# Reader for scripts/r474/play.ts rows, written 2026-12-25 before the batch ran. python3 -I read.py <dir>
# `bar` minus `run`. Each board's difference is its mean over redeals 1..W; ± is 2 SE clustered by recorded game.
# Bars (forward-brief.md): whole set ahead by more than 2 SE = a build is worth a spec; else closed. Splits are leads only.
import json, glob, math, sys
from collections import Counter, defaultdict
rows = [json.loads(l) for f in glob.glob(sys.argv[1] + '/**/rows-*.jsonl', recursive=True) for l in open(f)]
boards = [json.loads(l) for l in open(sys.argv[2])]
for r in rows: r['seed'] = boards[r['i']]['seed']; r['corp_'] = boards[r['i']]['corp']; r['clicks_'] = boards[r['i']]['clicks']
assert len({(r['i'], r['w']) for r in rows}) == len(rows)
bad = [r for r in rows if 'err' in r]; ok = [r for r in rows if 'err' not in r]
zero = [r for r in ok if r['w'] == 0]; R = [r for r in ok if r['w'] > 0]
print(f'{len(rows)} rows, {len(bad)} errors', Counter(r['err'][:90] for r in bad).most_common(4))
print(f'redeals played {len(R)}, boards {len({r["i"] for r in R})}, games {len({r["seed"] for r in R})}')
print('CHECK real board: run plays as recorded', Counter('all' if r['run']['same'] == 'all' else 'differs' for r in zero), '; today\'s AI picks this run itself', sum(r['free'] for r in zero), 'of', len(zero))
print('CHECK barred arm reached the server', sum(r['bar']['ranThere'] for r in R), '; no winner', sum(not r[a]['winner'] for r in R for a in ('run', 'bar')))
print('reasons', Counter(str(r[a]['why'])[:30] for r in R for a in ('run', 'bar')).most_common(8))
win = lambda a: 100 * (a['winner'] == 'runner')
death = lambda a: 100 * ('flatlined' in str(a['why']))
def stat(f, rs):
    by = defaultdict(list)
    for r in rs: by[r['i']].append((f(r['run']), f(r['bar'])))
    B = {i: (sum(x[0] for x in v) / len(v), sum(x[1] for x in v) / len(v)) for i, v in by.items()}
    n = len(B); m = sum(b - a for a, b in B.values()) / n
    g = defaultdict(float); game = {r['i']: r['seed'] for r in rs}
    for i, (a, b) in B.items(): g[game[i]] += b - a - m
    G = len(g); se = math.sqrt(sum(x * x for x in g.values()) * G / max(1, G - 1)) / n
    return sum(a for a, _ in B.values()) / n, sum(b for _, b in B.values()) / n, m, 2 * se, n, G
def line(name, rs):
    if not rs: return print(f'  {name:30s} none')
    out = f'  {name:30s}'
    for lab, f in (('wins', win), ('deaths', death), ('pts r-c', lambda a: a['r'] - a['c'])):
        a, b, m, e, n, G = stat(f, rs)
        if lab == 'wins': out += f' {n:4d} boards {G:4d} games'
        out += f' | {lab} {a:.1f} > {b:.1f} {m:+.1f} ± {e:.1f}'
    print(out)
print('\nrun > bar'); line('WHOLE SET', R)
a, b, m, e, *_ = stat(win, R); print('  BAR:', 'PASS: a build is worth a spec' if m > e else 'CLOSED (level or behind)')
line('real boards (not in the read)', zero)
print('\nleads'); 
for g in (1, 2, 3): line(f'grip {g}', [r for r in R if r['grip'] == g])
for lab, t in (('damage under half the grip', lambda x: x < .5), ('half or more, under all', lambda x: .5 <= x < 1), ('the whole grip or more', lambda x: x >= 1)): line(lab, [r for r in R if t(r['damage'] / r['grip'])])
for p in ('counters', 'hq', 'rd', 'other'): line('prize ' + p, [r for r in R if r['prize'] == p])
line('last click', [r for r in R if r['clicks_'] == 1]); line('clicks left after it', [r for r in R if r['clicks_'] > 1])
print('\nlines of their own (none held back)')
o = [r for r in R if not r['held']]
for k in ('Ca Phe Trung', 'Flower in a Hurricane', 'Reapality'): line(k, [r for r in o if r['corp_'].startswith(k)])
line('the rest', [r for r in o if not r['corp_'].startswith(('Ca Phe Trung', 'Flower in a Hurricane', 'Reapality'))])
line('held-back, total', [r for r in R if r['held']])
print('\nthe Corp\'s next turn (share of redeals)')
for a in ('run', 'bar'):
    c = [r[a]['corp'] for r in R]; n = len(c); t = [x for x in c if x]
    dead = lambda x: 'flatlined' in str(x.get('died'))
    print(f'  {a}: got there {len(t)} of {n}; grip at end of the turn {sum(r[a]["end"]["grip"] for r in R if r[a]["end"]) / max(1, sum(bool(r[a]["end"]) for r in R)):.2f}; enough damage in reach to kill {100 * sum(x["could"] for x in t) / n:.1f}%; killed {100 * sum(map(dead, t)) / n:.1f}%; in reach, not killed {100 * sum(x["could"] and not dead(x) for x in t) / n:.1f}%; an exact win was there {100 * sum(x["win"] for x in t) / n:.1f}%, and not taken {100 * sum(x["win"] and not x.get("died") for x in t) / n:.1f}%')
