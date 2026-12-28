/**
 * Early trashes (after R-521): recorded boards (early-trash-boards.json, moves up to and with the trash) where the Runner, on turns 2 to 4,
 * paid to trash a card and was left on 2 credits or fewer. The trash (a) v leaving the card (b), played on by srcbase on both
 * sides, `seeds` id variants, read after each of `rounds` Corp turns. `now`: what srcbase answers there today. Measurement only.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
const load = async (at: string) => { const [C, A, D, P, L, TP] = await Promise.all(['core', 'ai', 'data/decks', 'data/testDecks/standardPool', 'ai/playout', 'ai/turnPlanner'].map(m => import(`${process.cwd()}/${at}/${['core', 'ai'].includes(m) ? m + '/index' : m}.ts`))); return { C, A, D, P, L, TP } as any; };
const T: any = { now: await load('srcbase') }; const { C, D, P, L } = T.now; const arg = (name: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${name}=(\\S+)`))?.[1];
const [k, n] = (process.env.SHARD ?? '0/1').split('/').map(Number), seeds = Number(arg('seeds') ?? 8), rounds = Number(arg('rounds') ?? 5);
const copy = (X: any, side: string, a: any) => {
  const c = X.A.createAgent(side, 'normal');
  for (const key of Object.keys(a)) {
    if (typeof a[key] === 'function') continue;
    try {
      const v = structuredClone(a[key]), d = Object.getOwnPropertyDescriptor(c, key), pr = c[key] && typeof c[key] === 'object' ? Object.getPrototypeOf(c[key]) : null;
      if (d?.writable && (!pr || [Object.prototype, Array.prototype, Map.prototype, Set.prototype].includes(pr))) c[key] = v; else Object.assign(c[key], v);
    } catch { /* keeps the fresh agent's own */ }
  }
  return c;
};
const rig = (s: any) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources, ...Object.values(s.corp.servers).flatMap((v: any) => v.ice.flatMap((i: any) => (i.hostedCards ?? []).filter((c: any) => C.cardDef(c).side_code === 'runner')))];
const breakers = (s: any) => new Set(rig(s).filter((c: any) => /icebreaker/i.test(C.cardDef(c).keywords ?? '')).map((c: any) => c.cardCode)).size;

const find = (x: string) => P.STANDARD_POOL_DECKS.find((d: any) => d.name === x);
function play(s0: any, first: any, from: any, v: number) { const st = structuredClone(s0); st.id += '-v' + v; const g: any = new L.GameRunner(st, { corp: T.now.A.createAgent('corp', 'normal'), runner: copy(T.now, 'runner', from) } as any); g.state = C.executeAction(g.state, first); const at: any[] = []; let was = g.state.activePlayer, steps = 0; const [r0, c0] = [st.runner.score, st.corp.score];
 const read = () => { const x = g.state; return { r: x.runner.score - r0, c: x.corp.score - c0, dead: +(x.winner === 'corp' && x.corp.score < 7), w: x.winner ?? '', cr: x.runner.credits, ccr: x.corp.credits, rig: rig(x).length, br: breakers(x) }; };
 while (!g.state.winner && steps++ < 4000 && at.length < rounds) { if (!g.step()) break; const x = g.state; if (x.activePlayer !== was) { if (was === 'corp') at.push(read()); was = x.activePlayer; } } while (at.length < rounds) at.push(read()); return at; }
const boards: any[] = JSON.parse(readFileSync(new URL('./early-trash-boards.json', import.meta.url), 'utf8'));
for (const b of boards.filter((_: any, i: number) => i % n === k)) {
  const deck = (id: string) => P.STANDARD_POOL_DECKS.find((d: any) => d.id === id);
  let s: any = { ...C.createInitialGameState(D.deckGameSetup(b.seed, deck(b.corp), deck(b.rd))), stops: b.stops };
  const ag: any = T.now.A.createAgent('runner', 'normal'), last = b.moves[b.moves.length - 1];
  for (const m of b.moves.slice(0, -1)) { ag.observe?.(s); s = C.executeAction(s, m); }
  ag.observe?.(s);
  const no = { ...last, choice: { ...last.choice, trash: false } };
  const now = copy(T.now, 'runner', ag).chooseAction(structuredClone(s));
  const base = { rd: b.rd, corp: b.corp, seed: b.seed, t: s.turnNumber, clicks: s.runner.clicks, cr: s.runner.credits, left: s.runner.credits - b.paid, card: b.card, type: b.type, now: now.choice?.trash };
  for (let v = 0; v < seeds; v++) console.log(JSON.stringify({ ...base, v, a: play(s, last, ag, v), b: play(s, no, ag, v) }));
}
