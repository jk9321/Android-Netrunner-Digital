/**
 * R-487 build attack (red team, 12-26): deals v damage Corps between the base Runner (srcbase/, beta de360e90) and the build's, the
 * Corp being beta's on both sides, plain or with one habit of a person's laid over it. One JSON line a game, one a fork.
 *   arms: <corp>:<runner>, corp = plain | park | feed, runner = base | new
 *   park: an agenda that hits as it is scored (Fujii, Azef, Orbital on a tagged Runner) is left finished on the table until its score kills or wins, at
 *     most 4 Corp turns; the clicks go to cards and credits meanwhile
 *   feed: Charlotte Caçador goes into a remote as soon as it is in HQ and is advanced, facedown, to 3 counters (it isn't rezzed below 3)
 *   In plain:base the build's Runner is asked every decision too; where base runs and the build does not (at most 2 a game), both picks are
 *   played to the end by the build's Runner from the same board, on `deals` orders of R&D and the stack.
 *   SHARD=0/256 ARGS="seeds=49500000 per=8" bun scripts/r487/attack.ts
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, advancementRequirement, cardDef, createInitialGameState, executeAction, getLegalActions } from '../../src/core';
import { createAgent } from '../../src/ai';
import { createAgent as createBase } from '../../srcbase/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
type Any = any; // eslint-disable-line
const per = Number(arg('per', '8')), few = Number(arg('few', '4')), seeds = Number(arg('seeds', '49500000')), n = Number(arg('n', '1000000')), DEALS = Number(arg('deals', '6'));
const std = (id: string) => { const d = STANDARD_POOL_DECKS.find(x => x.id === id); if (!d) throw new Error(id); return d as Any; };
const au = JSON.parse(readFileSync(new URL('./au-lists.json', import.meta.url), 'utf8')) as Any[];
/** [list, habit, deals a pairing] */
const corps: [Any, string, number][] = [
  ...[...au, std('std-ca-phe-trung')].map((d): [Any, string, number] => [d, 'park', per]),
  ...['std-reapality', 'std-i-ship-it-undefeated', 'std-efficiency-ob'].map((d): [Any, string, number] => [std(d), 'park', few]),
  ...['std-flower-in-a-hurricane', 'std-no-docs-allowed'].map((d): [Any, string, number] => [std(d), 'feed', per]),
];
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner') as Any[];
const HELD = new Set(['std-khusyum', 'std-up-in-arms', 'std-goodstuff-muslihat', 'std-blue-tsunami']);
if ([...HELD].some(id => !runners.some(r => r.id === id))) throw new Error('held-back list missing');

const PHAT = '35051', DJUP = '33102', CHAR = '34107', FUJII = '34040', AZEF = '33058', ORB = '30068';
const own = (s: GameState, c: CardInstance) => (c.cardCode === FUJII || c.cardCode === AZEF ? 2 : c.cardCode === ORB && s.runner.tags > 0 ? 4 : 0);
const remotes = (s: GameState) => Object.values(s.corp.servers).filter(v => v.isRemote);
const roots = (s: GameState) => remotes(s).flatMap(v => v.root);
const pts = (c: CardInstance) => cardDef(c).agenda_points ?? 0;
const hit = (s: GameState, c: CardInstance) => own(s, c) + roots(s).filter(x => x.cardCode === PHAT && x.isRezzed).reduce((a, x) => a + 1 + Math.min(2, (x as Any).tokens?.power ?? 0), 0) + (remotes(s).find(v => v.root.includes(c))?.root.some(x => x.cardCode === DJUP && x.isRezzed) ? 1 : 0);
const idle = (s: GameState) => { const L = getLegalActions(s, 'corp') as Any[]; return (s.corp.hq.length < 4 ? L.find(x => x.type === 'DRAW_CARD') : undefined) ?? L.find(x => x.type === 'GAIN_CREDIT') ?? L.find(x => x.type === 'START_TURN') ?? L.find(x => x.type === 'END_TURN') ?? L.find(x => x.type === 'PASS'); };
const main = (s: GameState, side: 'corp' | 'runner') => s.activePlayer === side && s[side].clicks > 0 && !s.activeRun && !s.pendingPrompts.length;
const rng = (seed: number) => { let x = seed >>> 0; return (k: number) => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return Math.floor((x / 2 ** 32) * k); }; };
const shuffled = (from: GameState, seed: number): GameState => { const s = structuredClone(from), r = rng(seed); for (const z of [s.corp.rd, s.runner.stack]) for (let i = z.length - 1; i > 0; i--) { const j = r(i + 1); [z[i], z[j]] = [z[j], z[i]]; } return s; };
const flat = (s: GameState) => (/flatline/i.test(s.winReason ?? '') ? 1 : 0);

function agents(ca: string, ra: string, count: Any) {
  const corp: Any = createBase('corp', 'normal'), runner: Any = (ra === 'new' ? createAgent : createBase)('runner', 'normal');
  const pick = corp.chooseAction.bind(corp);
  const since = new Map<string, number>();
  if (ca === 'park') corp.chooseAction = (s: GameState): GameAction => {
    const a = pick(s) as Any;
    if (a.type !== 'SCORE_AGENDA') return a;
    const c = roots(s).find(x => x.instanceId === a.cardInstanceId);
    if (!c || !own(s, c) || hit(s, c) > s.runner.grip.length || s.corp.score + pts(c) >= 7) return a;
    if (!since.has(c.instanceId)) { since.set(c.instanceId, s.turnNumber); count.parked++; }
    if (s.turnNumber - since.get(c.instanceId)! >= 4) return a;
    count.waits++; return idle(s) ?? a;
  };
  if (ca === 'feed') corp.chooseAction = (s: GameState): GameAction => {
    const a = pick(s) as Any;
    if (a.type === 'REZ_CARD' && roots(s).some(c => c.instanceId === a.cardInstanceId && c.cardCode === CHAR && (c.advancementCounters ?? 0) < 3) && !s.pendingPrompts.length) { const L = getLegalActions(s, 'corp') as Any[]; return L.find(x => x.type === 'PASS') ?? L.find(x => x.type === 'START_TURN') ?? L.find(x => x.type === 'GAIN_CREDIT') ?? L.find(x => x.type === 'END_TURN') ?? a; }
    if (!main(s, 'corp') || a.type === 'SCORE_AGENDA' || a.type === 'PLAY_OPERATION_OR_EVENT') return a;
    const L = getLegalActions(s, 'corp') as Any[];
    const out = roots(s).find(c => c.cardCode === CHAR && !c.isRezzed);
    if (out && (out.advancementCounters ?? 0) < 3) { const adv = L.find(x => x.type === 'ADVANCE_CARD' && x.cardInstanceId === out.instanceId); if (adv) { count.fed++; return adv; } }
    const held = s.corp.hq.find(c => c.cardCode === CHAR);
    if (!out && held) {
      const o = L.filter(x => x.type === 'INSTALL_CARD' && x.cardInstanceId === held.instanceId);
      const to = o.find(x => remotes(s).some(v => v.id === x.targetServerId && v.ice.length && !v.root.length)) ?? o.find(x => x.asNewRemote);
      if (to) { count.parked++; return to; }
    }
    return a;
  };
  return { corp, runner };
}
const setup = (state: GameState) => ({ ...state, stops: { corp: 'ai', runner: 'ai' } }) as never;

function fork(from: GameState, first: GameAction, seed: number): Any {
  const { corp, runner } = agents('plain', 'new', {});
  const s0 = shuffled(from, seed), t = s0.turnNumber, was = s0.runner.score;
  const g = new GameRunner(setup(executeAction(s0, first)), { corp, runner });
  let steps = 0, stole = 0, grip = -1;
  while (!g.state.winner && steps++ < 20000) { const b = g.state; if (!g.step()) break; if (b.turnNumber === t && b.activePlayer === 'runner') { stole = Math.max(stole, g.state.runner.score - was); if (g.state.activePlayer !== 'runner' && grip < 0) grip = g.state.runner.grip.length; } }
  return [g.state.winner === 'runner' ? 1 : 0, flat(g.state), stole, grip];
}

function play(seed: number, corpDeck: Any, runnerDeck: Any, ca: string, ra: string) {
  const t0 = performance.now(), count = { parked: 0, waits: 0, fed: 0 }, held = HELD.has(runnerDeck.id);
  const { corp, runner } = agents(ca, ra, count);
  const shadow = ca === 'plain' && ra === 'base';
  const g = new GameRunner(setup(createInitialGameState(deckGameSetup(seed, corpDeck, runnerDeck))), { corp, runner });
  let steps = 0, runs = 0, draws = 0, credits = 0, forks = 0; const moved: Record<string, number> = {}; const boards: [GameState, GameAction, GameAction][] = [];
  const kind = (a: Any) => (a.type === 'INITIATE_RUN' ? 'run' : a.type === 'DRAW_CARD' ? 'draw' : a.type === 'GAIN_CREDIT' ? 'credit' : 'other');
  while (!g.state.winner && steps++ < 20000) {
    const b = g.state;
    const mine = main(b, 'runner') ? ((shadow ? createAgent('runner', 'normal').chooseAction(structuredClone(b)) : undefined) as Any) : undefined;
    if (!g.step()) break;
    const last = g.last as Any;
    if (main(b, 'runner') && last?.player === 'runner') {
      if (last.type === 'INITIATE_RUN') runs++; if (last.type === 'DRAW_CARD') draws++; if (last.type === 'GAIN_CREDIT') credits++;
      if (mine && JSON.stringify(mine) !== JSON.stringify(last)) {
        // The base Runner asked fresh too, so that a plan it was following isn't read as a moved pick
        if (JSON.stringify(createBase('runner', 'normal').chooseAction(structuredClone(b))) !== JSON.stringify(last)) continue;
        const k = `${kind(last)}>${kind(mine)}`; moved[k] = (moved[k] ?? 0) + 1;
        if ((arg('any', '') || kind(last) === 'run') && kind(mine) !== 'run' && forks < 2) { forks++; boards.push([b, last, mine]); }
      }
    }
  }
  const s = g.state, who = held ? { held: true } : { corp: corpDeck.id, runner: runnerDeck.id };
  console.log(JSON.stringify({ seed, arm: `${ca}:${ra}`, habit: undefined, win: s.winner === 'runner' ? 1 : 0, dead: flat(s), rp: s.runner.score, cp: s.corp.score, len: s.turnNumber, runs, draws, credits, ...count, moved: shadow ? moved : undefined, ...who, sec: Math.round((performance.now() - t0) / 1000) }));
  boards.forEach(([b, r, d], i) => {
    const run: Any[] = [], wait: Any[] = [];
    for (let k = 0; k < DEALS; k++) { run.push(fork(b, r, seed + k * 131)); wait.push(fork(b, d, seed + k * 131)); }
    console.log(JSON.stringify({ fork: i, seed, turn: b.turnNumber, clicks: b.runner.clicks, grip: b.runner.grip.length, server: held ? undefined : (r as Any).targetServerId, to: kind(d), act: held ? undefined : (d as Any).type, run, wait, ...who }));
  });
}
const jobs: [number, Any, Any, string][] = [];
corps.forEach(([c, habit, k], i) => runners.forEach((r, j) => { for (let q = 0; q < k; q++) jobs.push([seeds + i * 10000 + q * 100 + j, c, r, habit]); }));
const all = jobs.slice(0, n).flatMap(d => [['plain', 'base'], ['plain', 'new'], [d[3], 'base'], [d[3], 'new']].map(a => [d, a] as const));
if (arg('count', '')) console.log(jobs.length, all.length);
else for (const [[seed, c, r], [ca, ra]] of all.filter((_, i) => (i * 7) % shards === shard)) play(seed, c, r, ca, ra);
