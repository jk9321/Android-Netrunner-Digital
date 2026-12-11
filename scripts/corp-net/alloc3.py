"""Corp value net prototype, run 3 follow-up: reply-sample allocation rules on paper, from run 3's stored samples.
Measurement only. Same data, filters and yardstick as train3.py.

  python3 scripts/corp-net/alloc3.py <run 3 dir>

A rule gives every replied line sample 0, then more samples (k 1, or k 1..3) to the lines ranked best by their first
estimate. Picks: over all lines (all) or only over the lines that got more samples (top). Regret is scored against the
8-fresh-deal yardstick, as in train3.py; samples and ms are summed over the scored decisions as a share of today (2 a line).
"""
import glob
import gzip
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
ROOT = sys.argv[1]
OUT = []
P = OUT.append

deals, held_decks = {}, set()
ctl = {'n': 0, 'same': 0}
for path in glob.glob(os.path.join(ROOT, '**', '*.txt'), recursive=True):
    for line in open(path, errors='replace'):
        if not line.startswith('{'):
            continue
        try:
            r = json.loads(line)
        except json.JSONDecodeError:
            continue
        if r.get('kind') == 'start' and r.get('heldOut'):
            held_decks |= set(r['heldOut']['corp']) | set(r['heldOut']['runner'])
        if r.get('kind') == 'deal':
            deals[r['game']] = r
            if r.get('control'):
                ctl['n'] += 1
                ctl['same'] += 1 if r['control']['same'] else 0
raw = []
for path in sorted(glob.glob(os.path.join(ROOT, '**', 'rows-*.ndjson.gz'), recursive=True)):
    with gzip.open(path, 'rt') as fh:
        try:
            for l in fh:
                raw.append(json.loads(l))
        except (EOFError, OSError, json.JSONDecodeError):
            pass

DECK = lambda v: abs(v) >= 999


def priced(x):
    """The line's play sample values (k order) with deck-out priced, and the line's deck-out price (None if unseen)."""
    alt = next((s[6] for s in x[10] if s[6] is not None), None)
    vals = {}
    for s in x[10]:
        v = s[1]
        if DECK(v) and not s[2]:
            v = alt
        vals[int(s[0])] = v
    return vals, alt



decs = {}
for x in raw:
    if x[15] is not None:
        decs.setdefault((x[0], x[1]), []).append(x)
D = []
for (g, dec), xs in decs.items():
    if len(xs) < 2:
        continue
    lines, ok = [], True
    for x in xs:
        if DECK(x[7]):
            ok = False
            break
        vals, alt = priced(x)
        more, more_ms, y8, _, _, _ = x[15]
        fix = lambda arr: [alt if DECK(v) else v for v in arr] if arr is not None else None
        y8, more = fix(y8), fix(more)
        if any(v is None for v in (y8 or [None])) or vals.get(0) is None or vals.get(1) is None or any(v is None for v in more) or len(more) < 2 or len(y8) < 8:
            ok = False
            break
        ms = {int(s[0]): s[7] for s in x[10]}
        lines.append((x[8], [vals[0], vals[1], more[0], more[1]], np.mean(y8), ms.get(0, 0), ms.get(1, 0), more_ms))
    if ok:
        D.append((g, lines))

def run_rule(base_n, top_k, extra, pick_top):
    """base_n samples on every line; top_k lines (by the base estimate) get samples up to base_n + extra."""
    reg, smp, ms = [], 0, 0.0
    for g, L in D:
        b = np.array([l[0] for l in L]); V = np.array([l[1] for l in L]); Y = np.array([l[2] for l in L]) + b
        c = np.array([[l[3], l[4], l[5] / 2, l[5] / 2] for l in L])
        n = len(L)
        est = V[:, :base_n].mean(1) + b
        take = np.full(n, base_n)
        if top_k and extra:
            top = np.argsort(-est, kind='stable')[:top_k]
            take[top] = base_n + extra
            est2 = np.array([V[i, :take[i]].mean() for i in range(n)]) + b
            if pick_top:
                pick = top[int(np.argmax(est2[top]))]
            else:
                pick = int(np.argmax(est2))
        else:
            pick = int(np.argmax(est))
        reg.append(Y.max() - Y[pick])
        smp += take.sum()
        ms += sum(c[i, :take[i]].sum() for i in range(n))
    return np.array(reg), smp, ms

games = np.array([g for g, _ in D])
today_r, today_s, today_ms = run_rule(2, 0, 0, False)
def paired(r):
    d = r - today_r
    per = {}
    for g_, x_ in zip(games, d):
        per.setdefault(g_, []).append(x_)
    sums = np.array([sum(t) for t in per.values()]); cnt = np.array([len(t) for t in per.values()])
    m = sums.sum() / cnt.sum()
    return m, np.sqrt(((sums - m * cnt) ** 2).sum()) / cnt.sum()

nl = np.array([len(L) for _, L in D])
P('# Run 3 follow-up: reply-sample allocation rules (paper, from stored samples)')
P(f'{len(D)} decisions with a yardstick; replied lines a decision: mean {nl.mean():.1f}, median {int(np.median(nl))}, '
  f'2 lines {np.mean(nl == 2):.0%}, 3 {np.mean(nl == 3):.0%}, 4+ {np.mean(nl >= 4):.0%}')
P('Regret vs the 8-fresh-deal yardstick (evaluate points); paired vs today with SE clustered by game; samples and ms as a share of today (2 a line).')
P('')
P(f'{"rule":<44} {"regret":>6}  {"vs today":>14}  {"samples":>8}  {"ms":>7}')
rules = [
    ('uniform 1', 1, 0, 0, False),
    ('uniform 2 (today)', 2, 0, 0, False),
    ('uniform 4', 4, 0, 0, False),
    ('1 all, top-2 +1, pick over all', 1, 2, 1, False),
    ('1 all, top-2 +1, pick in top-2', 1, 2, 1, True),
    ('1 all, top-2 +3, pick over all', 1, 2, 3, False),
    ('1 all, top-2 +3, pick in top-2', 1, 2, 3, True),
    ('1 all, top-3 +1, pick over all', 1, 3, 1, False),
    ('1 all, top-3 +1, pick in top-3', 1, 3, 1, True),
    ('1 all, top-3 +3, pick over all', 1, 3, 3, False),
    ('1 all, top-3 +3, pick in top-3', 1, 3, 3, True),
    ('2 all, top-2 +2, pick over all', 2, 2, 2, False),
    ('2 all, top-2 +2, pick in top-2', 2, 2, 2, True),
    ('2 all, top-3 +2, pick in top-3', 2, 3, 2, True),
]
for name, bn, k, e, pt in rules:
    r, s, m = run_rule(bn, k, e, pt)
    pm, pse = paired(r)
    P(f'{name:<44} {r.mean():6.2f}  {pm:+6.2f} +- {pse:4.2f}  {s / today_s:8.0%}  {m / today_ms:7.0%}')
P('')
P('Caveats: paper only, from the same stored deals (k 0-3) the uniform points use; ms counts samples 2 and 3 as half of their stored pair each.')
P('Within a decision, a line\'s k-th sample deal is the same guessHidden(end, k) draw the reply would make, so a real rule would see these exact values.')
print('\n'.join(OUT))
