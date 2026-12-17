"""
Teacher net N1 (teacher-run/net-step0.md + net-step0-ruling.md): learn the teacher's line value inside a decision.
Measurement first (P1); --export writes the weights for play.

Rows: scripts/teacher-net/features.ts (OUT.x.f32, OUT.rows.tsv, OUT.names.json). Only pickable lines train and score
(they are the lines the play-side net re-ranks). Inside each decision, inputs and targets are centred on the decision's
pickable lines (only order inside a decision decides the pick). Inputs: centred board encoding + centred 1x estimate.
Target: centred teacher mean, weight 1 / (SE^2 + s0^2).

Models: L (ridge), M (MLP, one hidden layer, tanh, Adam, weight decay, early stop on an inner split by game).
P1 (out of fold): 10 folds by game seed, plus deck-grouped folds (3 Corp decks out each). For each held-out decision:
  - delta = teacher mean of the model's pick - teacher mean of the 1x pick (full means; picks never saw these labels)
  - split-half regret of each pick: B(bestA) - B(pick), averaged with the halves swapped (the same halves for 1x and net)
  - overshoot: the model's centred value of its argmax line - the held-out centred teacher mean of that line
Slices: argmax line installs an agenda / HQ holds an agenda at its end; Runner planner on / off; turn <=5, 6-12, 13+.
SEs: whole games resampled.

  python3 scripts/teacher-net/train.py --data /tmp/tn/data [--folds 10] [--deck-folds 5] [--out DIR] [--export W.json]
"""
import argparse
import json
import time

import numpy as np
import pandas as pd

ap = argparse.ArgumentParser()
ap.add_argument('--data', required=True)
ap.add_argument('--folds', type=int, default=10)
ap.add_argument('--deck-folds', type=int, default=5)
ap.add_argument('--hidden', type=int, default=64)
ap.add_argument('--epochs', type=int, default=40)
ap.add_argument('--wd', type=float, default=1e-4)
ap.add_argument('--s0', type=float, default=2.0, help='label noise floor in the weight 1/(SE^2+s0^2)')
ap.add_argument('--boot', type=int, default=300)
ap.add_argument('--models', default='L,M')
ap.add_argument('--out', default='')
ap.add_argument('--export', default='')
ap.add_argument('--save-oof', default='', help='write the game-fold out-of-fold predictions (dec, line, pred) of the last model to this tsv')
ap.add_argument('--seed', type=int, default=1)
ap.add_argument('--deals', default='4+', help="teacher deals the target and the scores read: '4+' (not phase 1's deals 0-3, red team S1) or 'all'")
ap.add_argument('--rows', default='set', help="'set': train and centre on the 1x pickable set only (the lines play re-ranks); 'all': every replied line, picks still within the set")
args = ap.parse_args()
RNG = np.random.default_rng(args.seed)
T0 = time.time()


def log(*a):
    print(f'[{time.time() - T0:6.0f}s]', *a, flush=True)


# ----------------------------------------------------------------------------------------------------------- data
names = json.load(open(args.data + '.names.json'))
R = pd.read_csv(args.data + '.rows.tsv', sep='\t')
X = np.fromfile(args.data + '.x.f32', dtype=np.float32).reshape(len(R), len(names)).astype(np.float64)
keep = (R.pickable == 1) & (R.negative == 0) & R.one.notna()
R, X = R[keep].reset_index(drop=True), X[keep.values]
# The 1x pickable set (runnerReply.ts topBudget: the top k by first sample plus pinned lines get the extras; the rest
# stay on 1 sample and are never picked): the lines with the decision's largest phase-1 sample count (red team M1)
R['in1x'] = (R.oneN == R.groupby('dec').oneN.transform('max')).astype(int)
if args.deals == '4+':
    R['t'], R['tA'], R['tB'], R['tSE'], R['tN'] = R.t4, R.tA4, R.tB4, R.tSE4, R.tN4
    bad = R[(R.in1x == 1) | (args.rows == 'all')].groupby('dec').tN.min()
    ok_dec = set(bad[bad > 0].index)
    m = R.dec.isin(ok_dec).values
    log(f'deals 4+: {len(bad) - len(ok_dec)} decisions dropped (a line with no deal past 3)')
    R, X = R[m].reset_index(drop=True), X[m]
if args.rows == 'set':
    m = (R.in1x == 1).values
    R, X = R[m].reset_index(drop=True), X[m]
# decisions with at least 2 pickable lines
dec_codes, dec = np.unique(R.dec.values, return_inverse=True)
cnt = np.bincount(dec)
ok = cnt[dec] >= 2
R, X, dec = R[ok].reset_index(drop=True), X[ok], dec[ok]
dec_codes, dec = np.unique(R.dec.values, return_inverse=True)
ND = dec.max() + 1
cnt = np.bincount(dec)
log(f'{len(R)} lines, {ND} decisions, {R.seed.nunique()} games, {len(names)} inputs')


def dmean(a):
    """Each row's decision mean (summed in row order, then divided: net.ts does the same, for exact parity)."""
    m = np.zeros((ND,) + a.shape[1:])
    np.add.at(m, dec, a)
    return (m / cnt.reshape((-1,) + (1,) * (a.ndim - 1)))[dec]


def centre(a):
    return a - dmean(a)


one = R.one.values.astype(float)
t = R.t.values.astype(float)
tA, tB = R.tA.values.astype(float), R.tB.values.astype(float)
has_halves = R.tN.values >= 2
ctx = dmean(X)  # the decision's mean board: game context the centred inputs lose
oneN = R.oneN.values.astype(float)
rank1x = np.zeros(len(R))
o1 = np.lexsort((-one, dec))
st = np.r_[True, dec[o1][1:] != dec[o1][:-1]]
grp_start = np.maximum.accumulate(np.where(st, np.arange(len(o1)), 0))
rank1x[o1] = np.arange(len(o1)) - grp_start
Xc = np.hstack([centre(X), centre(one)[:, None], ctx, oneN[:, None], rank1x[:, None], cnt[dec][:, None]])
FEAT = names + ['one'] + ['ctx_' + n for n in names] + ['oneN', 'rank1x', 'lines']
yc = centre(t)
w = 1.0 / (R.tSE.fillna(0).values ** 2 + args.s0 ** 2)
seed = R.seed.values
games = np.unique(seed)
game_of_dec = np.zeros(ND, dtype=np.int64)
game_of_dec[dec] = seed
corp_of_dec = np.empty(ND, dtype=object)
corp_of_dec[dec] = R.corp.values
planner_of_dec = np.zeros(ND)
planner_of_dec[dec] = R.runnerPlanner.values
turn_of_dec = np.zeros(ND)
turn_of_dec[dec] = R.turn.values


# ----------------------------------------------------------------------------------------------------------- models
class Std:
    def __init__(self, A):
        self.mu = A.mean(0)
        self.sd = A.std(0) + 1e-6

    def __call__(self, A):
        return np.clip((A - self.mu) / self.sd, -8, 8)


def fit_ridge(A, y, ww, lam=10.0):
    s = Std(A)
    Z = s(A)
    Zw = Z * ww[:, None]
    beta = np.linalg.solve(Z.T @ Zw + lam * np.eye(Z.shape[1]), Zw.T @ y)
    return lambda B: s(B) @ beta, {'kind': 'ridge', 'mu': s.mu.tolist(), 'sd': s.sd.tolist(), 'beta': beta.tolist()}


def fit_mlp(A, y, ww, groups, hidden=args.hidden, epochs=args.epochs, wd=args.wd):
    s = Std(A)
    Z = s(A)
    # inner split by game for early stopping
    g = np.unique(groups)
    val_g = set(RNG.choice(g, max(1, len(g) // 10), replace=False).tolist())
    vm = np.array([x in val_g for x in groups])
    Zt, yt, wt, Zv, yv, wv = Z[~vm], y[~vm], ww[~vm], Z[vm], y[vm], ww[vm]
    wt = wt / wt.mean()
    d = Z.shape[1]
    W1 = RNG.normal(0, 1 / np.sqrt(d), (d, hidden))
    b1 = np.zeros(hidden)
    W2 = RNG.normal(0, 1 / np.sqrt(hidden), hidden)
    lin = np.zeros(d)  # linear skip
    b2 = 0.0
    P = [W1, b1, W2, lin]
    M = [np.zeros_like(p) for p in P]
    V = [np.zeros_like(p) for p in P]
    lr, bs, step = 1e-3, 512, 0
    ysd = yt.std()

    def fwd(Zb):
        H = np.tanh(Zb @ P[0] + P[1])
        return H @ P[2] + Zb @ P[3], H

    def vloss():
        p, _ = fwd(Zv)
        return float(np.sum(wv * (p - yv / ysd) ** 2) / np.sum(wv))

    best, best_p, bad = vloss(), [p.copy() for p in P], 0
    for ep in range(epochs):
        perm = RNG.permutation(len(Zt))
        for i in range(0, len(perm), bs):
            idx = perm[i:i + bs]
            Zb, yb, wb = Zt[idx], yt[idx] / ysd, wt[idx]
            p, H = fwd(Zb)
            r = (p - yb) * wb * 2 / len(idx)
            gW2 = H.T @ r
            gH = np.outer(r, P[2]) * (1 - H ** 2)
            G = [Zb.T @ gH + wd * P[0], gH.sum(0), gW2 + wd * P[2], Zb.T @ r]
            step += 1
            for k in range(4):
                M[k] = 0.9 * M[k] + 0.1 * G[k]
                V[k] = 0.999 * V[k] + 0.001 * G[k] ** 2
                P[k] -= lr * (M[k] / (1 - 0.9 ** step)) / (np.sqrt(V[k] / (1 - 0.999 ** step)) + 1e-8)
        L = vloss()
        if L < best - 1e-6:
            best, best_p, bad = L, [p.copy() for p in P], 0
        else:
            bad += 1
            if bad >= 8:
                break
    P[:] = best_p
    log(f'    mlp: {ep + 1} epochs, val loss {best:.4f}')
    pred = lambda B: fwd(s(B))[0] * ysd
    return pred, {'kind': 'mlp', 'ysd': float(ysd), 'mu': s.mu.tolist(), 'sd': s.sd.tolist(), 'W1': P[0].tolist(), 'b1': P[1].tolist(), 'W2': P[2].tolist(), 'lin': P[3].tolist(), 'epochs': ep + 1, 'valLoss': best}


def fit_gbm(A, y, ww, groups, rank=False):
    """LightGBM (a learnability ceiling for these inputs; not a play-side model): regression on the centred target,
    or lambdarank inside each decision with graded relevance (teacher rank: best 3, next 2, next 1, rest 0)."""
    import lightgbm as lgb
    g = np.unique(groups)
    val_g = set(RNG.choice(g, max(1, len(g) // 10), replace=False).tolist())
    vm = np.array([x in val_g for x in groups])
    params = dict(learning_rate=0.05, num_leaves=31, min_data_in_leaf=200, feature_fraction=0.8, bagging_fraction=0.8, bagging_freq=1, verbose=-1, seed=args.seed)
    if not rank:
        params['objective'] = 'regression'
        dt = lgb.Dataset(A[~vm], y[~vm], weight=ww[~vm])
        dv = lgb.Dataset(A[vm], y[vm], weight=ww[vm])
    else:
        # rows of one decision are contiguous only after sorting by decision
        d_all = TRAIN_DEC
        def ds(mask):
            idx = np.where(mask)[0]
            idx = idx[np.argsort(d_all[idx], kind='stable')]
            dd = d_all[idx]
            # graded relevance by teacher rank inside the decision
            order = np.lexsort((-y[idx], dd))
            rel = np.zeros(len(idx), dtype=int)
            pos = np.zeros(len(idx), dtype=int)
            start = np.r_[0, np.flatnonzero(np.diff(dd[order])) + 1]
            for a, b in zip(start, np.r_[start[1:], len(order)]):
                pos[order[a:b]] = np.arange(b - a)
            rel = np.clip(3 - pos, 0, 3)
            _, sizes = np.unique(dd, return_counts=True)
            return idx, lgb.Dataset(A[idx], rel, group=sizes)
        params.update(objective='lambdarank', lambdarank_truncation_level=3, eval_at=[1])
        _, dt = ds(~vm)
        _, dv = ds(vm)
    bst = lgb.train(params, dt, num_boost_round=2000, valid_sets=[dv], callbacks=[lgb.early_stopping(50, verbose=False)])
    log(f'    gbm{"-rank" if rank else ""}: {bst.best_iteration} rounds')
    return (lambda B: bst.predict(B, num_iteration=bst.best_iteration)), {'kind': 'gbm', 'trees': export_trees(bst.dump_model(num_iteration=bst.best_iteration))}


def export_trees(dump):
    """LightGBM's dump as flat arrays a TypeScript walker reads (src/ai/teacherNet/net.ts): per tree, nodes in
    preorder with feature, threshold, left/right child (a negative child -k-1 is leaf k), and leaf values."""
    out = []
    for t in dump['tree_info']:
        feat, thr, left, right, leaves = [], [], [], [], []

        def walk(n):
            if 'leaf_index' in n or 'leaf_value' in n and 'split_feature' not in n:
                leaves.append(n['leaf_value'])
                return -len(leaves)
            assert n['decision_type'] == '<=', n['decision_type']
            i = len(feat)
            feat.append(n['split_feature'])
            thr.append(n['threshold'])
            left.append(0)
            right.append(0)
            left[i] = walk(n['left_child'])
            right[i] = walk(n['right_child'])
            return i

        root = walk(t['tree_structure'])
        out.append({'f': feat, 't': thr, 'l': left, 'r': right, 'v': leaves, 'leafOnly': root < 0})
    return out


FIT = {'L': lambda A, y, ww, gr: fit_ridge(A, y, ww), 'M': fit_mlp, 'G': fit_gbm, 'K': lambda A, y, ww, gr: fit_gbm(A, y, ww, gr, rank=True)}


# ----------------------------------------------------------------------------------------------------------- scoring
def argmax_by_dec(score):
    """Row index of each decision's highest score (ties: first)."""
    order = np.lexsort((-score, dec))
    first = np.ones(len(order), bool)
    first[1:] = dec[order][1:] != dec[order][:-1]
    out = np.full(ND, -1)
    out[dec[order][first]] = order[first]
    return out


def split_half_regret(pick):
    """Per decision: B(best by A) - B(pick), averaged with halves swapped; NaN where a decision lacks halves."""
    a = np.where(has_halves & IN1X, tA, -np.inf)
    b = np.where(has_halves & IN1X, tB, -np.inf)
    bestA, bestB = argmax_by_dec(a), argmax_by_dec(b)
    r = 0.5 * ((tB[bestA] - tB[pick]) + (tA[bestB] - tA[pick]))
    return np.where(has_halves[pick] & has_halves[bestA] & has_halves[bestB], r, np.nan)


def boot(vals, mask):
    """Mean of per-decision vals over mask with an SE from resampling games."""
    m = mask & np.isfinite(vals)
    if m.sum() == 0:
        return (float('nan'), float('nan'), 0)
    g = game_of_dec[m]
    v = vals[m]
    ug, gi = np.unique(g, return_inverse=True)
    s = np.bincount(gi, v)
    n = np.bincount(gi)
    est = s.sum() / n.sum()
    reps = []
    for _ in range(args.boot):
        k = RNG.integers(0, len(ug), len(ug))
        reps.append(s[k].sum() / n[k].sum())
    return (float(est), float(np.std(reps)), int(m.sum()))


IN1X = R.in1x.values == 1


def evaluate(oof, label):
    """P1 table for out-of-fold predictions (NaN rows not scored). Both picks are within the 1x pickable set."""
    scored = np.zeros(ND, bool)
    scored[dec[np.isfinite(oof)]] = True
    pick_net = argmax_by_dec(np.where(np.isfinite(oof) & IN1X, oof, -np.inf))
    pick_one = argmax_by_dec(np.where(IN1X, one, -np.inf))
    delta = t[pick_net] - t[pick_one]
    reg_net, reg_one = split_half_regret(pick_net), split_half_regret(pick_one)
    over = oof[pick_net] - yc[pick_net]
    agree_teacher = (pick_net == argmax_by_dec(np.where(IN1X, t, -np.inf))).astype(float)
    agree_one = (pick_net == pick_one).astype(float)
    inst = R.installsAgenda.values[pick_net] == 1
    hq = R.hqAgenda.values[pick_net] == 1
    sl = {
        'all': scored,
        'argmax installs an agenda': scored & inst,
        'argmax ends with an HQ agenda': scored & hq,
        'Runner planner on': scored & (planner_of_dec == 1),
        'Runner planner off': scored & (planner_of_dec == 0),
        'turn <= 5': scored & (turn_of_dec <= 5),
        'turn 6-12': scored & (turn_of_dec > 5) & (turn_of_dec <= 12),
        'turn 13+': scored & (turn_of_dec > 12),
    }
    # Agenda installs (red team M2): on decisions whose 1x set holds an install line, how often each pick installs one
    ins = R.installsAgenda.values == 1
    has_ins = np.zeros(ND, bool)
    has_ins[dec[ins & IN1X]] = True
    m = scored & has_ins
    best_t = argmax_by_dec(np.where(IN1X, t, -np.inf))
    out = {'label': label, 'slices': {}, 'installRate': {'decisions': int(m.sum()), 'net': boot(ins[pick_net].astype(float), m), 'oneX': boot(ins[pick_one].astype(float), m), 'teacher': boot(ins[best_t].astype(float), m),
                                                       'netMinus1x': boot(ins[pick_net].astype(float) - ins[pick_one].astype(float), m)}}
    for k, m in sl.items():
        out['slices'][k] = {
            'delta': boot(delta, m), 'regretNet': boot(reg_net, m), 'regretOne': boot(reg_one, m), 'regretDiff': boot(reg_one - reg_net, m),
            'overshoot': boot(over, m), 'agreeTeacher': boot(agree_teacher, m), 'changes1x': boot(1 - agree_one, m)}
    return out


def fmt(e):
    return f'{e[0]:+.3f} ± {e[1]:.3f}'


def show(res):
    log(f'== {res["label"]}')
    ir = res['installRate']
    log(f'  agenda install rate on {ir["decisions"]} decisions with an install line: net {ir["net"][0]*100:.1f}% 1x {ir["oneX"][0]*100:.1f}% teacher {ir["teacher"][0]*100:.1f}% (net - 1x {fmt(ir["netMinus1x"])})')
    for k, v in res['slices'].items():
        log(f'  {k:30s} n={v["delta"][2]:6d}  delta {fmt(v["delta"])}  regret net {fmt(v["regretNet"])} 1x {fmt(v["regretOne"])} (1x-net {fmt(v["regretDiff"])})'
            f'  overshoot {fmt(v["overshoot"])}  =teacher {v["agreeTeacher"][0]*100:4.1f}%  changes 1x {v["changes1x"][0]*100:4.1f}%')


def cross_fit(model, fold_of_game, k, label):
    oof = np.full(len(R), np.nan)
    fold = np.array([fold_of_game[s] for s in seed])
    for f in range(k):
        tr, te = fold != f, fold == f
        if te.sum() == 0:
            continue
        global TRAIN_DEC
        TRAIN_DEC = dec[tr]
        pred, _ = FIT[model](Xc[tr], yc[tr], w[tr], seed[tr])
        oof[te] = pred(Xc[te])
        log(f'  {label} fold {f}: {te.sum()} lines')
    return oof


results = []
if args.export:
    pred, wts = FIT[args.models.split(',')[-1]](Xc, yc, w, seed)
    wts['inputs'] = FEAT
    json.dump(wts, open(args.export, 'w'), separators=(',', ':'))
    log('exported', args.export)
    # parity rows for the play-side check (tests/teacherNet.test.ts): raw inputs of a few decisions and the prediction
    pick = np.isin(dec, RNG.choice(ND, 20, replace=False))
    json.dump({'names': names, 'decisions': [
        {'rows': [{'x': X[i].tolist(), 'one': float(one[i]), 'oneN': float(oneN[i]), 'pred': float(pred(Xc[i:i + 1])[0])} for i in np.flatnonzero(pick & (dec == d))]}
        for d in np.unique(dec[pick])]}, open(args.export.replace('.json', '-check.json'), 'w'), separators=(',', ':'))
    log('parity rows', args.export.replace('.json', '-check.json'))
else:
    perm = RNG.permutation(games)
    fold_game = {g: i % args.folds for i, g in enumerate(perm)}
    decks = sorted(set(R.corp.values))
    dperm = RNG.permutation(decks)
    fold_deck = {d: i % max(1, args.deck_folds) for i, d in enumerate(dperm)}
    fold_game_by_deck = {g: fold_deck[c] for g, c in zip(seed, R.corp.values)}
    for m in args.models.split(','):
        oof = cross_fit(m, fold_game, args.folds, f'{m} game folds')
        if args.save_oof:
            pd.DataFrame({'dec': R.dec.values, 'line': R.line.values, 'pred': oof}).to_csv(args.save_oof, sep='\t', index=False)
        res = evaluate(oof, f'{m}: {args.folds} folds by game')
        show(res)
        results.append(res)
        if args.deck_folds:
            res = evaluate(cross_fit(m, fold_game_by_deck, args.deck_folds, f'{m} deck folds'), f'{m}: {args.deck_folds} folds by Corp deck ({len(decks)} decks)')
            show(res)
            results.append(res)
    # baseline: 1x pick itself (delta 0 by construction): its split-half regret is in every row as "1x"
    if args.out:
        json.dump(results, open(args.out, 'w'), indent=1)
        log('wrote', args.out)
