"""Corp value net, overnight prototype: first fit on collect.ts's rows (brief: project files
netrunner-ai/corp-value-net/overnight-prototype-brief.md). Measurement only; numpy (least squares + a hand-rolled MLP
with Adam), no PyTorch (download.pytorch.org is not reachable from here; the brief allows this fallback).

  python3 scripts/corp-net/train.py <dir with rows-*.ndjson.gz and the shards' stdout *.txt> [--quick]

Target per reply sample: value - base (base = the line's own leaf on the line end). Split by GAME: 10% of games held
out; games with a STANDARD_HELD_OUT deck are kept out of training and reported on their own. Prints a text report.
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
# --drop-decked: leave out lines whose base or any sample is a +-1000 leaf (evaluate's deck-out or win line, not
# sampledEndWorth): 0.35% of samples but most of the squared error in the first run
DROP = '--drop-decked' in sys.argv
RNG = np.random.default_rng(12345)


def names():
    """FEATURE_NAMES from features.ts (the one list; parsed, not copied)."""
    src = open(os.path.join(os.path.dirname(__file__), 'features.ts')).read()
    slots = json.loads(src.split('const SLOTS = ')[1].split(';')[0].replace("'", '"'))
    per = json.loads(src.split('const PER_SLOT = ')[1].split(';')[0].replace("'", '"'))
    body = src.split('export const FEATURE_NAMES: string[] = [')[1].split('...SLOTS')[0]
    flat = [x.strip().strip("'") for x in body.replace('\n', ' ').split(',') if x.strip()]
    return flat + [f'{s}.{p}' for s in slots for p in per]


FEATURES = names()
NF = len(FEATURES)
idx = {n: i for i, n in enumerate(FEATURES)}

# ------------------------------------------------------------------------------------------------ load
deals = {}
held_decks = set()
control = {'n': 0, 'same': 0, 'cn_wall': 0.0, 'plain_wall': 0.0, 'cn_dec': 0.0, 'plain_dec': 0.0}
hook_ms = 0.0
dec_ms = 0.0
errors = []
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
        if r.get('kind') != 'deal':
            continue
        deals[r['game']] = r
        hook_ms += r.get('hookMs', 0)
        dec_ms += r.get('decMs', 0)
        c = r.get('control')
        if c:
            control['n'] += 1
            control['same'] += 1 if c['same'] else 0
            control['cn_wall'] += r['wall']
            control['plain_wall'] += c['wall']
            control['cn_dec'] += r['decMs']
            control['plain_dec'] += c['decMs']

lines = []
for path in sorted(glob.glob(os.path.join(ROOT, '**', 'rows-*.ndjson.gz'), recursive=True)):
    with gzip.open(path, 'rt') as fh:
        try:
            for l in fh:
                lines.append(json.loads(l))
        except (EOFError, OSError, json.JSONDecodeError) as e:
            errors.append({'file': path, 'error': str(e)[:100]})

dropped = 0
if DROP:
    keep = [x for x in lines if abs(x[7]) < 999 and all(abs(q[1]) < 999 for q in x[10])]
    dropped = len(lines) - len(keep)
    lines = keep

# A line: game, dec, line, turn, clicks, pick, capped, base, bonus, f, samples
L = len(lines)
game = np.array([x[0] for x in lines])
dec = np.array([x[1] for x in lines])
lineno = np.array([x[2] for x in lines])
capped = np.array([x[6] for x in lines])
base = np.array([x[7] for x in lines], dtype=float)
bonus = np.array([x[8] for x in lines], dtype=float)
F = np.array([x[9] for x in lines], dtype=float)
nsmp = np.array([len(x[10]) for x in lines])
# sample rows
s_line = np.repeat(np.arange(L), nsmp)
S = np.array([s for x in lines for s in x[10]], dtype=float).reshape(-1, 6)
s_val, s_settle, s_gain, s_open = S[:, 1], S[:, 2], S[:, 3], S[:, 4]
y = s_val - base[s_line]
line_mean = np.zeros(L)
np.add.at(line_mean, s_line, s_val)
line_mean = np.where(nsmp > 0, line_mean / np.maximum(nsmp, 1), np.nan)

games = sorted(set(game.tolist()))
deck_of = {g: (deals.get(g, {}).get('corp'), deals.get(g, {}).get('runner')) for g in games}
is_held_deck = {g: (deck_of[g][0] in held_decks or deck_of[g][1] in held_decks) for g in games}
pool = [g for g in games if not is_held_deck[g]]
perm = RNG.permutation(len(pool))
n_test = max(1, len(pool) // 10)
test_games = set(pool[i] for i in perm[:n_test])
rest = [pool[i] for i in perm[n_test:]]
n_val = max(1, len(rest) // 10)
val_games = set(rest[:n_val])
train_games_all = rest[n_val:]

def mask_lines(gs):
    gs = set(gs)
    return np.array([g in gs for g in game])

held_games = [g for g in games if is_held_deck[g]]
m_train_l = mask_lines(train_games_all)
m_val_l = mask_lines(val_games)
m_test_l = mask_lines(test_games)
m_held_l = mask_lines(held_games)

# ------------------------------------------------------------------------------------------------ models
lo = F[m_train_l].min(axis=0)
hi = F[m_train_l].max(axis=0)
span = np.where(hi > lo, hi - lo, 1.0)
X = (F - lo) / span  # train rows in [0, 1]; others may fall outside

def lin_fit(rows_l, ridge=1.0):
    sm = np.isin(s_line, np.nonzero(rows_l)[0])
    A = np.c_[X[s_line[sm]], np.ones(sm.sum())]
    w = np.linalg.solve(A.T @ A + ridge * np.eye(A.shape[1]), A.T @ y[sm])
    return lambda Xq: np.c_[Xq, np.ones(len(Xq))] @ w

def clip_relu(z):
    return np.clip(z, 0.0, 1.0)

def mlp_fit(rows_l, width=64, width2=32, epochs=60, lr=1e-3, batch=256, wd=1e-5, patience=8):
    sm = np.nonzero(np.isin(s_line, np.nonzero(rows_l)[0]))[0]
    vm = np.nonzero(np.isin(s_line, np.nonzero(m_val_l)[0]))[0]
    Xs, ys = X[s_line[sm]], y[sm]
    Xv, yv = X[s_line[vm]], y[vm]
    ysd = ys.std() or 1.0
    rng = np.random.default_rng(7)
    params = [
        rng.normal(0, np.sqrt(2 / NF), (NF, width)), np.full(width, 0.1),
        rng.normal(0, np.sqrt(2 / width), (width, width2)), np.full(width2, 0.1),
        rng.normal(0, np.sqrt(1 / width2), (width2, 1)), np.array([ys.mean() / ysd]),
    ]
    m = [np.zeros_like(p) for p in params]
    v = [np.zeros_like(p) for p in params]
    t = 0

    def forward(Xb, p):
        z1 = Xb @ p[0] + p[1]
        h1 = clip_relu(z1)
        z2 = h1 @ p[2] + p[3]
        h2 = clip_relu(z2)
        return z1, h1, z2, h2, (h2 @ p[4] + p[5])[:, 0]

    best = (np.inf, [q.copy() for q in params])
    bad = 0
    for ep in range(epochs):
        order = rng.permutation(len(Xs))
        for b in range(0, len(order), batch):
            ib = order[b:b + batch]
            Xb, yb = Xs[ib], ys[ib] / ysd
            z1, h1, z2, h2, out = forward(Xb, params)
            g_out = 2 * (out - yb)[:, None] / len(ib)
            g4 = h2.T @ g_out
            g5 = g_out.sum(axis=0)
            g_h2 = g_out @ params[4].T * ((z2 > 0) & (z2 < 1))
            g2 = h1.T @ g_h2
            g3 = g_h2.sum(axis=0)
            g_h1 = g_h2 @ params[2].T * ((z1 > 0) & (z1 < 1))
            g0 = Xb.T @ g_h1
            g1 = g_h1.sum(axis=0)
            grads = [g0 + wd * params[0], g1, g2 + wd * params[2], g3, g4 + wd * params[4], g5]
            t += 1
            for i, g in enumerate(grads):
                m[i] = 0.9 * m[i] + 0.1 * g
                v[i] = 0.999 * v[i] + 0.001 * g * g
                params[i] -= lr * (m[i] / (1 - 0.9 ** t)) / (np.sqrt(v[i] / (1 - 0.999 ** t)) + 1e-8)
        vl = np.sqrt(np.mean((forward(Xv, params)[4] * ysd - yv) ** 2))
        if vl < best[0] - 1e-4:
            best = (vl, [q.copy() for q in params])
            bad = 0
        else:
            bad += 1
            if bad >= patience:
                break
    p = best[1]
    return lambda Xq: forward(Xq, p)[4] * ysd, ep + 1

# ------------------------------------------------------------------------------------------------ metrics
def per_line(pred_fn):
    return pred_fn(X)

def rmse_samples(pred_l, rows_l):
    sm = np.isin(s_line, np.nonzero(rows_l)[0])
    return float(np.sqrt(np.mean((pred_l[s_line[sm]] - y[sm]) ** 2))) if sm.any() else float('nan')

def rmse_linemean(pred_l, rows_l):
    ok = rows_l & (nsmp == 2)
    return float(np.sqrt(np.mean((pred_l[ok] - (line_mean[ok] - base[ok])) ** 2))) if ok.any() else float('nan')

def decisions(rows_l):
    """Groups of line indices by (game, dec): replied lines, not capped, both samples, at least 2 lines."""
    groups = {}
    for i in np.nonzero(rows_l & (nsmp == 2) & (capped == 0))[0]:
        groups.setdefault((game[i], dec[i]), []).append(i)
    return [np.array(v) for v in groups.values() if len(v) >= 2]

def diff_and_pick(pred_l, rows_l):
    """Within-decision line differences (predicted vs the 2-sample means) and the pick agreement / regret."""
    errs = []
    agree = 0
    regret = []
    n = 0
    for g in decisions(rows_l):
        est = base[g] + pred_l[g] + bonus[g]
        obs = line_mean[g] + bonus[g]
        d_est = est[:, None] - est[None, :]
        d_obs = obs[:, None] - obs[None, :]
        iu = np.triu_indices(len(g), 1)
        errs.extend((d_est - d_obs)[iu].tolist())
        a, b = int(np.argmax(est)), int(np.argmax(obs))
        n += 1
        agree += 1 if (a == b or obs[a] == obs[b]) else 0
        regret.append(obs[b] - obs[a])
    if not n:
        return float('nan'), float('nan'), float('nan'), 0
    return float(np.sqrt(np.mean(np.square(errs)))), agree / n, float(np.mean(regret)), n

def report_model(name, pred_l, rows_l):
    d, agree, reg, n = diff_and_pick(pred_l, rows_l)
    return f'{name:<22} sample RMSE {rmse_samples(pred_l, rows_l):6.3f}  line-mean RMSE {rmse_linemean(pred_l, rows_l):6.3f}  diff RMSE {d:6.3f}  pick agree {agree:5.1%}  regret {reg:6.3f}  ({n} decisions)'

out = []
P = out.append
t0 = time.time()
P('# Corp value net overnight prototype: first fit')
P(f'implementation: numpy (least squares; hand-rolled MLP {NF} -> w -> 32 -> 1, clipped ReLU, Adam, plain squared error, early stop on a 10% validation split of the training games)')
P('')
P('## Data')
n_s = len(y)
P(f'deals (stdout): {len(deals)}; games with rows: {len(games)}; replied lines: {L}; reply samples (rows): {n_s}; lines a game {L / max(1, len(games)):.1f}; samples a game {n_s / max(1, len(games)):.1f}')
P(f'decisions with rows: {len(set(zip(game.tolist(), dec.tolist())))}; capped-decision lines: {int(capped.sum())}; lines without 2 samples: {int((nsmp != 2).sum())}')
P(f'features: {NF}; constant in training: {int((hi == lo).sum())}')
if DROP:
    P(f'--drop-decked: {dropped} lines left out (base or a sample at +-1000: deck-out or win on the leaf, outside sampledEndWorth)')
P(f'split: train games {len(train_games_all)}, validation {len(val_games)}, held-out games {len(test_games)}, held-out-deck games {len(held_games)} (decks: {sorted(held_decks)})')
P(f'label (value - base): mean {y.mean():.3f}, SD {y.std():.3f}; value SD {s_val.std():.3f}; base SD {base.std():.3f}')
two = nsmp == 2
first = np.zeros(L); second = np.zeros(L)
for i in np.nonzero(two)[0]:
    first[i], second[i] = lines[i][10][0][1], lines[i][10][1][1]
within = np.sqrt(np.mean((first[two] - second[two]) ** 2) / 2)
P(f'SD of the two samples within a line (pooled): {within:.3f}  -> floor for sample RMSE ~{within:.3f}; for line-mean RMSE the noise part is ~{within / np.sqrt(2):.3f}')
P(f'samples with a game end: {int(s_settle.sum())}; with Runner points gained: {int((s_gain > 0).sum())}; with open-remote agenda counted: {int((s_open > 0).sum())}')
if control['n']:
    P(f"control arm: {control['same']}/{control['n']} deals identical; decision ms patched {control['cn_dec'] / 1000:.0f}s vs plain {control['plain_dec'] / 1000:.0f}s ({(control['cn_dec'] / max(1, control['plain_dec']) - 1):+.1%}); hook time {hook_ms / 1000:.1f}s = {hook_ms / max(1, dec_ms):.2%} of all decision time")
if errors:
    P(f'errors: {len(errors)} (first: {json.dumps(errors[0])[:300]})')

P('')
P('## Held-out games (10% of games, split by game)')
P('(diff RMSE: error on within-decision line differences against the 2-sample means; pick: argmax of base + prediction + bonus vs argmax of the 2-sample reply; regret: mean 2-sample reply value given up. "leaf only" = constant 0: today\'s line leaf without a reply.)')
zero = np.zeros(L)
const = np.full(L, y[np.isin(s_line, np.nonzero(m_train_l)[0])].mean())
P(report_model('leaf only (0)', zero, m_test_l))
P(report_model('constant (train mean)', const, m_test_l))
lin = per_line(lin_fit(m_train_l))
P(report_model('linear', lin, m_test_l))
nets = {}
widths = [64] if QUICK else [32, 64, 128]
for w in widths:
    fn, ep = mlp_fit(m_train_l, width=w)
    nets[w] = per_line(fn)
    P(report_model(f'net {w}-32 ({ep} ep)', nets[w], m_test_l))
best_w = 64
net = nets[best_w]

P('')
P('## Held-out decks (games with a STANDARD_HELD_OUT deck; never trained on)')
if m_held_l.any():
    P(report_model('leaf only (0)', zero, m_held_l))
    P(report_model('constant', const, m_held_l))
    P(report_model('linear', lin, m_held_l))
    P(report_model(f'net {best_w}-32', net, m_held_l))
else:
    P('none in this data')

P('')
P('## Learning curve (net 64-32, held-out games; training games cut by game)')
for frac in ([0.5, 1.0] if QUICK else [0.25, 0.5, 1.0]):
    k = max(1, int(len(train_games_all) * frac))
    sub = mask_lines(train_games_all[:k])
    if frac == 1.0:
        p = net
    else:
        p = per_line(mlp_fit(sub, width=64)[0])
    lp = per_line(lin_fit(sub))
    P(f'{int(frac * 100):>3}% ({k} games): net sample RMSE {rmse_samples(p, m_test_l):.3f}, line-mean {rmse_linemean(p, m_test_l):.3f}, diff {diff_and_pick(p, m_test_l)[0]:.3f} | linear sample {rmse_samples(lp, m_test_l):.3f}')

P('')
P('## Residuals (held-out games; residual = prediction - label, label = value - base, Corp side: a positive mean means the model expects more for the Corp than the samples gave, i.e. it under-prices the Runner\'s damage)')
sm_test = np.isin(s_line, np.nonzero(m_test_l)[0])
res = net[s_line] - y
res_lin = lin[s_line] - y
def resline(name, m):
    m = m & sm_test
    if not m.any():
        P(f'{name:<40} n 0')
        return
    P(f'{name:<40} n {int(m.sum()):>6}  label mean {y[m].mean():7.3f}  net residual mean {res[m].mean():7.3f} (RMSE {np.sqrt(np.mean(res[m] ** 2)):.3f})  linear residual mean {res_lin[m].mean():7.3f}')
resline('all', np.ones(n_s, bool))
resline('game end in the sample', s_settle > 0)
resline('Runner gained points (steal/score)', s_gain > 0)
resline('open-remote agenda counted', s_open > 0)
resline('steal, open or game end', (s_settle > 0) | (s_gain > 0) | (s_open > 0))
resline('none of those', ~((s_settle > 0) | (s_gain > 0) | (s_open > 0)))
rem_pts = sum(F[:, idx[f'{r}.agendaPts']] for r in ['r1', 'r2', 'r3', 'rRest'])
rem_adv = sum(F[:, idx[f'{r}.adv']] for r in ['r1', 'r2', 'r3', 'rRest'])
resline('agenda in a remote', (rem_pts > 0)[s_line])
resline('no agenda in a remote', (rem_pts == 0)[s_line])
resline('advanced card in a remote', (rem_adv > 0)[s_line])
r1_ice = F[:, idx['r1.ice']]
r1_unrez = F[:, idx['r1.unrezzed']]
has_r1 = F[:, idx['r1.rootCards']] > 0
resline('top remote: no ice', (has_r1 & (r1_ice == 0))[s_line])
resline('top remote: all ice rezzed', (has_r1 & (r1_ice > 0) & (r1_unrez == 0))[s_line])
resline('top remote: some ice unrezzed', (has_r1 & (r1_unrez > 0))[s_line])
resline('agenda in remote, no ice', ((rem_pts > 0) & (r1_ice == 0))[s_line])

P('')
P('## Feature groups (permutation: held-out sample RMSE rise when the group is shuffled across rows; net 64-32)')
groups = {
    'corp globals': FEATURES[:12],
    'runner globals': FEATURES[12:35],
    'valuation parts': [n for n in FEATURES if n.startswith('v')],
}
for s in ['hq', 'rd', 'arc', 'r1', 'r2', 'r3', 'rRest']:
    groups[f'slot {s}'] = [n for n in FEATURES if n.startswith(s + '.')]
# The 64 net again (the same seed and data give the same fit) to permute its inputs
fn_net, _ = mlp_fit(m_train_l, width=64)
test_rows = np.nonzero(m_test_l)[0]
base_rmse = rmse_samples(fn_net(X), m_test_l)
for gname, cols in groups.items():
    Xp = X.copy()
    ci = [idx[c] for c in cols]
    sh = RNG.permutation(test_rows)
    Xp[np.ix_(test_rows, ci)] = X[np.ix_(sh, ci)]
    P(f'{gname:<16} {len(ci):>3} features  {rmse_samples(fn_net(Xp), m_test_l) - base_rmse:+.3f}')

P('')
P(f'(trained in {time.time() - t0:.0f} s)')
print('\n'.join(out))
