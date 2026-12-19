// Window count 12-16. ends = boards at the end of each Corp turn (what the Runner's turn meets); recs = Corp turn starts.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
const cards = JSON.parse(readFileSync('/home/user/an/cards.json', 'utf8'));
const typ = c => cards[c]?.t ?? '?';
const D = process.env.OUT ?? '/tmp/win1216';
const games = [];
games.push(...JSON.parse(readFileSync(D + '/fixtures.json', 'utf8')).filter(g => g.winner));
if (existsSync(D + '/sp')) for (const f of readdirSync(D + '/sp')) games.push(JSON.parse(readFileSync(D + '/sp/' + f, 'utf8')));
if (existsSync(D + '/std')) for (const f of readdirSync(D + '/std')) games.push(JSON.parse(readFileSync(D + '/std/' + f, 'utf8')));
for (const f of readdirSync(D + '').filter(f => f.startsWith('teacher-') && f.endsWith('.json'))) games.push(...JSON.parse(readFileSync(D + '/' + f, 'utf8')));
const isRemote = id => id.startsWith('remote');
const agendasIn = sv => (sv?.root ?? []).filter(c => typ(c[0]) === 'agenda').map(c => c[0]);
const count = xs => xs.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
const med = xs => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const mean = xs => { xs = xs.filter(Number.isFinite); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN; };
const f1 = x => (Number.isFinite(x) ? x.toFixed(1) : '-');
const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '-');
const remAg = snap => Object.entries(snap.corp.servers).filter(([id]) => isRemote(id)).flatMap(([id, sv]) => agendasIn(sv).map(c => id + '|' + c));
const by = {};
const keyOf = g => g.source + (g.source.startsWith('teacher') ? (g.runnerPlanner ? '' : ' (Runner planner off)') : '');
const sameDeals = new Set(existsSync(D + '/std') ? readdirSync(D + '/std').map(f => Number(f.split('.')[0])) : []);
for (const g of [...games]) if (g.source.startsWith('teacher') && sameDeals.has(g.seed)) games.push({ ...g, source: 'teacherDP16_sameDeals' , runnerPlanner: true });
for (const g of games) {
  const k = keyOf(g);
  const S = (by[k] ??= { games: 0, wins: 0, installs: [], scores: [], win: 0, winTaken: 0, loose: 0, looseTaken: 0, hqAgTurns: 0, rcEndMid: [], rcStartMid: [], drop: [], spend: [], tax: [] });
  S.games++;
  if (g.winner === 'corp') S.wins++;
  const ends = g.ends ?? [];
  const gMed = med(ends.filter(e => e.snap.turn >= 4).map(e => e.snap.runner.credits));
  for (const e of ends) if (e.snap.turn >= 6 && e.snap.turn <= 14) S.rcEndMid.push(e.snap.runner.credits);
  for (const r of g.recs) if (r.snap.turn >= 6 && r.snap.turn <= 14) S.rcStartMid.push(r.snap.runner.credits);
  if (g.runSpend) for (const [t, v] of Object.entries(g.runSpend)) if (t >= 4) S.spend.push(v);
  const actTurns = new Set();
  for (let i = 1; i < ends.length; i++) {
    const a = ends[i - 1].snap, b = ends[i].snap, cost = ends[i].cost;
    const rc = b.runner.credits;
    // Runner pool change across its own turn: end of Corp turn t-1 -> start of Corp turn t
    const startT = g.recs.find(r => r.snap.turn === b.turn);
    const prevRc = [ends[i - 1], ends[i - 2]].filter(Boolean).map(e => e.snap.runner.credits);
    const before = count(remAg(a));
    const placed = [];
    for (const x of remAg(b)) { if (before[x]) before[x]--; else placed.push(x); }
    for (const x of placed) {
      const [id, code] = x.split('|');
      const c = cost[id] ?? 0, ice = b.corp.servers[id]?.ice.length ?? 0;
      let fate = 'end';
      for (let q = i + 1; q < ends.length; q++) {
        const s2 = ends[q].snap, p2 = ends[q - 1].snap;
        const n2 = agendasIn(s2.corp.servers[id]).filter(z => z === code).length, n1 = agendasIn(p2.corp.servers[id]).filter(z => z === code).length;
        if (n2 >= n1) continue;
        fate = s2.corp.scored.filter(z => z === code).length > p2.corp.scored.filter(z => z === code).length ? 'scored' : s2.runner.scored.filter(z => z === code).length > p2.runner.scored.filter(z => z === code).length ? 'stolen' : 'other';
        break;
      }
      if (fate === 'end') fate = g.winner === 'corp' ? 'end-corpwon' : 'end-runnerwon';
      S.installs.push({ rc, cost: c, ice, fate, rel: rc - gMed, trend: prevRc.length === 2 ? rc - prevRc[1] : NaN, turn: b.turn });
      actTurns.add(b.turn);
    }
    const ps = count(a.corp.scored), prevRem = count(remAg(a).map(x => x.split('|')[1]));
    for (const [code, n] of Object.entries(count(b.corp.scored))) for (let j = 0; j < n - (ps[code] ?? 0); j++) {
      const exposed = (prevRem[code] ?? 0) > 0; if (exposed) prevRem[code]--;
      S.scores.push({ rc, rel: rc - gMed, trend: prevRc.length === 2 ? rc - prevRc[1] : NaN, exposed, turn: b.turn });
      actTurns.add(b.turn);
    }
  }
  const w0 = S.win, g0 = S.rcStartMid.length;
  // windows at Corp turn start
  for (const r of g.recs) {
    const a = r.snap; if (a.turn < 3) continue;
    const hqAg = a.corp.hq.filter(c => typ(c[0]) === 'agenda').length;
    if (!hqAg) continue;
    if (!ends.some(e => e.snap.turn === a.turn)) continue;
    S.hqAgTurns++;
    (S.hqHeld ??= []).push(hqAg);
    const rc = a.runner.credits;
    const costs = Object.entries(a.corp.servers).filter(([id, sv]) => isRemote(id) && sv.ice.length > 0 && sv.root.every(c => typ(c[0]) === 'upgrade')).map(([id]) => r.cost[id]);
    const took = actTurns.has(a.turn);
    if (costs.some(c => c === 999 || c > rc + 3)) { S.win++; if (took) S.winTaken++; }
    if (costs.some(c => c === 999 || c > rc)) { S.loose++; if (took) S.looseTaken++; }
  }
  (S.perWin ??= []).push(S.win - w0);
  { const last = ends[ends.length - 1]?.snap; if (last) { const sv = Object.entries(last.corp.servers); (S.remIce ??= []).push(sv.filter(([id]) => isRemote(id)).reduce((a, [, v]) => a + v.ice.length, 0)); (S.rez ??= []).push(...ends.filter(e => e.snap.turn >= 4).map(e => { const ice = Object.values(e.snap.corp.servers).flatMap(v => v.ice); return ice.length ? ice.filter(c => c[1]).length / ice.length : NaN; })); (S.cenIce ??= []).push(sv.filter(([id]) => !isRemote(id)).reduce((a, [, v]) => a + v.ice.length, 0)); } }
  (S.perRc ??= []).push(mean(g.recs.filter(r => r.snap.turn >= 6 && r.snap.turn <= 14).map(r => r.snap.runner.credits)));
}
const se = xs => { xs = xs.filter(Number.isFinite); const m = mean(xs); return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1) / xs.length); };
const order = ['jeffCorp_v_aiRunner', 'aiCorp_v_aiRunner', 'aiCorp1x_std_v_aiRunner', 'teacherDP16_sameDeals', 'teacherDP16_v_aiRunner', 'teacherDP16_v_aiRunner (Runner planner off)', 'aiCorp_v_jeffRunner'];
for (const k of order) {
  const S = by[k]; if (!S) continue;
  const I = S.installs, n = I.length;
  const locked = I.filter(x => x.cost === 999 || x.cost > x.rc + 3), tight = I.filter(x => x.cost !== 999 && x.cost > x.rc && x.cost <= x.rc + 3), open = I.filter(x => x.cost !== 999 && x.cost <= x.rc);
  const fates = xs => `scored ${pct(xs.filter(x => x.fate === 'scored').length, xs.length)}, stolen ${pct(xs.filter(x => x.fate === 'stolen').length, xs.length)}`;
  const rate = xs => `${xs.length} (${pct(xs.length, n)}): ${fates(xs)}`;
  console.log(`\n== ${k}: ${S.games} games, Corp won ${pct(S.wins, S.games)}`);
  console.log(`Runner credits T6-14: at Corp turn start ${f1(mean(S.rcStartMid))}, facing the board at Corp turn end ${f1(mean(S.rcEndMid))}; spent in runs per Runner turn ${f1(mean(S.spend))}`);
  console.log(`Remote agenda installs ${f1(n / S.games)}/game; Runner credits facing it ${f1(mean(I.map(x => x.rc)))} (vs game median ${f1(mean(I.map(x => x.rel)))}, change over prior 2 turns ${f1(mean(I.map(x => x.trend)))}); ${fates(I)}`);
  console.log(`  locked (break-in > credits+3, or no breaker): ${rate(locked)}`);
  console.log(`  tight (must click for credits):              ${rate(tight)}`);
  console.log(`  open (pool covers it):                       ${rate(open)}`);
  console.log(`  bare (0 ice): ${pct(I.filter(x => x.ice === 0).length, n)}`);
  const sc = S.scores;
  console.log(`Scores ${f1(sc.length / S.games)}/game, ${pct(sc.filter(x => !x.exposed).length, sc.length)} never sat installed over a Runner turn; Runner credits ${f1(mean(sc.map(x => x.rc)))} (vs game median ${f1(mean(sc.map(x => x.rel)))}, change over prior 2 turns ${f1(mean(sc.map(x => x.trend)))})`);
  { const r = sc.map(x => x.rel).filter(Number.isFinite); const t = sc.map(x => x.trend).filter(Number.isFinite); console.log(`Score timing: rel ${f1(mean(r))} ± ${f1(se(r))} SE (n ${r.length}); trend ${f1(mean(t))} ± ${f1(se(t))}; installs rel ${f1(mean(I.map(x => x.rel)))} ± ${f1(se(I.map(x => x.rel)))}`); }
  console.log(`Per game: locked windows ${f1(mean(S.perWin))} ± ${f1(se(S.perWin))} SE; Runner credits T6-14 ${f1(mean(S.perRc))} ± ${f1(se(S.perRc))} SE`);
  console.log(`Agendas in HQ at Corp turn start (T3+, turns with any) ${f1(mean(S.hqHeld ?? []))}; remote ice where agendas went in ${f1(mean(I.map(x => x.ice)))}; remote ice per game end ${f1(mean(S.remIce ?? []))}; central ice ${f1(mean(S.cenIce ?? []))}; ice rezzed at Corp turn end (T4+) ${pct(Math.round(100 * mean(S.rez ?? [])), 100)}`);
  console.log(`Turns starting with an agenda in HQ ${f1(S.hqAgTurns / S.games)}/game. Locked window open (iced empty remote) ${f1(S.win / S.games)}/game, used ${pct(S.winTaken, S.win)}; past-pool window ${f1(S.loose / S.games)}/game, used ${pct(S.looseTaken, S.loose)}`);
}
