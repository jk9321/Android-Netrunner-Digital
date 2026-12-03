import { readFileSync, readdirSync } from 'node:fs';
// Untangle U0, count 2 follow-up: U1w's cap (evals + walk questions + walk nodes / 50) at the look-ahead p99, with and without the
// decisions of F143 (reply runLine walks over T143 nodes a call) and F144 (Muse decks, reply evaluations over T144 a Runner decision).
//   node scripts/archive/untangle/u-cap.mjs <u-time out dir> [T143 2000] [T144 20]
const dir = process.argv[2]; const R = [];
const decks = readdirSync('src/data/testDecks').map(f => readFileSync('src/data/testDecks/' + f, 'utf8')).join('\n');
const names = []; for (const m of decks.matchAll(/name: "((?:[^"\\]|\\.)*)"[\s\S]*?cards: \{([^}]*)\}/g)) if (/"Muse"/.test(m[2])) names.push(JSON.parse('"' + m[1] + '"'));
const muse = Object.fromEntries([['batch', '46375938025'], ['nrdb', '46377390531']].map(([p, r]) => [p, JSON.parse(readFileSync(`scripts/untangle/deals-${r}.json`, 'utf8')).filter(x => names.includes(x.runnerDeck)).map(x => x.seed)]));
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) for (const l of readFileSync(dir + '/' + f, 'utf8').split('\n')) { if (!l.startsWith('{"kind":"dec"')) continue; const x = JSON.parse(l);
  const sum = (o, t) => Object.entries(o ?? {}).reduce((a, [k, v]) => a + (t(k) ? (Array.isArray(v) ? v[2] : v) : 0), 0);
  const inR = k => k.includes('runnerReply');
  R.push({ ms: x.ms, ran: x.plan === 'ran', ev: sum(x.t, k => k === 'evaluate' || k.endsWith('/evaluate')), wn: sum(x.c, k => k.endsWith('walkN')), wq: sum(x.c, k => k.endsWith('walkQ')),
    rwn: sum(x.c, k => inR(k) && k.endsWith('walkN')), rrl: sum(x.t, k => k.endsWith('runnerReply/runLine')), rev: sum(x.t, k => k.endsWith('runnerReply/evaluate')), rdec: x.rs?.dec ?? 0,
    muse: (muse[x.pool] ?? []).includes(x.seed), pool: x.pool, seed: x.seed }); }
const qq = (a, p) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))];
const ran = R.filter(r => r.ran);
const npl = ran.filter(r => r.rrl).map(r => r.rwn / r.rrl), epd = ran.filter(r => r.rdec).map(r => r.rev / r.rdec);
console.log('reply walk nodes per runLine: p50', qq(npl, .5).toFixed(0), 'p90', qq(npl, .9).toFixed(0), 'p99', qq(npl, .99).toFixed(0), 'p99.9', qq(npl, .999).toFixed(0));
console.log('reply evals per Runner decision: p50', qq(epd, .5).toFixed(1), 'p90', qq(epd, .9).toFixed(1), 'p99', qq(epd, .99).toFixed(1), 'muse p50', qq(ran.filter(r=>r.muse&&r.rdec).map(r=>r.rev/r.rdec), .5).toFixed(1), 'non-muse p99', qq(ran.filter(r=>!r.muse&&r.rdec).map(r=>r.rev/r.rdec), .99).toFixed(1));
const T143 = Number(process.argv[3] ?? 2000), T144 = Number(process.argv[4] ?? 20);
const f143 = r => r.rrl > 0 && r.rwn / r.rrl > T143, f144 = r => r.muse && r.rdec > 0 && r.rev / r.rdec > T144;
const u = r => r.ev + r.wq + r.wn / 50;
for (const [lab, S] of [['all ran', ran], ['ran less F143/F144', ran.filter(r => !f143(r) && !f144(r))]]) {
  const cap = qq(S.map(u), .99), all = lab === 'all ran' ? R : R.filter(r => !f143(r) && !f144(r));
  console.log(lab, 'n', S.length, 'p50', qq(S.map(u), .5).toFixed(0), 'p99', cap.toFixed(0), 'max', Math.max(...S.map(u)).toFixed(0), 'touch ran', (S.filter(r => u(r) > cap).length / S.length * 100).toFixed(2) + '%', 'touch all', (all.filter(r => u(r) > cap).length / all.length * 100).toFixed(2) + '%', 'ms p99', qq(S.map(r => r.ms), .99).toFixed(0), 'ms max', Math.max(...S.map(r => r.ms)).toFixed(0));
}
console.log('left out: F143', ran.filter(f143).length, 'F144', ran.filter(f144).length, 'both', ran.filter(r => f143(r) && f144(r)).length, 'ms share', (ran.filter(r => f143(r) || f144(r)).reduce((a, r) => a + r.ms, 0) / ran.reduce((a, r) => a + r.ms, 0) * 100).toFixed(1) + '%');
