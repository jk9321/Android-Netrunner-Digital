"""
Level-up step 2 feasibility, stage A: who wins from a board (plan rev 2.1, "Stage A" and "Bars"). Measurement only.

Reads the A0 collector's games (scripts/value-net-feas/collect.ts: games-*.ndjson.gz + names.json), one side's view
(Corp first: the C1 and C2 boards, the Corp-view inputs), and scores every model out of fold:
  M0 matchup (deck profiles, board kind), M-score (points, points left, turn), M-eval (today's evaluate squashed, game
  ends as flags, turn, profiles), N-pure (card inputs + profiles), N-plus (a correction to M-eval's logit from card
  inputs, profiles, evaluate and its parts), Trees (N-plus inputs + M-eval's logit, gradient-boosted), Critic-now,
  Critic-future (N-plus plus the hidden cards; plus the deck orders), TD(lambda) (N-plus's shape, lambda-return targets
  from lagged predictions, lambda in {0.5, 0.8} chosen on the inner split).
Scoring: 5 folds by game; deck-grouped folds (each leaves out 3 Corp and 3 Runner decks; scored on games with a deck out,
M0/M-eval refit inside). Inner validation split by game inside each fold for early stopping, weight decay, tree
iterations and temperature. Boards weighted 1 / the game's board count. SEs: whole games resampled.

  python3 scripts/value-net-feas/train.py --data DIR [--side corp] [--out DIR] [--quick]
"""
import argparse
import glob
import gzip
import json
import math
import os
import sys
import time

import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument('--data', required=True)
ap.add_argument('--side', default='corp')
ap.add_argument('--out', default='')
ap.add_argument('--quick', action='store_true', help='fewer epochs and bootstrap reps (a smoke test)')
ap.add_argument('--skip', default='', help='comma-separated models to skip')
ap.add_argument('--seed', type=int, default=1)
ap.add_argument('--export-td', type=float, default=0, help='with --export: train the N-plus shape on TD(lambda) targets with this lambda (4 lagged rounds)')
ap.add_argument('--check-net', default='', help='weights JSON: compare its probability on each Corp board with the one valueNet/net.ts appended in play (collect.ts NETCHECK=1)')
ap.add_argument('--export', default='', help='fit M-eval and N-plus on every game (inner split for stopping and temperature) and write the weights JSON here; no scoring')
args = ap.parse_args()
OUT = args.out or args.data
os.makedirs(OUT, exist_ok=True)
SKIP = set(filter(None, args.skip.split(',')))
RNG = np.random.default_rng(args.seed)
BOOT = 60 if args.quick else 400
T0 = time.time()


def log(*a):
    print(f'[{time.time() - T0:7.0f}s]', *a, flush=True)


# ------------------------------------------------------------------------------------------------ data
names = json.load(open(os.path.join(args.data, 'names.json')))
ENC, CRN, CRF = names['enc'], names['criticNow'], names['criticFuture']
KINDS = ('C1', 'C2') if args.side == 'corp' else ('R1', 'R2')
EV_AT, PARTS_AT, ENC_AT = (3, 4, 7) if args.side == 'corp' else (5, 6, 8)
games, rows = [], []
cut = 0
for f in sorted(glob.glob(os.path.join(args.data, '**', 'games-*.ndjson.gz'), recursive=True)):
    for line in gzip.open(f, 'rt'):
        g = json.loads(line)
        if g.get('error'):
            continue
        if not g['winner']:
            cut += 1
            continue
        gi = len(games)
        games.append(g)
        bs = [b for b in g['boards'] if b[0] in KINDS]
        for j, b in enumerate(bs):
            rows.append((gi, j, len(bs), b))
log(f'{len(games)} games ({cut} without a winner left out), {len(rows)} {args.side} boards')
if not rows:
    sys.exit('no boards')
G = len(games)
gid = np.array([r[0] for r in rows])
order_in_game = np.array([r[1] for r in rows])
w = np.array([1.0 / r[2] for r in rows])
win = np.array([1.0 if games[r[0]]['winner'] == args.side else 0.0 for r in rows])
kind = np.array([1.0 if r[3][0] == KINDS[0] else 0.0 for r in rows])
turn = np.array([r[3][1] for r in rows], dtype=float)
ev = np.array([r[3][EV_AT] for r in rows], dtype=float)
parts = np.array([r[3][PARTS_AT] for r in rows], dtype=float)
enc = np.array([r[3][ENC_AT] for r in rows], dtype=np.float32)
crn = np.array([r[3][9] for r in rows], dtype=np.float32)
crf = np.array([r[3][10] for r in rows], dtype=np.float32)
prof = np.array([games[r[0]]['profile']['corp'] + games[r[0]]['profile']['runner'] for r in rows], dtype=np.float32)
corp_deck = np.array([games[g]['corp'] for g in range(G)])
runner_deck = np.array([games[g]['runner'] for g in range(G)])
seeds = np.array([games[g]['g'] for g in range(G)])
col = {n: i for i, n in enumerate(ENC)}
score_x = enc[:, [col['g_cScore'], col['g_rScore'], col['g_cToWin'], col['g_rToWin']]]

# Game ends: evaluate's +-1000 branch (a winner on the board, or the Corp decking) enters as flags, never as a number
end = np.abs(ev) >= 999
evc = np.where(end, 0, np.clip(ev, -300, 300))
ev_x = np.column_stack([evc / 100, np.tanh(evc / 30), np.tanh(evc / 100), end * np.sign(ev), turn / 10, turn / 10 * evc / 100])
X = {
    'M0': np.column_stack([prof, kind]),
    'M-score': np.column_stack([score_x, score_x ** 2 / 10, score_x[:, 2] * score_x[:, 3] / 10, turn / 10, (turn / 10) ** 2]),
    'M-eval': np.column_stack([ev_x, prof, kind]),
    'M-eval-bare': np.column_stack([ev_x, kind]),
    'N-pure': np.column_stack([enc, prof, kind]),
    'N-plus': np.column_stack([enc, prof, kind, ev_x, np.where(end[:, None], 0, parts) / 10]),
}
X['Critic-now'] = np.column_stack([X['N-plus'], crn])
X['Critic-future'] = np.column_stack([X['N-plus'], crn, crf])
log({k: v.shape[1] for k, v in X.items()}, f'Corp-side win rate {np.average(win, weights=w):.3f}' if args.side == 'corp' else '')


# ------------------------------------------------------------------------------------------------ models
def sig(z):
    return 1 / (1 + np.exp(-np.clip(z, -30, 30)))


def logit(p):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


def ll(p, y):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return -(y * np.log(p) + (1 - y) * np.log(1 - p))


ZCLIP = 8.0
WDS = (1e-3, 1e-2, 3e-2, 1e-1)


class Std:
    """Standardizes on the training rows; an input nearly constant there keeps scale 1, and every value is clipped to
    +-ZCLIP (a rare input seen once in training must not blow up on a test board). valueNet/net.ts does the same."""

    def __init__(self, x):
        self.m = x.mean(0)
        sd = x.std(0)
        self.s = np.where(sd < 1e-3, 1.0, sd)

    def __call__(self, x):
        return np.clip((x - self.m) / self.s, -ZCLIP, ZCLIP).astype(np.float32)


def fit_lr(x, y, wt, l2=1e-3, iters=60):
    """Weighted logistic regression by Newton steps (standardized inputs, an intercept). Returns a predict-logit function."""
    st = Std(x)
    z = np.column_stack([np.ones(len(x)), st(x)]).astype(np.float64)
    b = np.zeros(z.shape[1])
    reg = l2 * wt.sum() * np.ones(z.shape[1])
    reg[0] = 0
    for _ in range(iters):
        p = sig(z @ b)
        g = z.T @ (wt * (p - y)) + reg * b
        h = (z * (wt * p * (1 - p))[:, None]).T @ z + np.diag(reg + 1e-9)
        step = np.linalg.solve(h, g)
        b -= step
        if np.abs(step).max() < 1e-7:
            break
    f = lambda xx: np.column_stack([np.ones(len(xx)), st(xx)]) @ b  # noqa: E731
    f.export = {'mean': st.m.tolist(), 'sd': st.s.tolist(), 'coef': b.tolist()}
    return f


class MLP:
    """One hidden layer (relu) to a logit added to an offset (the residual form: offset = M-eval's logit). Adam, L2 decay, soft targets."""

    def __init__(self, n_in, hidden=48, wd=1e-4, lr=2e-3, seed=0):
        r = np.random.default_rng(seed)
        self.W1 = (r.standard_normal((n_in, hidden)) * math.sqrt(2 / n_in)).astype(np.float32)
        self.b1 = np.zeros(hidden, np.float32)
        self.W2 = (r.standard_normal(hidden) * 0.01).astype(np.float32)
        self.b2 = np.float32(0)
        self.wd, self.lr = wd, lr
        self.m = [np.zeros_like(p) for p in self.params()]
        self.v = [np.zeros_like(p) for p in self.params()]
        self.t = 0

    def params(self):
        return [self.W1, self.b1, self.W2, np.array(self.b2)]

    def forward(self, x):
        h = np.maximum(0, x @ self.W1 + self.b1)
        return h @ self.W2 + self.b2, h

    def step(self, x, off, y, wt):
        z, h = self.forward(x)
        p = sig(z + off)
        d = (wt * (p - y) / wt.sum()).astype(np.float32)
        gW2 = h.T @ d + self.wd * self.W2
        gb2 = d.sum()
        dh = np.outer(d, self.W2) * (h > 0)
        gW1 = x.T @ dh + self.wd * self.W1
        gb1 = dh.sum(0)
        self.t += 1
        out = []
        for i, (p_, g_) in enumerate(zip(self.params(), [gW1, gb1, gW2, np.array(gb2)])):
            self.m[i] = 0.9 * self.m[i] + 0.1 * g_
            self.v[i] = 0.999 * self.v[i] + 0.001 * g_ * g_
            mh = self.m[i] / (1 - 0.9 ** self.t)
            vh = self.v[i] / (1 - 0.999 ** self.t)
            out.append(p_ - self.lr * mh / (np.sqrt(vh) + 1e-8))
        self.W1, self.b1, self.W2, b2 = out
        self.b2 = np.float32(b2)

    def logit(self, x, off):
        return self.forward(x)[0] + off


def fit_mlp(xtr, offtr, ytr, wtr, xva, offva, yva, wva, wds=(1e-3, 1e-2, 3e-2, 1e-1), epochs=40, patience=5, seed=0):
    """Early stopping and weight decay on the inner validation split (by game). Returns (model, chosen wd, val loss)."""
    best = None
    epochs = 8 if args.quick else epochs
    for wd in wds:
        net = MLP(xtr.shape[1], wd=wd, seed=seed)
        r = np.random.default_rng(seed)
        bestv, bestp, bad = np.inf, None, 0
        for ep in range(epochs):
            idx = r.permutation(len(xtr))
            for s in range(0, len(idx), 512):
                b = idx[s:s + 512]
                net.step(xtr[b], offtr[b], ytr[b], wtr[b])
            v = np.average(ll(sig(net.logit(xva, offva)), yva), weights=wva)
            if v < bestv - 1e-5:
                bestv, bestp, bad = v, [p.copy() for p in net.params()], 0
            else:
                bad += 1
                if bad >= patience:
                    break
        net.W1, net.b1, net.W2, b2 = bestp
        net.b2 = np.float32(b2)
        if best is None or bestv < best[2]:
            best = (net, wd, bestv)
    return best


def temp_fit(z, y, wt):
    """One-parameter temperature (p = sig(z / T)) fit on the inner split."""
    best = (1.0, np.inf)
    for T in np.exp(np.linspace(-1.2, 1.2, 49)):
        v = np.average(ll(sig(z / T), y), weights=wt)
        if v < best[1]:
            best = (T, v)
    return best[0]


def td_targets(pred, gi, oi, y, lam):
    """Lambda-returns along each game's boards in order: z_last = result; z_i = (1 - lam) p_{i+1} + lam z_{i+1}."""
    z = np.empty_like(pred)
    order = np.lexsort((oi, gi))
    nxt_p, nxt_z, cur = None, None, None
    for k in order[::-1]:
        if gi[k] != cur:
            cur = gi[k]
            z[k] = y[k]
        else:
            z[k] = (1 - lam) * nxt_p + lam * nxt_z
        nxt_p, nxt_z = pred[k], z[k]
    return z


# ------------------------------------------------------------------------------------------------ one fold
def split_inner(train_games, frac=0.2):
    g = RNG.permutation(train_games)
    k = max(1, int(len(g) * frac))
    return np.sort(g[k:]), np.sort(g[:k])


def run_fold(tr_games, te_games, models, curve=1.0, tag=''):
    """Fits `models` on tr_games (inner split by game) and returns raw and temperature-scaled test logits by model."""
    if curve < 1:
        tr_games = np.sort(RNG.permutation(tr_games)[:max(10, int(len(tr_games) * curve))])
    itr, iva = split_inner(tr_games)
    mtr, mva, mte = np.isin(gid, itr), np.isin(gid, iva), np.isin(gid, te_games)
    out, info = {}, {}

    def keep(name, ztr_va, zte):
        T = temp_fit(ztr_va, win[mva], w[mva])
        out[name] = (zte, zte / T)
        info[name] = {'T': round(float(T), 3)}

    lrs = {}
    for name in ('M0', 'M-score', 'M-eval', 'M-eval-bare'):
        if name not in models:
            continue
        # Linear baselines: fit on inner train, temperature on inner val (the same hygiene as the nets)
        f = fit_lr(X[name][mtr], win[mtr], w[mtr])
        lrs[name] = f
        keep(name, f(X[name][mva]), f(X[name][mte]))
    offM = None
    if 'M-eval' in lrs:
        fM = lrs['M-eval']
        offM = {'tr': fM(X['M-eval'][mtr]).astype(np.float32), 'va': fM(X['M-eval'][mva]).astype(np.float32), 'te': fM(X['M-eval'][mte]).astype(np.float32)}
    zero = {k: np.zeros(int(m.sum()), np.float32) for k, m in (('tr', mtr), ('va', mva), ('te', mte))}
    chosen_wd = None
    for name in ('N-pure', 'N-plus', 'Critic-now', 'Critic-future'):
        if name not in models:
            continue
        st = Std(X[name][mtr])
        off = zero if name == 'N-pure' else offM
        wds = WDS if name in ('N-pure', 'N-plus') or chosen_wd is None else (chosen_wd,)
        net, wd, v = fit_mlp(st(X[name][mtr]), off['tr'], win[mtr], w[mtr], st(X[name][mva]), off['va'], win[mva], w[mva], wds=wds)
        if name == 'N-plus':
            chosen_wd = wd
        keep(name, net.logit(st(X[name][mva]), off['va']), net.logit(st(X[name][mte]), off['te']))
        info[name]['wd'] = wd
        if name == 'N-plus':
            corr = net.logit(st(X[name][mte]), 0 * off['te'])
            info[name]['correction_sd'] = round(float(np.sqrt(np.average(corr ** 2, weights=w[mte]))), 3)
            info[name]['evaluate_logit_sd'] = round(float(np.sqrt(np.average((off['te'] - np.average(off['te'], weights=w[mte])) ** 2, weights=w[mte]))), 3)
    if 'Trees' in models:
        from sklearn.ensemble import HistGradientBoostingClassifier
        # N-plus inputs plus M-eval's logit as one more input
        def tx(m, o):
            return np.column_stack([X['N-plus'][m], o])
        best = None
        for depth in (3, 5):
            clf = HistGradientBoostingClassifier(max_iter=60 if args.quick else 400, learning_rate=0.05, max_depth=depth, l2_regularization=1.0, early_stopping=False, random_state=0)
            clf.fit(tx(mtr, offM['tr']), win[mtr], sample_weight=w[mtr])
            vals = [np.average(ll(p[:, 1], win[mva]), weights=w[mva]) for p in clf.staged_predict_proba(tx(mva, offM['va']))]
            it = int(np.argmin(vals))
            if best is None or vals[it] < best[2]:
                best = (clf, it, vals[it], depth)
        clf, it, _, depth = best

        def staged(m, o):
            for k, p in enumerate(clf.staged_predict_proba(tx(m, o))):
                if k == it:
                    return logit(p[:, 1])
        keep('Trees', staged(mva, offM['va']), staged(mte, offM['te']))
        info['Trees'].update({'iters': it + 1, 'depth': depth})
    if 'TD' in models:
        st = Std(X['N-plus'][mtr])
        xtr, xva, xte = st(X['N-plus'][mtr]), st(X['N-plus'][mva]), st(X['N-plus'][mte])
        best = None
        for lam in (0.5, 0.8):
            ytd = win[mtr].copy()
            net = None
            for rnd in range(2 if args.quick else 4):
                net, wd, v = fit_mlp(xtr, offM['tr'], ytd, w[mtr], xva, offM['va'], win[mva], w[mva], wds=(chosen_wd or 1e-3,), seed=rnd)
                # The lagged target: this round's predictions on the training boards give the next round's lambda-returns
                ytd = td_targets(sig(net.logit(xtr, offM['tr'])), gid[mtr], order_in_game[mtr], win[mtr], lam)
            # Turns 1-4 are where TD should beat plain results: the inner choice is still on all boards (the result is the yardstick)
            if best is None or v < best[2]:
                best = (net, lam, v)
        net, lam, _ = best
        keep('TD', net.logit(xva, offM['va']), net.logit(xte, offM['te']))
        info['TD']['lambda'] = lam
    log(f'fold {tag} done', {k: v for k, v in info.items()})
    return out, info, mte


# ------------------------------------------------------------------------------------------------ scoring
def per_game(p, mask):
    """Weighted log loss and Brier summed per game (weights sum to 1 a game) for the boards in `mask`."""
    g = gid[mask]
    L = np.bincount(g, weights=w[mask] * ll(p, win[mask]), minlength=G)
    B = np.bincount(g, weights=w[mask] * (p - win[mask]) ** 2, minlength=G)
    W = np.bincount(g, weights=w[mask], minlength=G)
    return L, B, W


def boot_mean(num, den, games_idx, reps=BOOT):
    """Ratio of sums over games, and its SE by resampling games."""
    est = num[games_idx].sum() / den[games_idx].sum()
    r = np.random.default_rng(7)
    bs = []
    for _ in range(reps):
        s = r.choice(games_idx, len(games_idx))
        bs.append(num[s].sum() / den[s].sum())
    return est, float(np.std(bs))


def calib(p, y, wt, g, reps=BOOT):
    """Calibration slope and intercept (weighted logistic of the result on logit p), SEs by resampling games."""
    def fit(idx):
        z = np.column_stack([np.ones(len(idx)), logit(p[idx])])
        b = np.array([0.0, 1.0])
        for _ in range(30):
            q = sig(z @ b)
            gr = z.T @ (wt[idx] * (q - y[idx]))
            h = (z * (wt[idx] * q * (1 - q))[:, None]).T @ z + 1e-9 * np.eye(2)
            b -= np.linalg.solve(h, gr)
        return b
    b0 = fit(np.arange(len(p)))
    ug = np.unique(g)
    pos = {k: np.where(g == k)[0] for k in ug}
    r = np.random.default_rng(11)
    bs = []
    for _ in range(min(reps, 200)):
        s = r.choice(ug, len(ug))
        bs.append(fit(np.concatenate([pos[k] for k in s])))
    bs = np.array(bs)
    return {'slope': round(float(b0[1]), 3), 'slope_se': round(float(bs[:, 1].std()), 3), 'intercept': round(float(b0[0]), 3), 'intercept_se': round(float(bs[:, 0].std()), 3)}


def deciles(p, y, wt, g, reps=BOOT):
    edges = np.quantile(p, np.linspace(0, 1, 11))
    k = np.clip(np.searchsorted(edges, p, side='right') - 1, 0, 9)
    out = []
    ug = np.unique(g)
    r = np.random.default_rng(13)
    gi_ = np.searchsorted(ug, g)
    for d in range(10):
        m = k == d
        num_p = np.bincount(gi_[m], weights=wt[m] * p[m], minlength=len(ug))
        num_y = np.bincount(gi_[m], weights=wt[m] * y[m], minlength=len(ug))
        den = np.bincount(gi_[m], weights=wt[m], minlength=len(ug))
        diff = (num_y.sum() - num_p.sum()) / den.sum()
        bs = []
        for _ in range(min(reps, 200)):
            s = r.integers(0, len(ug), len(ug))
            bs.append((num_y[s].sum() - num_p[s].sum()) / max(den[s].sum(), 1e-9))
        out.append({'mean_p': round(float(num_p.sum() / den.sum()), 3), 'won': round(float(num_y.sum() / den.sum()), 3), 'diff_se': round(float(np.std(bs)), 3), 'diff': round(float(diff), 3)})
    return out


def report_block(title, oof, mask_rows, games_idx, report, key):
    """The read-outs for one scoring (5-fold or deck-grouped): losses, gains over M0 as a share of M-eval's, the A bars."""
    lines = [f'\n## {title}\n', f'{len(games_idx)} games, {int(mask_rows.sum())} boards scored out of fold.\n']
    res = {}
    pg = {}
    for name, (zr, zt) in oof.items():
        p = sig(zt[mask_rows])
        L, B, W = per_game(p, mask_rows)
        pg[name] = L
        l, lse = boot_mean(L, W, games_idx)
        b, bse = boot_mean(B, W, games_idx)
        res[name] = {'logloss': round(l, 4), 'logloss_se': round(lse, 4), 'brier': round(b, 4), 'brier_se': round(bse, 4)}
    _, _, W = per_game(np.zeros(int(mask_rows.sum())), mask_rows)
    if 'M0' in pg and 'M-eval' in pg:
        gm = pg['M0'] - pg['M-eval']
        gM, gMse = boot_mean(gm, W, games_idx)
        lines.append(f'M-eval gain over M0: {gM:.4f} ± {gMse:.4f} nats a board.\n')
        lines.append('| model | log loss | Brier | gain over M0 as a share of M-eval\'s | vs M-eval (log-loss gain, ±SE) |\n|---|---|---|---|---|')
        for name in oof:
            d = pg['M-eval'] - pg[name]
            dd, dse = boot_mean(d, W, games_idx)
            share = 1 + dd / gM if gM else float('nan')
            res[name].update({'share_of_meval_gain': round(share, 3), 'vs_meval': round(dd, 4), 'vs_meval_se': round(dse, 4)})
            lines.append(f"| {name} | {res[name]['logloss']:.4f} ± {res[name]['logloss_se']:.4f} | {res[name]['brier']:.4f} | {share:.0%} | {dd:+.4f} ± {dse:.4f} |")
        report[key] = {'gain_meval_over_m0': round(gM, 4), 'gain_se': round(gMse, 4), 'models': res}
    return lines, pg, W


def export(path):
    itr, iva = split_inner(np.arange(G))
    mtr, mva = np.isin(gid, itr), np.isin(gid, iva)
    fM = fit_lr(X['M-eval'][mtr], win[mtr], w[mtr])
    otr, ova = fM(X['M-eval'][mtr]).astype(np.float32), fM(X['M-eval'][mva]).astype(np.float32)
    st = Std(X['N-plus'][mtr])
    net, wd, v = fit_mlp(st(X['N-plus'][mtr]), otr, win[mtr], w[mtr], st(X['N-plus'][mva]), ova, win[mva], w[mva])
    if args.export_td:
        xtr = st(X['N-plus'][mtr])
        for rnd in range(4):
            ytd = td_targets(sig(net.logit(xtr, otr)), gid[mtr], order_in_game[mtr], win[mtr], args.export_td)
            net, _, v = fit_mlp(xtr, otr, ytd, w[mtr], st(X['N-plus'][mva]), ova, win[mva], w[mva], wds=(wd,), seed=rnd + 1)
    T = temp_fit(net.logit(st(X['N-plus'][mva]), ova), win[mva], w[mva])
    out = {
        'side': args.side, 'names': ENC, 'T': float(T), 'wd': wd, 'val_logloss': float(v), 'games': G,
        'meval': fM.export,
        'nplus': {'mean': st.m.tolist(), 'sd': st.s.tolist(), 'W1': net.W1.astype(float).round(6).tolist(), 'b1': net.b1.astype(float).round(6).tolist(), 'W2': net.W2.astype(float).round(6).tolist(), 'b2': float(net.b2)},
    }
    json.dump(out, open(path, 'w'))
    # A check row for the TS forward pass: the first 5 boards' inputs and the probability this fit gives them
    chk = []
    for i in range(5):
        zm = fM(X['M-eval'][i:i + 1])[0]
        p = float(sig((net.logit(st(X['N-plus'][i:i + 1]), np.array([zm], np.float32))[0]) / T))
        chk.append({'xm': X['M-eval'][i].astype(float).tolist(), 'xn': X['N-plus'][i].astype(float).tolist(), 'p': p})
    json.dump(chk, open(path.replace('.json', '-check.json'), 'w'))
    log(f'exported {path}: wd {wd}, inner val log loss {v:.4f}, T {T:.3f}')


def check_net(path):
    W = json.load(open(path))
    m, n = W['meval'], W['nplus']
    zm = m['coef'][0] + np.clip((X['M-eval'] - np.array(m['mean'])) / np.array(m['sd']), -ZCLIP, ZCLIP) @ np.array(m['coef'][1:])
    z = np.clip((X['N-plus'] - np.array(n['mean'])) / np.array(n['sd']), -ZCLIP, ZCLIP)
    corr = np.maximum(0, z @ np.array(n['W1']) + np.array(n['b1'])) @ np.array(n['W2']) + n['b2']
    p = sig((zm + corr) / W['T'])
    got = np.array([r[3][11] if len(r[3]) > 11 else np.nan for r in rows])
    d = np.abs(p - got)
    log(f'net check: {np.isfinite(got).sum()} boards, max |diff| {np.nanmax(d):.2e}, mean {np.nanmean(d):.2e}, p mean {np.nanmean(got):.3f}')
    worst = np.argsort(-np.nan_to_num(d))[:5]
    for i in worst:
        log(f'  board {i} {rows[i][3][0]} T{rows[i][3][1]}: python {p[i]:.4f} vs play {got[i]:.4f}')


def main():
    if args.check_net:
        return check_net(args.check_net)
    if args.export:
        return export(args.export)
    models = [m for m in ('M0', 'M-score', 'M-eval', 'M-eval-bare', 'N-pure', 'N-plus', 'Trees', 'Critic-now', 'Critic-future', 'TD') if m not in SKIP]
    report, lines = {}, ['# Step 2 feasibility, stage A read', f'Side: {args.side}. {G} games, {len(rows)} boards ({"/".join(KINDS)}). Win rate for the side {np.average(win, weights=w):.3f}.']
    # ---- 5 folds by game
    perm = RNG.permutation(G)
    folds = np.array_split(perm, 5)
    oof = {m: (np.zeros(len(rows)), np.zeros(len(rows))) for m in models}
    infos = []
    for k, te in enumerate(folds):
        tr = np.setdiff1d(perm, te)
        out, info, mte = run_fold(np.sort(tr), np.sort(te), models, tag=f'5fold-{k}')
        infos.append(info)
        for m, (zr, zt) in out.items():
            oof[m][0][mte] = zr
            oof[m][1][mte] = zt
    allrows = np.ones(len(rows), bool)
    allg = np.arange(G)
    block, pg, W = report_block('Five folds by game (every game scored out of fold)', oof, allrows, allg, report, 'fivefold')
    lines += block
    report['fold_info'] = infos
    np.savez_compressed(os.path.join(OUT, f'oof-{args.side}.npz'), **{m.replace('-', '_'): oof[m][1] for m in oof}, gid=gid, win=win, w=w, turn=turn, kind=kind)
    # ---- by phase and board kind
    lines.append('\n### By phase and board kind (log loss; five folds)\n')
    lines.append('| slice | boards | ' + ' | '.join(models) + ' |\n|' + '---|' * (len(models) + 2))
    for label, m in [('turns 1-4', turn <= 4), ('turns 5-10', (turn >= 5) & (turn <= 10)), ('turns 11+', turn >= 11), (f'{KINDS[0]} (line end)', kind == 1), (f'{KINDS[1]} (reply end)', kind == 0)]:
        cells = [f'{np.average(ll(sig(oof[n][1][m]), win[m]), weights=w[m]):.4f}' for n in models]
        lines.append(f'| {label} | {int(m.sum())} | ' + ' | '.join(cells) + ' |')
    # ---- calibration
    lines.append('\n### Calibration (five folds; slope/intercept of the result on logit p, game-clustered SE)\n')
    report['calibration'] = {}
    for name in [m for m in ('M-eval', 'N-plus', 'N-pure', 'Trees', 'TD') if m in models]:
        c = calib(sig(oof[name][1]), win, w, gid)
        craw = calib(sig(oof[name][0]), win, w, gid)
        dec = deciles(sig(oof[name][1]), win, w, gid)
        report['calibration'][name] = {'scaled': c, 'raw': craw, 'deciles': dec}
        lines.append(f"- {name}: slope {c['slope']} ± {c['slope_se']}, intercept {c['intercept']} ± {c['intercept_se']} (raw slope {craw['slope']} ± {craw['slope_se']}). Deciles (won - predicted, ±SE): " + ', '.join(f"{d['mean_p']:.2f}:{d['diff']:+.3f}±{d['diff_se']:.3f}" for d in dec))
    # ---- disagreement table
    if 'N-plus' in models:
        pN, pM = sig(oof['N-plus'][1]), sig(oof['M-eval'][1])
        m = np.abs(pN - pM) >= 0.10
        agree = (np.abs(win - pN) < np.abs(win - pM)).astype(float)
        num = np.bincount(gid[m], weights=agree[m] * w[m], minlength=G)
        den = np.bincount(gid[m], weights=w[m], minlength=G)
        ug = np.where(den > 0)[0]
        a, ase = boot_mean(num, den, ug) if len(ug) else (float('nan'), float('nan'))
        lines.append(f'\n### Disagreements (|N-plus - M-eval| >= 10 points of win chance)\n\n{int(m.sum())} boards ({m.mean():.1%}) in {len(ug)} games; the result sided with N-plus on {a:.1%} ± {ase:.1%} (weighted by game).\n')
        report['disagreements'] = {'boards': int(m.sum()), 'share': round(float(m.mean()), 4), 'games': int(len(ug)), 'nplus_right': round(a, 4), 'se': round(ase, 4)}
        idx = np.where(m)[0]
        idx = idx[np.argsort(-np.abs(pN - pM)[idx])][:40]
        lines.append('| seed | turn | kind | M-eval | N-plus | evaluate | result |\n|---|---|---|---|---|---|---|')
        for i in idx:
            lines.append(f'| {seeds[gid[i]]} | {int(turn[i])} | {rows[i][3][0]} | {pM[i]:.2f} | {pN[i]:.2f} | {ev[i]:.1f} | {"won" if win[i] else "lost"} |')
        with open(os.path.join(OUT, f'disagreements-{args.side}.tsv'), 'w') as f:
            f.write('seed\tturn\tkind\tpM\tpN\tev\twon\n')
            for i in np.where(m)[0]:
                f.write(f'{seeds[gid[i]]}\t{int(turn[i])}\t{rows[i][3][0]}\t{pM[i]:.3f}\t{pN[i]:.3f}\t{ev[i]:.2f}\t{int(win[i])}\n')
    # ---- the stage A bars
    if 'fivefold' in report and 'N-plus' in report['fivefold']['models']:
        r = report['fivefold']['models']['N-plus']
        gM = report['fivefold']['gain_meval_over_m0']
        c = report['calibration']['N-plus']['scaled']
        lo, hi = r['vs_meval'] - 2 * r['vs_meval_se'], r['vs_meval'] + 2 * r['vs_meval_se']
        slope_off = abs(c['slope'] - 1) - 2 * c['slope_se'] > 0.2
        verdict = 'STOP (clearly worse)' if hi < 0 or slope_off else 'PASS' if lo > 0 else 'INCONCLUSIVE (within noise: stage B fire count still runs)'
        hurdle = r['vs_meval'] - 2 * r['vs_meval_se'] >= 0.10 * gM
        lines.append(f"\n### Bar: N-plus vs M-eval, five folds\n\nN-plus - M-eval log-loss gain {r['vs_meval']:+.4f} ± {r['vs_meval_se']:.4f} (2 SE interval {lo:+.4f} .. {hi:+.4f}); calibration slope {c['slope']} ± {c['slope_se']}. **{verdict}.** Clears 10% of M-eval's gain at 2 SE: {'yes' if hurdle else 'no'}.")
        report['bar_A'] = {'verdict': verdict, 'hurdle_10pct': bool(hurdle)}
    # ---- learning curves (N-plus, Trees, TD) on fold 0's split
    curve_models = [m for m in ('M0', 'M-eval', 'N-plus', 'Trees', 'TD') if m in models]
    lines.append('\n### Learning curves (fold 0 test games; share of training games)\n\n| share | ' + ' | '.join(curve_models) + ' |\n|' + '---|' * (len(curve_models) + 1))
    report['curves'] = {}
    te = np.sort(folds[0])
    tr = np.sort(np.setdiff1d(perm, folds[0]))
    for frac in (0.25, 0.5, 1.0):
        out, _, mte = run_fold(tr, te, curve_models, curve=frac, tag=f'curve-{frac}')
        cells = {m: float(np.average(ll(sig(out[m][1]), win[mte]), weights=w[mte])) for m in out}
        report['curves'][frac] = cells
        lines.append(f'| {frac:.0%} | ' + ' | '.join(f'{cells[m]:.4f}' for m in curve_models) + ' |')
    # ---- deck-grouped folds
    if 'M-eval' in models and 'N-plus' in models:
        cd, rd = np.unique(corp_deck), np.unique(runner_deck)
        rc, rr = RNG.permutation(cd), RNG.permutation(rd)
        dmodels = [m for m in ('M0', 'M-eval', 'M-eval-bare', 'N-pure', 'N-plus', 'TD') if m in models]
        oofd = {m: (np.zeros(len(rows)), np.zeros(len(rows))) for m in dmodels}
        scored = np.zeros(len(rows), bool)
        for k in range(5):
            outc, outr = rc[3 * k:3 * k + 3], rr[3 * k:3 * k + 3]
            held = np.isin(corp_deck, outc) | np.isin(runner_deck, outr)
            te_g = np.where(held)[0]
            # A game whose deck is held out is never trained on; it is scored in the first fold that holds one of its decks out
            new_te = te_g[~np.isin(te_g, np.unique(gid[scored]))]
            tr_g = np.where(~held)[0]
            if not len(new_te):
                continue
            out, _, mte = run_fold(tr_g, new_te, dmodels, tag=f'deck-{k}')
            for m, (zr, zt) in out.items():
                oofd[m][0][mte] = zr
                oofd[m][1][mte] = zt
            scored |= mte
        sg = np.unique(gid[scored])
        block, _, _ = report_block('Deck-grouped folds (5 folds, each 3 Corp and 3 Runner decks out; scored on games with a deck out)', oofd, scored, sg, report, 'deckfolds')
        lines += block
        r = report['deckfolds']['models']['N-plus']
        ok = r['vs_meval'] + 2 * r['vs_meval_se'] >= 0
        lines.append(f"\nBar (deck-grouped): N-plus - M-eval {r['vs_meval']:+.4f} ± {r['vs_meval_se']:.4f}: **{'PASS (not worse)' if ok else 'STOP (worse at 2 SE)'}**.")
        report['bar_A_decks'] = 'pass' if ok else 'stop'
    lines.append(f'\nRun time {time.time() - T0:.0f} s.')
    open(os.path.join(OUT, f'stageA-{args.side}.md'), 'w').write('\n'.join(lines) + '\n')
    json.dump(report, open(os.path.join(OUT, f'stageA-{args.side}.json'), 'w'), indent=1, default=float)
    print('\n'.join(lines))


main()
