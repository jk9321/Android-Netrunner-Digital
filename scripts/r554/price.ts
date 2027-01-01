/* eslint-disable */
/* R-554: is an engine card down early worth its price to our Runner? Whole games of today's AIs, Umbrella Supremacy, each deal three ways that are the same until the Runner's turn 3 starts:
   base   nothing changes
   card   up to 2 engine cards of its hand go on the table through the engine's own install, and the credits and clicks that took are given back
   money  the same cards stay in hand, and it gets their printed cost plus 2 credits a card (the click)
   hold   as money, and the Runner may not install those cards before turn `till` (8): its next best choice is taken instead. Today's Runner puts about two in three of them
          down by itself within 3 turns once it has the money, so card less money mostly reads "now or a little later"; card less hold reads the card against its price
   Deals with no such card at that moment are printed as {skip} and not played on. Money and draw cards go before memory and discount; within a group, the order of the hand.
   Nothing is trashed for room, no second console, no second copy of a unique card. Urban Art Vernissage is left out (forced, it lost). No src change.
   ARGS="from=83000000 per=67" SHARD=0/256 */
import { cardDef, executeAction, createInitialGameState, getLegalActions, activePrompt } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS, STANDARD_HELD_BACK } from '../../src/data/testDecks/standardPool';
import { clearBuildTargets } from '../../src/ai/valueModel';
const src = `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`;
const arg = (k: string, d: string) => src.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [sh, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = +arg('from', '83000000'), per = +arg('per', '67'), max = +arg('max', '1e9'), turn = +arg('turn', '3'), cap = +arg('cap', '2'), till = +arg('till', '8'), dose = arg('dose', '') === '1';
const P = STANDARD_POOL_DECKS as any[], T = (c: any) => cardDef(c).title;
const MONEY = ['Daily Casts', 'Environmental Testing', 'Paladin Poemu', 'Azimat', 'Dr. Nuka Vrolyck'], ROOM = ['LilyPAD', 'DZMZ Optimizer'];
const runner = P.find(d => d.id === 'std-umbrella-supremacy'), corps = P.filter(d => d.side === 'corp' && !STANDARD_HELD_BACK.includes(d.id));
const ids = (s: any) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
const PAD = 60;

/** The board with up to `cap` engine cards installed for nothing, and what was installed. Every change is made on a copy no legality was asked of. */
function put(state: any, agent: any) {
  let s = state; const got: { id: string; t: string; cost: number }[] = [];
  const pool = [...MONEY, ...ROOM].flatMap(t => state.runner.grip.filter((c: any) => T(c) === t)).sort((a: any, b: any) => Number(ROOM.includes(T(a))) - Number(ROOM.includes(T(b))));
  for (const c of pool) {
    if (got.length >= cap) break;
    const rich = structuredClone(s); rich.runner.credits += PAD; rich.runner.clicks += 4;
    const a: any = getLegalActions(rich, 'runner').find((x: any) => x.type === 'INSTALL_CARD' && x.cardInstanceId === c.instanceId && !x.trashFirst?.length && !x.hostInstanceId);
    if (!a) continue;
    if (/console/i.test(cardDef(c).keywords ?? '') && ids(s).some((x: any) => /console/i.test(cardDef(x).keywords ?? ''))) continue;
    let n: any = executeAction(rich, a); let q = 0;
    while (!n.winner && activePrompt(n) && activePrompt(n)!.side === 'runner' && q++ < 20) n = executeAction(n, agent.chooseAction(n));
    if (n.winner || activePrompt(n) || !ids(n).some((x: any) => x.instanceId === c.instanceId) || ids(n).length !== ids(s).length + 1) { bad++; continue; }
    const back = structuredClone(n); back.runner.credits = s.runner.credits; back.runner.clicks = s.runner.clicks;
    got.push({ id: c.instanceId, t: T(c), cost: cardDef(c).cost ?? 0 }); s = back;
  }
  return { s, got };
}
let bad = 0;
function play(arm: string, seed: number, corp: any) {
  clearBuildTargets();
  const ra: any = createAgent('runner', 'normal');
  let got: any[] = [], barred = 0, idle = 0;
  if (arm === 'hold') {
    const orig = ra.chooseAction.bind(ra), rank = ra.rankMainActions.bind(ra); let R: any[] = [];
    ra.rankMainActions = (s: any, l: any) => (R = rank(s, l));
    const mine = (a: any) => a?.type === 'INSTALL_CARD' && got.some(x => x.id === a.cardInstanceId);
    ra.chooseAction = (s: any) => {
      R = []; const a = orig(s);
      if (s.turnNumber >= till || !mine(a)) return a;
      barred++;
      const next = R.find(y => y.score > -1e6 && !mine(y.action))?.action ?? { type: 'GAIN_CREDIT', player: 'runner' };
      if (['GAIN_CREDIT', 'END_TURN', 'PASS'].includes(next.type)) idle++;
      return next;
    };
  }
  const g: any = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } } as any, { corp: createAgent('corp', 'normal'), runner: ra });
  let q = 0, last = -1, done = false, hit: any = null; const o: any = { p5: 0, p10: 0, runs: 0, r5: 0, inst: 0, turns: 0, cr: 0, hand: 0, own: 0, own3: 0, ownTill: 0 };
  while (!g.state.winner && q++ < 20000) {
    const b = g.state;
    if (!done && b.turnNumber === turn && b.activePlayer === 'runner' && b.runner.clicks > 0 && !b.activeRun && !activePrompt(b) && !b.priority) {
      done = true;
      // The other arms read the pick on a copy's own agent, so their games stay as they are
      const r = put(b, arm === 'card' ? ra : createAgent('runner', 'normal')); got = r.got;
      if (!got.length) return { skip: true };
      hit = { cr: b.runner.credits, hand: b.runner.grip.length, sc: [b.runner.score, b.corp.score] };
      if (dose) return { got: got.map(x => x.t), cost: got.reduce((n, x) => n + x.cost, 0), ...hit };
      if (arm === 'card') g.state = r.s;
      if (arm === 'money' || arm === 'hold') { const m = structuredClone(b); m.runner.credits += got.reduce((n, x) => n + x.cost + 2, 0); g.state = m; }
    }
    const c = g.state;
    if (c.activePlayer === 'runner' && c.turnNumber !== last && c.runner.clicks > 0) { last = c.turnNumber; o.turns++; o.cr += c.runner.credits; o.hand += c.runner.grip.length; }
    if (!g.step()) break;
    const n = g.state, m: any = g.last;
    if (n.activeRun && !c.activeRun) { o.runs++; if (c.turnNumber <= 5) o.r5++; }
    if (c.activePlayer === 'runner') { const d = n.runner.score - c.runner.score; if (c.turnNumber <= 5) o.p5 += d; if (c.turnNumber <= 10) o.p10 += d; }
    if (m?.player === 'runner' && m.type === 'INSTALL_CARD') { o.inst++; if (got.some(x => x.id === m.cardInstanceId)) { o.own++; if (c.turnNumber <= turn + 2) o.own3++; if (c.turnNumber < till) o.ownTill++; } }
  }
  const e = g.state, z = Math.max(1, o.turns);
  if (!done) return { skip: true, early: true };
  return { win: e.winner, rp: e.runner.score, cp: e.corp.score, T: e.turnNumber, why: e.winReason, death: e.winner === 'corp' && /flatline|damage/i.test(e.winReason ?? ''), ...o, barred, idle, cr: +(o.cr / z).toFixed(2), hand: +(o.hand / z).toFixed(2), got: got.map(x => x.t), cost: got.reduce((n, x) => n + x.cost, 0), at: hit };
}
if (sh === 0) console.log(JSON.stringify({ corps: corps.length, deals: per * corps.length }));
let n = 0;
for (let i = 0; i < per * corps.length; i++) {
  if (i % of !== sh) continue; if (n++ >= max) break;
  const corp = corps[i % corps.length], seed = from + i, t = Date.now(); const out: any = { seed, corp: corp.id };
  for (const arm of dose ? ['card'] : ['card', 'money', 'hold', 'base']) { out[arm] = play(arm, seed, corp); if (out[arm].skip) { out.skip = true; break; } }
  if (bad) { out.bad = bad; bad = 0; }
  out.ms = Date.now() - t; console.log(JSON.stringify(out));
}
