"""Value net V1, P1 (paper gate): LightGBM P(Corp win) on the Corp-view board, trained on the teacher games' path boards.

Spec and bars: /mnt/project-files/netrunner-ai/teacher-run/value-net-step0.md (Corp coordinator ruling 12-17 03:39Z).
Data: value-features.ts (OUT.x.f32 / rows.tsv / names.json), the N1 line rows (features.ts) for the pick checks, and
N1's game-fold out-of-fold predictions (train.py --save-oof) for the causal anchor.

  python3 scripts/teacher-net/value_train.py --data /tmp/tv/data --lines /tmp/tn/data --n1oof /tmp/tv/n1oof.tsv --out p1.json
"""
import argparse
import json

import lightgbm as lgb
import numpy as np
import pandas as pd

ap = argparse.ArgumentParser()
ap.add_argument('--data', required=True)
ap.add_argument('--lines', required=True)
ap.add_argument('--n1oof', default='')
ap.add_argument('--folds', type=int, default=10)
ap.add_argument('--deck-folds', type=int, default=5)
ap.add_argument('--boot', type=int, default=200)
ap.add_argument('--lambdas', default='1,2,4,8,16,32,64')
ap.add_argument('--leaves', type=int, default=15)
ap.add_argument('--min-data', type=int, default=500)
ap.add_argument('--out', default='')
ap.add_argument('--export', default='')
ap.add_argument('--seed', type=int, default=1)
args = ap.parse_args()
RNG = np.random.default_rng(args.seed)


def log(*a):
    print(*a, flush=True)


names = json.load(open(args.data + '.names.json'))
R = pd.read_csv(args.data + '.rows.tsv', sep='\t')
X = np.fromfile(args.data + '.x.f32', dtype=np.float32).reshape(len(R), len(names)).astype(np.float64)
y = R.win.values.astype(float)
seed = R.seed.values.astype(np.int64)
path = R.path.values == 1
log(f'{len(R)} boards, {path.sum()} on the path ({(R.kind[path] == "root").sum()} roots), {R.seed.nunique()} games, {len(names)} inputs, Corp win {y[path].mean():.3f}')
col = {n: i for i, n in enumerate(names)}


def logloss(p, yy):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return -(yy * np.log(p) + (1 - yy) * np.log(1 - p))


def by_game(vals, mask, s=None):
    """Mean over rows with an SE from resampling games."""
    s = seed if s is None else s
    m = mask & np.isfinite(vals)
    ug, gi = np.unique(s[m], return_inverse=True)
    tot, n = np.bincount(gi, vals[m]), np.bincount(gi)
    est = tot.sum() / n.sum()
    reps = [tot[k].sum() / n[k].sum() for k in (RNG.integers(0, len(ug), len(ug)) for _ in range(args.boot))]
    return float(est), float(np.std(reps)), int(m.sum())


def fmt(e, k=1.0, d=3):
    return f'{e[0] * k:+.{d}f} ± {e[1] * k:.{d}f}'


def auc(p, yy):
    o = np.argsort(p)
    r = np.empty(len(p))
    r[o] = np.arange(1, len(p) + 1)
    npos = yy.sum()
    nneg = len(yy) - npos
    return float((r[yy == 1].sum() - npos * (npos + 1) / 2) / max(1, npos * nneg))


def fit_gbm(A, yy, groups):
    ug = np.unique(groups)
    val = np.isin(groups, RNG.choice(ug, max(1, len(ug) // 10), replace=False))
    params = dict(objective='binary', learning_rate=0.05, num_leaves=args.leaves, min_data_in_leaf=args.min_data, feature_fraction=0.8,
                  bagging_fraction=0.8, bagging_freq=1, lambda_l2=10.0, verbose=-1, seed=args.seed, num_threads=4)
    b = lgb.train(params, lgb.Dataset(A[~val], yy[~val]), 3000, valid_sets=[lgb.Dataset(A[val], yy[val])],
                  callbacks=[lgb.early_stopping(100, verbose=False)])
    return b


def fit_logit(A, yy, l2=1e-3, it=30):
    """Plain logistic regression by Newton steps (the baseline)."""
    mu, sd = A.mean(0), A.std(0) + 1e-9
    Z = np.hstack([np.ones((len(A), 1)), (A - mu) / sd])
    b = np.zeros(Z.shape[1])
    for _ in range(it):
        p = 1 / (1 + np.exp(-Z @ b))
        g = Z.T @ (p - yy) + l2 * b
        H = (Z * (p * (1 - p))[:, None]).T @ Z + l2 * np.eye(len(b))
        b -= np.linalg.solve(H, g)
    return lambda B: 1 / (1 + np.exp(-np.hstack([np.ones((len(B), 1)), (B - mu) / sd]) @ b))


def onehot(vals, cats):
    return (np.asarray(vals, dtype=object)[:, None] == np.array(cats, dtype=object)[None, :]).astype(float)


corps, runners = sorted(R.corp.unique()), sorted(R.runner.unique())
base_cols = np.column_stack([R.turn, R.cScore, R.rScore, R.credits, R.rd, R.runnerPlanner]).astype(float)
B_game = np.hstack([base_cols, onehot(R.corp.values, corps[1:]), onehot(R.runner.values, runners[1:])])
B_deck = np.hstack([base_cols, onehot(R.runner.values, runners[1:])])


def cross(fold_of, k, base_X, label):
    """Out-of-fold V and baseline predictions for every board (path or not), plus each row's fold model."""
    fold = np.array([fold_of[s] for s in seed])
    v, bp = np.full(len(R), np.nan), np.full(len(R), np.nan)
    models = {}
    for f in range(k):
        tr, te = (fold != f) & path, fold == f
        if not te.any():
            continue
        m = fit_gbm(X[tr], y[tr], seed[tr])
        models[f] = m
        v[te] = m.predict(X[te])
        bp[te] = fit_logit(base_X[tr], y[tr])(base_X[te])
        log(f'  {label} fold {f}: {tr.sum()} train boards, {m.best_iteration} trees')
    return v, bp, fold, models


def calib_slope(p, yy):
    z = np.log(np.clip(p, 1e-6, 1 - 1e-6) / np.clip(1 - p, 1e-6, 1))
    f = fit_logit(z[:, None], yy, l2=0)
    # slope on the raw logit: refit without standardising
    b = np.zeros(2)
    Z = np.column_stack([np.ones(len(z)), z])
    for _ in range(30):
        q = 1 / (1 + np.exp(-Z @ b))
        b -= np.linalg.solve((Z * (q * (1 - q))[:, None]).T @ Z + 1e-9 * np.eye(2), Z.T @ (q - yy))
    del f
    return float(b[1])


BUCKETS = [('T1-4', 1, 4), ('T5-8', 5, 8), ('T9-12', 9, 12), ('T13+', 13, 999)]
turn = R.turn.values
out = {}


def fit_report(v, bp, label):
    m = path & np.isfinite(v)
    d = logloss(bp, y) - logloss(v, y)
    res = {'loglossV': by_game(logloss(v, y), m), 'loglossBase': by_game(logloss(bp, y), m), 'gain': by_game(d, m),
           'calibSlope': calib_slope(v[m], y[m]), 'aucV': auc(v[m], y[m]), 'aucBase': auc(bp[m], y[m]), 'byTurn': {}}
    for nm, lo, hi in BUCKETS:
        mb = m & (turn >= lo) & (turn <= hi)
        res['byTurn'][nm] = {'n': int(mb.sum()), 'aucV': auc(v[mb], y[mb]), 'aucBase': auc(bp[mb], y[mb]), 'gain': by_game(d, mb)}
    log(f'== {label}: log-loss V {res["loglossV"][0]:.4f} base {res["loglossBase"][0]:.4f}, gain {fmt(res["gain"], 1, 4)}; AUC V {res["aucV"]:.3f} base {res["aucBase"]:.3f}; calibration slope {res["calibSlope"]:.2f}')
    for nm, r in res['byTurn'].items():
        log(f'   {nm:6s} n={r["n"]:6d} AUC V {r["aucV"]:.3f} base {r["aucBase"]:.3f} gain {fmt(r["gain"], 1, 4)}')
    return res


perm = RNG.permutation(np.unique(seed))
fold_game = {g: i % args.folds for i, g in enumerate(perm)}
v, bp, fold, models = cross(fold_game, args.folds, B_game, 'game folds')
out['gameFolds'] = fit_report(v, bp, f'{args.folds} folds by game')
if args.deck_folds:
    dperm = RNG.permutation(corps)
    fd = {d: i % args.deck_folds for i, d in enumerate(dperm)}
    fold_deck = {g: fd[c] for g, c in zip(seed, R.corp.values)}
    vd, bpd, _, _ = cross(fold_deck, args.deck_folds, B_deck, 'deck folds')
    out['deckFolds'] = fit_report(vd, bpd, f'{args.deck_folds} folds by Corp deck ({len(corps)} decks; base without Corp deck)')


def predict_fold(A, rows_fold):
    p = np.full(len(A), np.nan)
    for f, m in models.items():
        s = rows_fold == f
        if s.any():
            p[s] = m.predict(A[s])
    return p


# ---- (b) PACED: +1 agenda in HQ with agendas drawn held fixed, on path roots, by turn bucket (game-fold models)
roots = path & (R.kind.values == 'root')
Xp = X.copy()
for c, dlt in (('hq_n', 1), ('hq_agenda', 1), ('v_hqAgendas', 1), ('hq_pts', 2)):
    Xp[:, col[c]] += dlt
vp = predict_fold(Xp, fold)
out['paced'] = {}
log('== PACED: V(+1 agenda in HQ, drawn fixed) - V, path roots (win %)')
for nm, lo, hi in BUCKETS:
    mb = roots & (turn >= lo) & (turn <= hi)
    e = by_game(vp - v, mb)
    out['paced'][nm] = e
    log(f'   {nm:6s} {fmt(e, 100, 2)} pts (n={e[2]})')

# ---- pick checks on the N1 line rows (the 1x pickable set), joined by dec + line
L = pd.read_csv(args.lines + '.rows.tsv', sep='\t', usecols=['seed', 'dec', 'line', 'turn', 'pickable', 'negative', 'one', 'oneN', 't4', 'tA4', 'tB4', 'tN4', 'installsAgenda'])
L = L[(L.pickable == 1) & (L.negative == 0) & L.one.notna()].reset_index(drop=True)
L['in1x'] = (L.oneN == L.groupby('dec').oneN.transform('max'))
L = L[L.in1x].reset_index(drop=True)
lines = pd.DataFrame({'dec': R.dec.values, 'line': R.line.values, 'v': v})
lines = lines[R.kind.values == 'line']
L = L.merge(lines, on=['dec', 'line'], how='inner')
if args.n1oof:
    n1 = pd.read_csv(args.n1oof, sep='\t')
    L = L.merge(n1, on=['dec', 'line'], how='left')
L = L[L.groupby('dec').dec.transform('size') >= 2].reset_index(drop=True)
dc, dec = np.unique(L.dec.values, return_inverse=True)
ND = dec.max() + 1
gdec = np.zeros(ND, dtype=np.int64)
gdec[dec] = L.seed.values
tdec = np.zeros(ND)
tdec[dec] = L.turn.values
log(f'pick checks: {len(L)} in-set lines, {ND} decisions, {L.seed.nunique()} games')


def argmax_by_dec(score):
    order = np.lexsort((-score, dec))
    first = np.ones(len(order), bool)
    first[1:] = dec[order][1:] != dec[order][:-1]
    o = np.full(ND, -1)
    o[dec[order][first]] = order[first]
    return o


one, V = L.one.values.astype(float), L.v.values
tA, tB = L.tA4.values.astype(float), L.tB4.values.astype(float)
halves = L.tN4.values >= 2
ins = L.installsAgenda.values == 1
has_ins = np.zeros(ND, bool)
has_ins[dec[ins]] = True


def regret(pick):
    a, b = np.where(halves, tA, -np.inf), np.where(halves, tB, -np.inf)
    bA, bB = argmax_by_dec(a), argmax_by_dec(b)
    r = 0.5 * ((tB[bA] - tB[pick]) + (tA[bB] - tA[pick]))
    return np.where(halves[pick] & halves[bA] & halves[bB], r, np.nan)


allD = np.ones(ND, bool)
p1x = argmax_by_dec(one)
reg1x = regret(p1x)
dV = lambda p: (V[p] - V[p1x]) * 100  # noqa: E731  win-% points per decision, V's own belief


def per_game(vals):
    """Sum per game of per-decision values, mean over games with an SE from resampling games."""
    ug, gi = np.unique(gdec, return_inverse=True)
    s = np.bincount(gi, np.nan_to_num(vals))
    reps = [s[RNG.integers(0, len(ug), len(ug))].mean() for _ in range(args.boot)]
    return float(s.mean()), float(np.std(reps)), len(ug)


# within-decision install v hold contrast (report): mean V of install lines minus non-install lines, by turn
out['installVsHold'] = {}
both = np.zeros(ND, bool)
both[dec[~ins]] = True
both &= has_ins
vi = np.bincount(dec, np.where(ins, V, 0), ND) / np.maximum(1, np.bincount(dec, ins, ND))
vh = np.bincount(dec, np.where(~ins, V, 0), ND) / np.maximum(1, np.bincount(dec, ~ins, ND))
log('== V(install lines) - V(non-install lines), same decision (win %)')
for nm, lo, hi in BUCKETS:
    mb = both & (tdec >= lo) & (tdec <= hi)
    e = by_game((vi - vh) * 100, mb, gdec)
    out['installVsHold'][nm] = e
    log(f'   {nm:6s} {fmt(e, 1, 2)} (n={e[2]})')

# ---- (c) causal anchor: V's predicted per-game win shift for N1's pick v the 1x pick (P2 measured +0.9 ± 0.6)
if args.n1oof:
    n1s = L.pred.values
    ok = np.isfinite(n1s)
    pn1 = argmax_by_dec(np.where(ok, n1s, -np.inf))
    good = np.zeros(ND, bool)
    good[dec[ok]] = True
    e = per_game(np.where(good, dV(pn1), 0))
    out['anchor'] = {'predictedN1ShiftPerGame': e, 'n1InstallRate': by_game(ins[pn1].astype(float), has_ins & good, gdec),
                     'oneXInstallRate': by_game(ins[p1x].astype(float), has_ins & good, gdec), 'n1ChangesPick': float((pn1 != p1x)[good].mean())}
    log(f'== ANCHOR: V predicts N1 picks shift Corp win by {fmt(e, 1, 2)} pts/game over {e[2]} games (P2 measured +0.9 ± 0.6; bar >= -0.3)'
        f'; N1 install {out["anchor"]["n1InstallRate"][0]*100:.1f}% v 1x {out["anchor"]["oneXInstallRate"][0]*100:.1f}%, changes {out["anchor"]["n1ChangesPick"]*100:.1f}% of picks')

# ---- (d) λ grid: pick = argmax one + λ (V - V of the decision) * 100, λ in points per win-% point
out['lambda'] = []
log('== lambda grid (pick = one + lambda * 100 * V; lambda in points per win-% point)')
log(f'   1x: install {by_game(ins[p1x].astype(float), has_ins, gdec)[0]*100:.1f}%  regret {fmt(by_game(reg1x, allD, gdec))}')
for lam in [float(x) for x in args.lambdas.split(',')]:
    p = argmax_by_dec(one + lam * 100 * V)
    r = {'lambda': lam, 'install': by_game(ins[p].astype(float), has_ins, gdec), 'installMinus1x': by_game(ins[p].astype(float) - ins[p1x].astype(float), has_ins, gdec),
         'regret': by_game(regret(p), allD, gdec), 'regretMinus1x': by_game(regret(p) - reg1x, allD, gdec),
         'changes1x': float((p != p1x).mean()), 'predictedPerGame': per_game(dV(p))}
    out['lambda'].append(r)
    log(f'   λ={lam:5g}: install {r["install"][0]*100:5.1f}% ({fmt(r["installMinus1x"], 100, 1)} v 1x), regret {fmt(r["regret"])} ({fmt(r["regretMinus1x"])} v 1x), '
        f'changes {r["changes1x"]*100:4.1f}% of picks, V-predicted {fmt(r["predictedPerGame"], 1, 2)} pts/game')

if args.out:
    json.dump(out, open(args.out, 'w'), indent=1)
    log('wrote', args.out)
