"""Corp value net prototype, run 2 (brief: project files netrunner-ai/corp-value-net/overnight-prototype-brief.md, "Run 2").
Measurement only; numpy (least squares + a hand-rolled MLP with Adam).

  python3 scripts/corp-net/train2.py <dir with rows-*.ndjson.gz and the shards' stdout *.txt> [--quick]

Rows: collect.ts run 2 format. Feature sets: A (tier A, run 1's), W0 (the walk's run prices on the reply's deal 0), Wm
(their mean over deals 0 and 1), and A+W0, A+Wm. Split by GAME (10% held out; STANDARD_HELD_OUT decks never trained on).
Learnable shares subtract the reply's own sampling noise, measured on the held-out rows: per line from the two samples,
per within-decision difference from the two samples' differences (the common deal cancels part of it).
"""
import glob
import gzip
import json
import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
ROOT = sys.argv[1]
QUICK = '--quick' in sys.argv
RNG = np.random.default_rng(12345)
P_OUT = []
P = P_OUT.append


def ts_list(src, name):
    return json.loads(src.split(f'const {name} = ')[1].split(';')[0].replace("'", '"'))


src = open(os.path.join(os.path.dirname(__file__), 'features.ts')).read()
SLOTS, PER, WPER = ts_list(src, 'SLOTS'), ts_list(src, 'PER_SLOT'), ts_list(src, 'WALK_PER_SLOT')
body = src.split('export const FEATURE_NAMES: string[] = [')[1].split('...SLOTS')[0]
A_NAMES = [x.strip().strip("'") for x in body.replace('\n', ' ').split(',') if x.strip()] + [f'{s}.{p}' for s in SLOTS for p in PER]
W_NAMES = [f'w.{s}.{p}' for s in SLOTS[:6] for p in WPER] + ['w.rRest.maxWorth', 'w.rRest.reaches', 'w.rRest.maxBreach', 'w.bestWorth', 'w.secondWorth', 'w.asked']

# ------------------------------------------------------------------------------------------------ load
deals, held_decks, errors = {}, set(), []
ctl = {'n': 0, 'same': 0, 'cn': 0.0, 'plain': 0.0}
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
        if r.get('kind') == 'error':
            errors.append(r)
        if r.get('kind') == 'deal':
            deals[r['game']] = r
            c = r.get('control')
            if c:
                ctl['n'] += 1
                ctl['same'] += 1 if c['same'] else 0
                ctl['cn'] += r['decMs']
                ctl['plain'] += c['decMs']
raw = []
for path in sorted(glob.glob(os.path.join(ROOT, '**', 'rows-*.ndjson.gz'), recursive=True)):
    with gzip.open(path, 'rt') as fh:
        try:
            for l in fh:
                raw.append(json.loads(l))
        except (EOFError, OSError, json.JSONDecodeError) as e:
            errors.append({'file': path, 'error': str(e)[:100]})

DECK = lambda v: abs(v) >= 999
n_raw = len(raw)
base_decked = sum(1 for x in raw if DECK(x[7]))
smp_decked = sum(1 for x in raw for s in x[10] if DECK(s[1]) and not s[2])


def build(mode):
    """Lines kept and their sample values under a deck-out label mode: 'drop' or 'priced'."""
    out = []
    for x in raw:
        if DECK(x[7]):
            continue  # the line end itself decked: no reply is asked of it in a sense worth learning; left out in both modes
        smp = []
        bad = False
        for s in x[10]:
            v = s[1]
            if DECK(v) and not s[2]:
                if mode == 'drop':
                    bad = True
                    break
                v = s[6] if s[6] is not None else v
            smp.append((s[0], v, s[2], s[3], s[4]))
        if not bad:
            out.append((x, smp))
    return out


def arrays(lines):
    L = len(lines)
    d = {
        'game': np.array([x[0] for x, _ in lines]), 'dec': np.array([x[1] for x, _ in lines]), 'capped': np.array([x[6] for x, _ in lines]),
        'base': np.array([x[7] for x, _ in lines], float), 'bonus': np.array([x[8] for x, _ in lines], float),
        'A': np.array([x[9] for x, _ in lines], float), 'W0': np.array([x[11] for x, _ in lines], float), 'W1': np.array([x[12] for x, _ in lines], float),
        'wms': np.array([x[13][0] for x, _ in lines], float), 'rms': np.array([x[14] for x, _ in lines], float),
        'nsmp': np.array([len(s) for _, s in lines]),
    }
    d['Wm'] = (d['W0'] + d['W1']) / 2
    S = np.array([s for _, ss in lines for s in ss], float).reshape(-1, 5)
    d['s_line'] = np.repeat(np.arange(L), d['nsmp'])
    d['s_k'], d['s_val'], d['s_settle'], d['s_gain'], d['s_open'] = S[:, 0], S[:, 1], S[:, 2], S[:, 3], S[:, 4]
    d['y'] = d['s_val'] - d['base'][d['s_line']]
    d['pts'] = d['s_gain'] + d['s_open']
    v01 = np.full((L, 2), np.nan)
    for i, (_, ss) in enumerate(lines):
        for s in ss:
            if s[0] in (0, 1):
                v01[i, int(s[0])] = s[1]
    d['v01'] = v01
    d['lm'] = np.nanmean(v01, axis=1)
    return d


# ------------------------------------------------------------------------------------------------ split and models
def split(d):
    games = sorted(set(d['game'].tolist()))
    dk = {g: (deals.get(g, {}).get('corp'), deals.get(g, {}).get('runner')) for g in games}
    held = [g for g in games if dk[g][0] in held_decks or dk[g][1] in held_decks]
    pool = [g for g in games if g not in set(held)]
    perm = np.random.default_rng(12345).permutation(len(pool))
    n_test = max(1, len(pool) // 10)
    test = [pool[i] for i in perm[:n_test]]
    rest = [pool[i] for i in perm[n_test:]]
    n_val = max(1, len(rest) // 10)
    m = lambda gs: np.isin(d['game'], list(gs))
    return {'train_games': rest[n_val:], 'train': m(rest[n_val:]), 'val': m(rest[:n_val]), 'test': m(test), 'held': m(held), 'n': (len(rest) - n_val, n_val, len(test), len(held))}


def scaler(X, rows):
    lo, hi = X[rows].min(axis=0), X[rows].max(axis=0)
    span = np.where(hi > lo, hi - lo, 1.0)
    return lambda Z: (Z - lo) / span


def smask(d, rows_l, k=None):
    m = rows_l[d['s_line']]
    return m if k is None else m & (d['s_k'] == k)


def lin_fit(X, d, rows_l, target, ridge=1.0):
    sm = smask(d, rows_l)
    A = np.c_[X[d['s_line'][sm]], np.ones(sm.sum())]
    w = np.linalg.solve(A.T @ A + ridge * np.eye(A.shape[1]), A.T @ target[sm])
    return lambda Xq: np.c_[Xq, np.ones(len(Xq))] @ w


def mlp_fit(X, d, rows_l, val_l, target, width=32, width2=32, epochs=60, lr=1e-3, batch=256, wd=1e-5, patience=8, seed=7):
    sm = np.nonzero(smask(d, rows_l))[0]
    vm = np.nonzero(smask(d, val_l))[0]
    Xs, ys = X[d['s_line'][sm]], target[sm]
    Xv, yv = X[d['s_line'][vm]], target[vm]
    ysd = ys.std() or 1.0
    nf = X.shape[1]
    rng = np.random.default_rng(seed)
    p = [rng.normal(0, np.sqrt(2 / nf), (nf, width)), np.full(width, 0.1), rng.normal(0, np.sqrt(2 / width), (width, width2)), np.full(width2, 0.1), rng.normal(0, np.sqrt(1 / width2), (width2, 1)), np.array([ys.mean() / ysd])]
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
    for ep in range(epochs):
        order = rng.permutation(len(Xs))
        for b in range(0, len(order), batch):
            ib = order[b:b + batch]
            Xb, yb = Xs[ib], ys[ib] / ysd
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


# ------------------------------------------------------------------------------------------------ metrics
def groups_of(d, rows_l):
    g = {}
    for i in np.nonzero(rows_l & (d['nsmp'] == 2) & (d['capped'] == 0))[0]:
        g.setdefault((d['game'][i], d['dec'][i]), []).append(i)
    return [np.array(v) for v in g.values() if len(v) >= 2]


def noise(d, rows_l):
    """The reply's own noise on these rows: per line (2-sample mean) and per within-decision difference of 2-sample means."""
    ok = rows_l & (d['nsmp'] == 2)
    v = d['v01'][ok]
    line = np.mean((v[:, 0] - v[:, 1]) ** 2) / 4
    dd = []
    for g in groups_of(d, rows_l):
        v = d['v01'][g]
        iu = np.triu_indices(len(g), 1)
        d0 = (v[:, 0][:, None] - v[:, 0][None, :])[iu]
        d1 = (v[:, 1][:, None] - v[:, 1][None, :])[iu]
        dd.extend((d0 - d1).tolist())
    return line, float(np.mean(np.square(dd)) / 4)


def evaluate(d, pred_l, rows_l):
    sm = smask(d, rows_l)
    srmse = float(np.sqrt(np.mean((pred_l[d['s_line'][sm]] - d['y'][sm]) ** 2)))
    s1 = smask(d, rows_l, 1)
    s1rmse = float(np.sqrt(np.mean((pred_l[d['s_line'][s1]] - d['y'][s1]) ** 2)))
    ok = rows_l & (d['nsmp'] == 2)
    lmse = float(np.mean((pred_l[ok] - (d['lm'][ok] - d['base'][ok])) ** 2))
    errs, agree, regret, n = [], 0, [], 0
    for g in groups_of(d, rows_l):
        est = d['base'][g] + pred_l[g] + d['bonus'][g]
        obs = d['lm'][g] + d['bonus'][g]
        iu = np.triu_indices(len(g), 1)
        errs.extend(((est[:, None] - est[None, :]) - (obs[:, None] - obs[None, :]))[iu].tolist())
        a, b = int(np.argmax(est)), int(np.argmax(obs))
        n += 1
        agree += 1 if (a == b or obs[a] == obs[b]) else 0
        regret.append(obs[b] - obs[a])
    return {'s': srmse, 's1': s1rmse, 'lmse': lmse, 'dmse': float(np.mean(np.square(errs))), 'agree': agree / max(1, n), 'regret': float(np.mean(regret)), 'n': n}


def line(name, e, ref_const, ref_leaf, nz):
    lshare = (ref_const['lmse'] - e['lmse']) / (ref_const['lmse'] - nz[0])
    dshare = (ref_leaf['dmse'] - e['dmse']) / (ref_leaf['dmse'] - nz[1])
    return f"{name:<20} sample {e['s']:6.2f} | deal-1 sample {e['s1']:6.2f} | line-mean {np.sqrt(e['lmse']):6.2f} | diff {np.sqrt(e['dmse']):6.2f} | learnable: line {lshare:6.1%}, diff {dshare:6.1%} | pick {e['agree']:5.1%} regret {e['regret']:5.2f}"


def residuals(d, pred_l, rows_l):
    sm = smask(d, rows_l)
    res = pred_l[d['s_line']] - d['y']
    out = {}
    for name, m in [('steal (pts>0)', d['pts'] > 0), ('game end', d['s_settle'] > 0), ('quiet', (d['pts'] == 0) & (d['s_settle'] == 0))]:
        mm = m & sm
        out[name] = (int(mm.sum()), float(res[mm].mean()) if mm.any() else float('nan'))
    return out


# ------------------------------------------------------------------------------------------------ run
t0 = time.time()
P('# Corp value net prototype, run 2: walk inputs')
P('implementation: numpy (least squares ridge 1; MLP n -> 32 -> 32 -> 1, clipped ReLU, Adam, plain squared error, early stop on 10% of training games)')
P('')
P('## Data and cost')
P(f'deals {len(deals)}; replied lines {n_raw}; lines whose END is decked (base +-1000, left out in every mode) {base_decked}; deck-out samples (+-1000, no winner) {smp_decked}')
if ctl['n']:
    P(f"control arm: {ctl['same']}/{ctl['n']} deals identical; decision time patched vs plain {ctl['cn'] / max(1, ctl['plain']) - 1:+.1%}")
if errors:
    P(f'errors: {len(errors)} (first: {json.dumps(errors[0])[:300]})')
allw = np.array([x[13][0] for x in raw], float)
allr = np.array([x[14] for x in raw], float)
ok = allr > 0
ratio = allw[ok] / allr[ok]
P(f'walk inputs (deal 0) per line end: mean {allw.mean():.1f} ms, p95 {np.percentile(allw, 95):.1f} ms, max {allw.max():.0f} ms; the line\'s 2-sample reply: mean {allr.mean():.1f} ms')
P(f'walk / reply time per line: total {allw[ok].sum() / allr[ok].sum():.1%}; per line mean {ratio.mean():.1%}, median {np.median(ratio):.1%}, p95 {np.percentile(ratio, 95):.1%}')
byd = {}
for x, w, r in zip(raw, allw, allr):
    dd = deals.get(x[0], {})
    for deck in (dd.get('corp'), dd.get('runner')):
        if deck:
            a = byd.setdefault(deck, [0.0, 0.0])
            a[0] += w
            a[1] += r
worst = sorted(((a[0] / max(a[1], 1e-9), k) for k, a in byd.items()), reverse=True)[:5]
P('worst decks (walk / reply time): ' + ', '.join(f'{k} {v:.1%}' for v, k in worst))

modes = {}
for mode in ['drop', 'priced']:
    d = arrays(build(mode))
    sp = split(d)
    modes[mode] = (d, sp)
d, sp = modes['priced']
P(f"lines kept: drop {len(modes['drop'][0]['base'])}, priced {len(d['base'])}; games train/val/test/held-deck {sp['n']}")
P(f"label (value - base), priced: mean {d['y'].mean():.2f} SD {d['y'].std():.2f}; drop: mean {modes['drop'][0]['y'].mean():.2f} SD {modes['drop'][0]['y'].std():.2f}")

for mode in ['drop', 'priced']:
    d, sp = modes[mode]
    nz = noise(d, sp['test'])
    P('')
    P(f'## Held-out games, deck-out labels {mode} (noise: line-mean SD {np.sqrt(nz[0]):.2f}, within-decision diff SD {np.sqrt(nz[1]):.2f})')
    P('("deal-1 sample": error on sample 1 only, whose deal no walk input saw; "learnable": share of the variance above the reply\'s own noise that the model explains, line value vs a constant, differences vs the leaf alone)')
    zero = np.zeros(len(d['base']))
    const = np.full(len(d['base']), d['y'][smask(d, sp['train'])].mean())
    e_leaf, e_const = evaluate(d, zero, sp['test']), evaluate(d, const, sp['test'])
    P(line('leaf only', e_leaf, e_const, e_leaf, nz))
    P(line('constant', e_const, e_const, e_leaf, nz))
    sets = {'A': d['A'], 'W0': d['W0'], 'Wm': d['Wm'], 'A+W0': np.c_[d['A'], d['W0']], 'A+Wm': np.c_[d['A'], d['Wm']]}
    if mode == 'drop' or QUICK:
        sets = {'A': sets['A'], 'A+W0': sets['A+W0']}
    preds = {}
    for name, Xr in sets.items():
        X = scaler(Xr, sp['train'])(Xr)
        lp = lin_fit(X, d, sp['train'], d['y'])(X)
        P(line(f'{name} linear', evaluate(d, lp, sp['test']), e_const, e_leaf, nz))
        npd = mlp_fit(X, d, sp['train'], sp['val'], d['y'])(X)
        preds[name] = (npd, X)
        P(line(f'{name} net', evaluate(d, npd, sp['test']), e_const, e_leaf, nz))
    for name in preds:
        r = residuals(d, preds[name][0], sp['test'])
        P(f"residual {name:<6}: " + '; '.join(f'{k} n {n} mean {m:+.2f}' for k, (n, m) in r.items()))
    if mode == 'priced':
        PRICED = preds

d, sp = modes['priced']
nz = noise(d, sp['test'])
zero = np.zeros(len(d['base']))
const = np.full(len(d['base']), d['y'][smask(d, sp['train'])].mean())
e_leaf, e_const = evaluate(d, zero, sp['test']), evaluate(d, const, sp['test'])
P('')
P('## Held-out decks (priced labels)')
if not sp['held'].any():
    P('none in this data')
else:
  nzh = noise(d, sp['held'])
  eh_leaf, eh_const = evaluate(d, zero, sp['held']), evaluate(d, const, sp['held'])
  P(line('leaf only', eh_leaf, eh_const, eh_leaf, nzh))
  for name in ['A', 'A+W0']:
      P(line(f'{name} net', evaluate(d, PRICED[name][0], sp['held']), eh_const, eh_leaf, nzh))

P('')
P('## Stolen points as a second target (A+W0 net; points = Runner agenda points scored in the sample + open-remote agendas counted)')
XA = PRICED['A+W0'][1]
pts_fn = mlp_fit(XA, d, sp['train'], sp['val'], d['pts'])
pts_l = pts_fn(XA)
st = smask(d, sp['test'])
pp, pa = pts_l[d['s_line'][st]], d['pts'][st]
P(f"held-out: points mean {pa.mean():.3f}, share of samples with points {(pa > 0).mean():.1%}; RMSE net {np.sqrt(np.mean((pp - pa) ** 2)):.3f} vs constant {np.sqrt(np.mean((pa.mean() - pa) ** 2)):.3f}")
edges = np.percentile(pp, np.linspace(0, 100, 11))
cal = []
for i in range(10):
    m = (pp >= edges[i]) & (pp <= edges[i + 1] if i == 9 else pp < edges[i + 1])
    if m.any():
        cal.append(f'{pp[m].mean():.2f}->{pa[m].mean():.2f}')
P('calibration by decile (predicted -> actual): ' + ', '.join(cal))
Xs = np.c_[XA, np.clip(pts_l, 0, None)[:, None] / max(1e-9, np.clip(pts_l, 0, None)[sp['train']].max())]
stage = mlp_fit(Xs, d, sp['train'], sp['val'], d['y'])(Xs)
P(line('A+W0 + points stage', evaluate(d, stage, sp['test']), e_const, e_leaf, nz))
r = residuals(d, stage, sp['test'])
P('residual with stage: ' + '; '.join(f'{k} n {n} mean {m:+.2f}' for k, (n, m) in r.items()))

P('')
P('## Picks scored on deal 1 only (priced labels, held-out games): a pick made without deal 1, valued on deal 1\'s sample')
P('(a fair read of the 2-sample yardstick\'s own noise: "reply, deal 0" is today\'s reply cut to one sample; regret = deal-1 value of the deal-1 best line minus that of the pick)')
def deal1(score_l):
    agree, regret, n = 0, [], 0
    for g in groups_of(d, sp['test']):
        v1 = d['v01'][g, 1] + d['bonus'][g]
        a, b = int(np.argmax(score_l[g])), int(np.argmax(v1))
        n += 1
        agree += 1 if v1[a] == v1[b] else 0
        regret.append(v1[b] - v1[a])
    return agree / max(1, n), float(np.mean(regret)), n
pol = {'leaf only': d['base'] + d['bonus'], 'reply, deal 0 (1 sample)': d['v01'][:, 0] + d['bonus'], 'A net': d['base'] + PRICED['A'][0] + d['bonus'], 'A+W0 net': d['base'] + PRICED['A+W0'][0] + d['bonus'], 'A+W0 + points stage': d['base'] + stage + d['bonus']}
for name, sc in pol.items():
    a, r, n = deal1(sc)
    P(f'{name:<26} same line as deal 1\'s best {a:5.1%}  regret {r:5.2f}  ({n} decisions)')

P('')
P('## Learning curve (A+W0 net, priced labels, held-out games)')
Xr = np.c_[d['A'], d['W0']]
for frac in ([0.5, 1.0] if QUICK else [0.25, 0.5, 1.0]):
    k = max(1, int(len(sp['train_games']) * frac))
    sub = np.isin(d['game'], sp['train_games'][:k])
    X = scaler(Xr, sub)(Xr)
    pr = PRICED['A+W0'][0] if frac == 1.0 else mlp_fit(X, d, sub, sp['val'], d['y'])(X)
    P(line(f'{int(frac * 100)}% ({k} games)', evaluate(d, pr, sp['test']), e_const, e_leaf, nz))

P('')
P('## Feature groups (A+W0 net: held-out sample RMSE and diff RMSE rise when the group is shuffled across rows)')
names = A_NAMES + W_NAMES
idx = {n: i for i, n in enumerate(names)}
groups = {'A corp globals': A_NAMES[:12], 'A runner globals': A_NAMES[12:35], 'A valuation parts': [n for n in A_NAMES if n.startswith('v')]}
for s in SLOTS:
    groups[f'A slot {s}'] = [n for n in A_NAMES if n.startswith(s + '.')]
for s in SLOTS[:6]:
    groups[f'W slot {s}'] = [n for n in W_NAMES if n.startswith(f'w.{s}.')]
groups['W rest + best'] = W_NAMES[-6:]
fn = mlp_fit(XA, d, sp['train'], sp['val'], d['y'])
b = evaluate(d, fn(XA), sp['test'])
rows = np.nonzero(sp['test'])[0]
for gname, cols in groups.items():
    Xp = XA.copy()
    ci = [idx[c] for c in cols]
    sh = RNG.permutation(rows)
    Xp[np.ix_(rows, ci)] = XA[np.ix_(sh, ci)]
    e = evaluate(d, fn(Xp), sp['test'])
    P(f'{gname:<20} {len(ci):>3}  sample {e["s"] - b["s"]:+.3f}  diff {np.sqrt(e["dmse"]) - np.sqrt(b["dmse"]):+.3f}')

P('')
P(f'(trained in {time.time() - t0:.0f} s)')
print('\n'.join(P_OUT))
