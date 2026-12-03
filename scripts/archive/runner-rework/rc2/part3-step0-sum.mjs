// R-C2 Part 3 step 0 (brief runner-rework/briefs/rc2-part3-terms.md rev 1): the parts of a part0.ts RUN=arms run that
// part0-sum.mjs does not print. (b) M8: per family arm, the share of playing-Runner boards where the base's draw row is in
// the planner's intake of four and the arm's is not (out), or the reverse (in), self-play and people's boards apart.
// (c) F3: A5's and A15's prompt boards: fires a game by pool, the base's pick against the sourdough arm's (the chain's).
// (d) F5: tagged Runner main boards by the clock's regime (A: 1.5 perTurn <= 3.25, no last-click jump; B: partial; C:
// perTurn > 6.5, the full jump), by clicks left, with REMOVE_TAG's row on the base (flat) and on the tag arm (the board's
// difference), the base and arm picks, and the person's move.
//   node scripts/archive/runner-rework/rc2/part3-step0-sum.mjs <dir>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(txt|json|out)$/.test(f)) files.push(p);
  }
};
walk(process.argv[2]);
const rec = {};
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const i = line.indexOf('{"kind"');
    if (i < 0) continue;
    try {
      const j = JSON.parse(line.slice(i));
      (rec[j.kind] ??= []).push(j);
    } catch {
      /* a cut line */
    }
  }
const by = k => rec[k] ?? [];
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}% (${a}/${b})` : '-');
const f2 = x => (Number.isFinite(x) ? x.toFixed(2) : '-');
const P = (...x) => console.log(...x);
const groupOf = a => (a.src.startsWith('human:') ? (a.who === 'people' ? `people ${a.pool}` : `ours on a person`) : a.pool);
const deals = by('deal');
const gamesIn = pool => new Set(deals.filter(d => groupOf({ src: d.src, who: d.person === 'runner' ? 'people' : 'x', pool: d.pool }) === pool || d.pool === pool).map(d => d.src)).size;

// (b) M8
const arms = by('arms');
P(`# R-C2 Part 3 step 0 extras (${arms.length} playing-Runner boards, ${by('sourdough').length} A5/A15 boards)`);
P('\n## (b) M8: the draw row and the planner\'s intake of four, per arm (boards where it leaves / enters)');
const names = [...new Set(arms.flatMap(a => Object.keys(a.res)))].filter(n => n !== 'base' && n !== 'domOff');
for (const [label, sel] of [['self-play', a => !a.src.startsWith('human:')], ["people's boards", a => a.who === 'people']]) {
  const xs = arms.filter(sel);
  if (!xs.length) continue;
  P(`- ${label}: ${xs.length} boards, the base's intake holds a draw on ${pct(xs.filter(a => a.draw4).length, xs.length)}`);
  for (const n of names) {
    const out = xs.filter(a => a.intake?.[n] === 'out').length;
    const inn = xs.filter(a => a.intake?.[n] === 'in').length;
    P(`  - ${n}: draw leaves ${pct(out, xs.length)}, enters ${pct(inn, xs.length)}`);
  }
}

// (c) F3
const sd = by('sourdough');
P('\n## (c) F3: A5 (Read-Write Share host, 36022) and A15 (Methuselah trash, 36020)');
const pools = [...new Set(sd.map(groupOf))];
const games = {};
for (const d of deals) {
  const g = d.src.startsWith('human:') ? (d.person === 'runner' ? `people ${d.pool}` : 'ours on a person') : d.pool;
  games[g] = (games[g] ?? new Set()).add(d.src);
}
for (const card of ['36022', '36020']) {
  for (const pool of Object.keys(games)) {
    const xs = sd.filter(a => a.card === card && groupOf(a) === pool);
    const fired = xs.filter(a => a.fired.includes(card === '36022' ? 'shareHostPick' : 'methuselahFeed'));
    const ng = games[pool].size;
    P(`- ${card === '36022' ? 'A5' : 'A15'} ${pool}: asked ${xs.length} on ${new Set(xs.map(a => a.src)).size} of ${ng} games; entry fired ${fired.length} (${f2(fired.length / ng)} a game); base = arm ${pct(xs.filter(a => a.base === a.arm).length, xs.length)}`);
    for (const a of xs.slice(0, 12)) P(`  - ${a.src} T${a.T}: ${a.cands} candidates, grip ${a.grip}; base ${a.base}, chain (arm) ${a.arm}${a.person ? `, the recorded move ${a.person}` : ''}`);
  }
}
const sdPicks = {};
for (const a of sd.filter(x => x.card === '36022')) sdPicks[`${a.base} -> ${a.arm}`] = (sdPicks[`${a.base} -> ${a.arm}`] ?? 0) + 1;
P(`- A5 picks, base -> chain: ${Object.entries(sdPicks).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join('; ') || 'none'}`);

// (d) F5
P('\n## (d) F5: tagged Runner main boards by the clock\'s regime');
const tagged = arms.filter(a => a.tags);
for (const [label, sel] of [['self-play', a => !a.src.startsWith('human:')], ["people's boards", a => a.who === 'people'], ['ours on a person', a => a.who === 'aiOnHuman']]) {
  const xs = tagged.filter(sel);
  if (!xs.length) continue;
  P(`\n### ${label}: ${xs.length} tagged boards`);
  P('regime | clicks | boards | perTurn mean | REMOVE_TAG flat (base) mean | board diff (arm) mean | arm row > 0 | base top = clear | arm top = clear | base pick clear | arm pick clear | person clears');
  for (const r of ['A', 'B', 'C']) {
    for (const ck of ['1', '2+']) {
      const ys = xs.filter(a => a.tags.regime === r && (ck === '1' ? a.tags.clicks === 1 : a.tags.clicks > 1));
      if (!ys.length) continue;
      const m = f => { const v = ys.map(f).filter(x => typeof x === 'number'); return v.length ? v.reduce((p, q) => p + q, 0) / v.length : NaN; };
      const clr = k => ys.filter(a => (a.res[k === 'base' ? 'base' : 'tag']?.[k === 'base' || k === 'arm' ? 'top' : 'pick'] ?? '').startsWith('REMOVE_TAG')).length;
      const top = k => ys.filter(a => (a.res[k]?.top ?? '').startsWith('REMOVE_TAG')).length;
      const pick = k => ys.filter(a => (a.res[k]?.pick ?? '').startsWith('REMOVE_TAG')).length;
      void clr;
      P(`${r} | ${ck} | ${ys.length} | ${f2(m(a => a.tags.perTurn))} | ${f2(m(a => a.tags.base?.score))} | ${f2(m(a => a.tags.arm?.score))} | ${pct(ys.filter(a => (a.tags.arm?.score ?? -1) > 0).length, ys.length)} | ${top('base')} | ${top('tag')} | ${pick('base')} | ${pick('tag')} | ${ys.filter(a => a.tags.person === 'tag').length}`);
    }
  }
  const ids = {};
  for (const a of xs.filter(a => a.tags.clearing)) ids[a.tags.id] = (ids[a.tags.id] ?? 0) + 1;
  P(`identities with their own tag clear (tagClear): ${Object.entries(ids).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`);
}
P(`\nerrors: ${by('err').length + by('error').length}${by('err').slice(0, 3).map(e => `\n  ${JSON.stringify(e).slice(0, 300)}`).join('')}`);
