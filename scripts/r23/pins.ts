/* eslint-disable */
// R-23: three boards of the suite whose pick moves, played on by srcor and by src for the side that picks (srcor for the other), to the end of the
// Corp's next turn, `seeds` variants. BOARD=ansel|vic|t18
import { readFileSync } from 'node:fs';
const load = async (at: string) => { const g = (m: string) => import(`${process.cwd()}/${at}/${m}.ts`) as any; return { C: await g('core/index'), A: await g('ai/index'), D: await g('data/decks'), P: await g('data/testDecks/standardPool'), L: await g('ai/playout') }; };
const T: any = { now: await load('srcor'), fix: await load('src') }; const { C, D, P, L } = T.now;
const J = (p: string) => JSON.parse(readFileSync(p, 'utf8')); const seeds = Number(process.env.SEEDS ?? 8);
const name = (s: any, i?: string) => { const c = i && C.findCardAnywhere(s, i); return c ? C.cardDef(c).title : i ?? ''; };
const f = (s: any, a: any) => [a.type, name(s, a.cardInstanceId), a.targetServerId ?? a.serverId ?? '', (a.choice?.cardInstanceIds ?? []).map((x: string) => name(s, x)).join('+'), a.choice?.optionId ?? ''].filter(Boolean).join(' ');
let s0: any, moves: any[] = [], side = 'corp', start: any;
if (process.env.BOARD === 'ansel') { const r = J('tests/fixtures/human-games/report-49.json'); start = { ...C.createInitialGameState(D.deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops }; moves = r.moves.slice(0, 111); }
else if (process.env.BOARD === 'vic') { const g = J('tests/fixtures/r440/ribbon-700378.json'), d = (id: string) => P.STANDARD_POOL_DECKS.find((x: any) => x.id === id); side = 'runner'; start = { ...C.createInitialGameState(D.deckGameSetup(g.seed, d(g.corp), d(g.runner))), stops: { corp: 'ai', runner: 'ai' } }; moves = g.moves; }
else start = J('tests/fixtures/tag-loss-time/t18-corp.json');
for (const n of (process.env.TREES ?? 'now,fix').split(',')) {
  const out: any[] = [];
  for (let v = Number(process.env.FROM ?? 0); v < Number(process.env.FROM ?? 0) + seeds; v++) {
    const a = T[n].A.createAgent(side, 'normal'), o = T.now.A.createAgent(side === 'corp' ? 'runner' : 'corp', 'normal');
    let s = structuredClone(start); for (const m of moves) { a.observe?.(s); s = C.executeAction(s, m); } a.observe?.(s);
    s = structuredClone(s); s.stops = { corp: 'ai', runner: 'ai' }; if (v) s.id += '-v' + v; s0 = s;
    const g: any = new L.GameRunner(s, { [side]: a, [side === 'corp' ? 'runner' : 'corp']: o } as any);
    let corpTurns = 0, was = s.activePlayer, k = 0; const line: string[] = [];
    while (!g.state.winner && k++ < 1500) { const b = g.state; if (!g.step()) break; if (!v && b.turnNumber === s0.turnNumber && b.activePlayer === side && g.last.player === side) line.push(f(b, g.last)); const x = g.state; if (x.activePlayer !== was) { if (was === 'corp' && (side === 'runner' || corpTurns++ > 0)) break; was = x.activePlayer; } }
    const x = g.state; if (!v) console.log(process.env.BOARD, n, 'T', s0.turnNumber, 'corp cr', s0.corp.credits, 'cl', s0.corp.clicks, 'runner cr', s0.runner.credits, 'cl', s0.runner.clicks, 'tags', s0.runner.tags, 'score', s0.corp.score, s0.runner.score, '\n   ', line.join(' / '));
    out.push([x.corp.score - s0.corp.score, x.runner.score - s0.runner.score, x.corp.credits, x.runner.credits, x.winner ?? '-']);
  }
  const m = (i: number) => (out.reduce((k, o) => k + o[i], 0) / out.length).toFixed(2);
  console.log('   corp points', m(0), 'runner points', m(1), 'credits', m(2), m(3), 'won', out.map(o => o[4][0]).join(''));
}
