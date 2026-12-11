"""Corp value net prototype, run 3: the lighter-reply curve (brief: project files
netrunner-ai/corp-value-net/overnight-prototype-brief.md, "Run 3"). Measurement only; numpy.

  python3 scripts/corp-net/train3.py <dir with rows-*.ndjson.gz and the shards' stdout *.txt>

Yardstick: on the decisions collect.ts gave one (YARD_EVERY), each replied line's mean over 8 fresh deals (k 16..23, never
a play deal) plus its bonus. Variants, each scored by regret against it (the yardstick's best line minus the variant's
pick): leaf only; today's reply at 1, 2 and 4 samples (k 0; 0-1; 0-3); the hybrid (sample 0 plus a net correction on
tier A + walk inputs + sample 0, trained by game in 5 folds to predict sample 1, so every decision is scored out of fold).
Deck-out samples (+-1000, no winner) are priced as a game end (the line's own sampledEndWorth, the same for every sample of
the line); a decision with a decked line end, or a decked yardstick sample on a line with no priced play sample, is left out.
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


# ------------------------------------------------------------------------------------------------ the hybrid's training rows (all lines)
def feats(x, v0):
    return np.r_[x[9], x[11], [v0 - x[7]]]


rows_X, rows_y, rows_g = [], [], []
for x in raw:
    if DECK(x[7]) or x[6]:
        continue
    vals, _ = priced(x)
    if vals.get(0) is None or vals.get(1) is None:
        continue
    rows_X.append(feats(x, vals[0]))
    rows_y.append(vals[1] - x[7])
    rows_g.append(x[0])
rows_X, rows_y, rows_g = np.array(rows_X, float), np.array(rows_y, float), np.array(rows_g)


def mlp_fit(X, y, Xv, yv, width=32, epochs=60, lr=1e-3, batch=256, wd=1e-5, patience=8, seed=7):
    ysd = y.std() or 1.0
    nf = X.shape[1]
    rng = np.random.default_rng(seed)
    p = [rng.normal(0, np.sqrt(2 / nf), (nf, width)), np.full(width, 0.1), rng.normal(0, np.sqrt(2 / width), (width, 32)), np.full(32, 0.1), rng.normal(0, np.sqrt(1 / 32), (32, 1)), np.array([y.mean() / ysd])]
    m = [np.zeros_like(q) for q in p]
    v = [np.zeros_like(q) for q in p]
    t = 0

    def fwd(Xb, p):
        z1 = Xb @ p[0] + p[1]
        h1 = np.clip(z1, 0, 1)
        z2 = h1 @ p[2] + p[3]
        h2 = np.clip(z2, 0, 1)
        return z1, h1, z2, h2, (h2 @ p[4] + p[5])[:, 0]

    best, bad = (np.inf, [q.copy() for q in p]), 0
    for _ in range(epochs):
        order = rng.permutation(len(X))
        for b in range(0, len(order), batch):
            ib = order[b:b + batch]
            Xb, yb = X[ib], y[ib] / ysd
            z1, h1, z2, h2, o = fwd(Xb, p)
            go = 2 * (o - yb)[:, None] / len(ib)
            gh2 = go @ p[4].T * ((z2 > 0) & (z2 < 1))
            gh1 = gh2 @ p[2].T * ((z1 > 0) & (z1 < 1))
            grads = [Xb.T @ gh1 + wd * p[0], gh1.sum(0), h1.T @ gh2 + wd * p[2], gh2.sum(0), h2.T @ go + wd * p[4], go.sum(0)]
            t += 1
            for i, g in enumerate(grads):
                m[i] = 0.9 * m[i] + 0.1 * g
                v[i] = 0.999 * v[i] + 0.001 * g * g
                p[i] -= lr * (m[i] / (1 - 0.9 ** t)) / (np.sqrt(v[i] / (1 - 0.999 ** t)) + 1e-8)
        vl = np.sqrt(np.mean((fwd(Xv, p)[4] * ysd - yv) ** 2))
        if vl < best[0] - 1e-4:
            best, bad = (vl, [q.copy() for q in p]), 0
        else:
            bad += 1
            if bad >= patience:
                break
    bp = best[1]
    return lambda Xq: fwd(Xq, bp)[4] * ysd


is_held = lambda g: deals.get(g, {}).get('corp') in held_decks or deals.get(g, {}).get('runner') in held_decks
games = sorted(set(rows_g.tolist()))
train_pool = [g for g in games if not is_held(g)]
perm = np.random.default_rng(12345).permutation(len(train_pool))
FOLDS = 5
fold_of = {train_pool[i]: j % FOLDS for j, i in enumerate(perm)}
models = []
lo, hi = rows_X.min(0), rows_X.max(0)
span = np.where(hi > lo, hi - lo, 1.0)
sc = lambda Z: (Z - lo) / span
Xs = sc(rows_X)
for f in range(FOLDS):
    tr = np.array([fold_of.get(g, -1) not in (-1, f) for g in rows_g])
    games_tr = [g for g in train_pool if fold_of[g] != f]
    val_games = set(games_tr[: max(1, len(games_tr) // 10)])
    va = tr & np.isin(rows_g, list(val_games))
    tr2 = tr & ~va
    models.append(mlp_fit(Xs[tr2], rows_y[tr2], Xs[va], rows_y[va]))
hybrid_of = lambda g: models[fold_of.get(g, 0)]

# ------------------------------------------------------------------------------------------------ the yardstick decisions
dec_lines = {}
for x in raw:
    if x[15] is not None:
        dec_lines.setdefault((x[0], x[1]), []).append(x)
VARIANTS = ['leaf only', 'reply 1 sample', 'reply 2 (today)', 'reply 4 samples', 'hybrid (1 sample + net)']
res = {v: {'regret': [], 'differs': [], 'ms': 0.0} for v in VARIANTS}
pool_of, heldmask, self_regret, game_of = [], [], [], []
ms_r2 = 0.0
left_out = 0
for (g, dec), xs in dec_lines.items():
    if len(xs) < 2:
        continue
    lines = []
    ok = True
    for x in xs:
        if DECK(x[7]):
            ok = False
            break
        vals, alt = priced(x)
        more, more_ms, y8, _, y8b, leaf_ms = x[15]
        fix = lambda arr: [alt if (DECK(v)) else v for v in arr] if arr is not None else None
        y8, y8b, more = fix(y8), fix(y8b), fix(more)
        if any(v is None for v in (y8 or [None])) or vals.get(0) is None or vals.get(1) is None or any(v is None for v in more) or len(more) < 2 or len(y8) < 8:
            ok = False
            break
        ms = {int(s[0]): s[7] for s in x[10]}
        lines.append({'x': x, 'b': x[8], 'base': x[7], 'v': [vals[0], vals[1], more[0], more[1]], 'y8': np.mean(y8), 'y8b': None if y8b is None or any(v is None for v in y8b) else np.mean(y8b), 'ms0': ms.get(0, 0), 'ms1': ms.get(1, 0), 'more_ms': more_ms, 'leaf_ms': leaf_ms, 'walk_ms': x[13][0]})
    if not ok:
        left_out += 1
        continue
    Y = np.array([l['y8'] + l['b'] for l in lines])
    hyb = hybrid_of(g)(sc(np.array([feats(l['x'], l['v'][0]) for l in lines])))
    est = {
        'leaf only': [l['base'] + l['b'] for l in lines],
        'reply 1 sample': [l['v'][0] + l['b'] for l in lines],
        'reply 2 (today)': [np.mean(l['v'][:2]) + l['b'] for l in lines],
        'reply 4 samples': [np.mean(l['v']) + l['b'] for l in lines],
        'hybrid (1 sample + net)': [l['base'] + h + l['b'] for l, h in zip(lines, hyb)],
    }
    cost = {
        'leaf only': sum(l['leaf_ms'] for l in lines),
        'reply 1 sample': sum(l['ms0'] for l in lines),
        'reply 2 (today)': sum(l['ms0'] + l['ms1'] for l in lines),
        'reply 4 samples': sum(l['ms0'] + l['ms1'] + l['more_ms'] for l in lines),
        'hybrid (1 sample + net)': sum(l['ms0'] + l['walk_ms'] + l['leaf_ms'] for l in lines),
    }
    today = int(np.argmax(est['reply 2 (today)']))
    for v in VARIANTS:
        pick = int(np.argmax(est[v]))
        res[v]['regret'].append(Y.max() - Y[pick])
        res[v]['differs'].append(pick != today and est['reply 2 (today)'][pick] != est['reply 2 (today)'][today])
        res[v]['ms'] += cost[v]
    pool_of.append('batch' if g >= 100000 else 'std')
    game_of.append(g)
    heldmask.append(is_held(g))
    if all(l['y8b'] is not None for l in lines):
        Yb = np.array([l['y8b'] + l['b'] for l in lines])
        self_regret.append(Yb.max() - Yb[int(np.argmax(Y))])
        self_regret.append(Y.max() - Y[int(np.argmax(Yb))])

pool_of, heldmask = np.array(pool_of), np.array(heldmask)
n = len(pool_of)
r2ms = res['reply 2 (today)']['ms']
P('# Corp value net prototype, run 3: the lighter-reply curve')
P(f'deals {len(deals)}; control {ctl["same"]}/{ctl["n"]} identical; yardstick decisions scored {n} (left out: {left_out}, a decked line end or an unpriced decked sample); hybrid trained on {len(rows_y)} lines in {FOLDS} folds by game')
P('Regret: the 8-fresh-deal yardstick\'s best line minus the variant\'s pick (reply value given up, Corp points of evaluate); +- 1 SE by decision. Cost: ms a line summed over the scored decisions, as a share of today\'s 2-sample reply.')
P('')


def row(name, m):
    r = np.array(res[name]['regret'])[m]
    dif = np.array(res[name]['differs'])[m]
    return f'{name:<26} regret {r.mean():5.2f} +- {r.std() / np.sqrt(max(1, len(r))):4.2f}   picks differ from today {dif.mean():5.1%}'


P(f'## All ({n} decisions)')
for v in VARIANTS:
    P(row(v, np.ones(n, bool)) + f'   cost {res[v]["ms"] / r2ms:6.1%} of today')
for name, m in [('std pool', pool_of == 'std'), ('batch pool', pool_of == 'batch'), ('held-out decks (std)', heldmask)]:
    P('')
    P(f'## {name} ({int(m.sum())} decisions)')
    for v in VARIANTS:
        P(row(v, m))
P('')
P('## Paired against today (variant regret minus today\'s on the same decisions; +- 1 SE clustered by game)')
ga = np.array(game_of)
base_r = np.array(res['reply 2 (today)']['regret'])
for v in VARIANTS:
    if v == 'reply 2 (today)':
        continue
    d = np.array(res[v]['regret']) - base_r
    per = {}
    for g_, x_ in zip(ga, d):
        per.setdefault(g_, []).append(x_)
    sums = np.array([sum(t) for t in per.values()]); cnt = np.array([len(t) for t in per.values()])
    mean = sums.sum() / cnt.sum()
    se = np.sqrt(((sums - mean * cnt) ** 2).sum()) / cnt.sum()
    P(f'{v:<26} {mean:+5.2f} +- {se:4.2f}   ({len(per)} games)')
P('')
sr = np.array(self_regret)
P(f'## Yardstick self-regret: an 8-sample pick scored against a second 8 fresh deals (both ways): {sr.mean():.2f} +- {sr.std() / np.sqrt(max(1, len(sr))):.2f} ({len(sr) // 2} decisions)')
P('(the yardstick\'s own noise floor: a variant\'s regret near this is as good as this yardstick can tell)')
print('\n'.join(OUT))
