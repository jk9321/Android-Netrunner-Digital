/** R-520 step 1.1: the four turns people ran twice, from the board after the first run: today's Runner's rest of the turn (8 id variants), and the steal search asked there. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
const [C, A, DK, L]: any[] = await Promise.all(['core', 'ai', 'data/decks', 'ai/playout'].map(m => import(`../../src/${m}`)));
const T = (s: any, i: any) => { const c = i && C.findCardAnywhere(s, i); return c ? C.cardDef(c).title : ''; };
const main = (s: any) => s.activePlayer === 'runner' && s.runner.clicks > 0 && !s.activeRun && !C.activePrompt(s) && !s.winner;
for (const [n, t] of [[143, 9], [143, 15], [147, 6], [101, 4]]) {
  const d = JSON.parse(readFileSync(new URL(`../../tests/fixtures/human-games/report-${n}.json`, import.meta.url), 'utf8'));
  let s: any = d.startsAt === 'state' ? structuredClone(d.state) : C.createInitialGameState(DK.deckGameSetup(d.config.seed, d.config.corpDeck, d.config.runnerDeck));
  if (d.startsAt !== 'state' && d.startStops) s = { ...s, stops: d.startStops };
  let runs = 0, at: any = null, start: any = null;
  for (const m of d.moves) { const p = s; s = C.executeAction(s, m); if (s.turnNumber === t && main(s)) { start ??= s; if (runs && !at) at = s; } if (s.turnNumber === t && s.activeRun && !p.activeRun) runs++; if (s.turnNumber > t) break; }
  const from = (q: any, label: string) => {
    q = { ...structuredClone(q), stops: { corp: 'ai', runner: 'ai' } };
    const r = A.createAgent('runner', 'normal'), got = r.askSteal(q);
    console.log(`#${n} T${t} ${label}: clicks ${q.runner.clicks}, credits ${q.runner.credits} v ${q.corp.credits} | ${Object.values(q.corp.servers).filter((v: any) => v.isRemote).map((v: any) => `${v.id}[${v.ice.map((c: any) => T(q, c.instanceId) + (c.isRezzed ? '' : '*'))}]${v.root.map((c: any) => T(q, c.instanceId))}`).join(' ')}\n   search: ${got.held ? [...got.held.line.steps.map((x: any) => `${x.action.type} ${T(q, x.action.cardInstanceId)}`), 'run ' + got.held.line.target].join(' > ') : 'no line'}${got.capped ? ' (capped)' : ''}`);
    for (let v = 0; v < 8; v++) {
      const b = structuredClone(q); if (v) b.id += '-v' + v;
      const g: any = new L.GameRunner(b, { corp: A.createAgent('corp', 'normal'), runner: A.createAgent('runner', 'normal') }), did: string[] = [];
      for (let k = 0; k < 600 && !g.state.winner && g.state.activePlayer === 'runner'; k++) { const p = g.state; if (!g.step()) break; const a = g.last; if (a?.player === 'runner' && main(p)) did.push(`${a.type.replace(/_/g, ' ').toLowerCase()} ${T(p, a.cardInstanceId)}${a.targetServerId ?? ''}`); }
      console.log(`   v${v} points ${g.state.runner.score - q.runner.score}: ${did.join(' > ')}`);
    }
  };
  if (at) from(at, 'after the first run'); else console.log(n, t, 'no board');
}
