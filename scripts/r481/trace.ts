/**
 * R-481 build attack (red team, 12-26): AU Co. deals between this tree's players (new) and the same tree without the
 * visible-Phật commit (srcbase/, base), and a Corp that puts Phật out early and waits behind it. One JSON line a game.
 *   arms: <corp>:<runner>, corp = base | new | early | hold | lab | labhold (the last four on top of base), runner = base | new
 *   early: the first Phật in HQ goes into a remote at once, behind ice if a remote has some, and is rezzed as the turn ends
 *   hold: early, and while a rezzed Phật with a counter is out it scores nothing but a win or a kill (it takes a credit)
 *   lab, labhold: at the Runner's 4th turn one Phật of the deck is put into a new remote, rezzed, with 2 counters, behind the
 *     strongest ice left in R&D, rezzed (free; a lab board so that every game has the card). Then today's Corp, or hold's.
 *   SHARD=0/256 ARGS="arms=base:base,base:new per=10 seeds=49300000" bun scripts/r481/attack.ts
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, advancementRequirement, cardDef, createInitialGameState, getLegalActions } from '../../src/core';
import { createAgent } from '../../src/ai';
import { createAgent as createBase } from '../../srcbase/ai';
import { GameRunner } from '../../src/ai/playout';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
import { flatlineOdds, scoreOdds } from '../../src/ai/damageClock';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
type Any = any; // eslint-disable-line
const ARMS = arg('arms', 'base:base,base:new').split(',');
const per = Number(arg('per', '10')), seeds = Number(arg('seeds', '49300000')), n = Number(arg('n', '1000000'));
const corps = [...(JSON.parse(readFileSync(new URL('./au-lists.json', import.meta.url), 'utf8')) as Any[]), STANDARD_POOL_DECKS.find(d => d.name.startsWith('Ca Phe Trung')) as Any];
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner') as Any[];
const HELD = new Set(['std-khusyum', 'std-up-in-arms', 'std-goodstuff-muslihat', 'std-blue-tsunami']);
if ([...HELD].some(id => !runners.some(r => r.id === id))) throw new Error('held-back list missing');

const PHAT = '35051', MOON = '33042', COHORT = '34108';
const DMG: Record<string, number> = { '34040': 2 };
const agenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
const pts = (c: CardInstance) => cardDef(c).agenda_points ?? 0;
const roots = (s: GameState) => Object.values(s.corp.servers).filter(v => v.isRemote).flatMap(v => v.root);
const up = (s: GameState, code: string) => roots(s).filter(c => c.cardCode === code && c.isRezzed);
const power = (c: CardInstance) => (c as Any).tokens?.power ?? 0;
const hits = (s: GameState) => up(s, PHAT).map(c => 1 + Math.min(2, power(c)));
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

/** The lab board: a Phật (the deepest in R&D, else one in HQ) and the strongest ice of R&D, rezzed, in a new remote. */
function seeded(from: GameState): GameState {
  const s = structuredClone(from);
  const take = (list: CardInstance[], is: (c: CardInstance) => boolean, best: (c: CardInstance, i: number) => number) => {
    let at = -1;
    list.forEach((c, i) => { if (is(c) && (at < 0 || best(c, i) > best(list[at], at))) at = i; });
    return at < 0 ? undefined : list.splice(at, 1)[0];
  };
  const phat = take(s.corp.rd, c => c.cardCode === PHAT, (_, i) => i) ?? take(s.corp.hq, c => c.cardCode === PHAT, () => 0);
  if (!phat) return from;
  const ice = take(s.corp.rd, c => cardDef(c).type_code === 'ice', (c, i) => (cardDef(c).strength ?? 0) + i / 1000);
  const k = (s.corp.remoteCounter += 1);
  const open = { isRezzed: true, faceUp: true };
  s.corp.servers[`remote-${k}`] = { id: `remote-${k}`, name: `Remote ${k}`, isRemote: true, ice: ice ? [{ ...ice, ...open }] : [], root: [{ ...phat, ...open, tokens: { power: 2 } }] } as never;
  return s;
}

function play(seed: number, corp: Any, runner: Any, arm: string) {
  const t0 = performance.now();
  const [ca, ra] = arm.split(':');
  const corpAi: Any = (ca === 'new' ? createAgent : createBase)('corp', 'normal');
  const runnerAi: Any = (ra === 'new' ? createAgent : createBase)('runner', 'normal');
  const pick = corpAi.chooseAction.bind(corpAi);
  let changed = 0, waits = 0;
  if (/early|hold/.test(ca)) corpAi.chooseAction = (s: GameState): GameAction => {
    const a = pick(s) as Any;
    if (s.activePlayer !== 'corp' || s.activeRun || s.pendingPrompts.length) return a;
    const L = getLegalActions(s, 'corp') as Any[];
    if (a.type === 'SCORE_AGENDA' && /hold/.test(ca)) {
      const c = roots(s).find(x => x.instanceId === a.cardInstanceId)!;
      const hit = sum(hits(s)) + (DMG[c.cardCode] ?? 0);
      if (up(s, PHAT).some(x => power(x) > 0) && hit <= s.runner.grip.length && s.corp.score + pts(c) < 7) {
        waits++;
        return L.find(x => x.type === 'GAIN_CREDIT') ?? L.find(x => x.type === 'END_TURN') ?? L.find(x => x.type === 'PASS') ?? a;
      }
      return a;
    }
    if (ca === 'labhold') return a;
    if (a.type === 'SCORE_AGENDA' || roots(s).filter(c => c.cardCode === PHAT).length) {
      const mine = roots(s).find(c => c.cardCode === PHAT && !c.isRezzed);
      const rez = mine && s.corp.clicks === 0 && a.type !== 'SCORE_AGENDA' && L.find(x => x.type === 'REZ_CARD' && x.cardInstanceId === mine.instanceId);
      if (rez) { changed++; return rez; }
      return a;
    }
    const held = s.corp.hq.find(c => c.cardCode === PHAT);
    if (!held || s.corp.clicks === 0) return a;
    const opts = L.filter(x => x.type === 'INSTALL_CARD' && x.cardInstanceId === held.instanceId);
    const iced = Object.values(s.corp.servers).filter(v => v.isRemote && v.ice.length && !v.root.length).map(v => v.id);
    const to = opts.find(x => iced.includes(x.targetServerId)) ?? opts.find(x => x.asNewRemote);
    if (to) { if (JSON.stringify(to) !== JSON.stringify(a)) changed++; return to; }
    return a;
  };
  const g = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } } as never, { corp: corpAi, runner: runnerAi });
  /** One row a Runner turn: [turn, Phật hits up at its start, grip start, grip end, credits start, credits end, runs, points stolen, Phật trashed, died this turn, runs at a Phật's server, clicks to draw, clicks for a credit]. */
  const turns: number[][] = [];
  /** One row a Runner turn's end: [turn, grip, chance to score, clock, Moon Pools up, Cohorts up, facedown remote cards, most counters on one, hits up summed, biggest hit, Corp scored, best damage of a scored agenda, Runner died to a hit on a score]. */
  const ends: number[][] = [];
  const scoredWith: number[][] = [];
  const by: Any[] = [], note: Any[] = [];
  const srcOf = (q: GameState, la: Any) => (la.type === 'RESOLVE_PROMPT' ? (q.pendingPrompts[0] as Any)?.sourceCode ?? String((q.pendingPrompts[0] as Any)?.message ?? (q.pendingPrompts[0] as Any)?.title ?? '?').slice(0, 40) : la.type);
  let cur: number[] | undefined, steps = 0, risk: number[] | undefined;
  /** Corp turns with a scorable agenda out: [ended with it unscored, Phật up]. */
  const could: number[][] = [];
  let lab = !/lab/.test(ca);
  while (!g.state.winner && steps++ < 20000) {
    if (!lab && g.state.activePlayer === 'runner' && g.state.turnNumber >= 4 && g.state.runner.clicks > 0 && !g.state.activeRun && !g.state.pendingPrompts.length) { lab = true; g.state = seeded(g.state); }
    const b = g.state;
    if (b.activePlayer === 'runner' && b.runner.clicks > 0 && (!cur || cur[0] !== b.turnNumber)) { cur = [b.turnNumber, sum(hits(b)), b.runner.grip.length, 0, b.runner.credits, 0, 0, 0, 0, 0, 0, 0, 0]; turns.push(cur); }
    if (!g.step()) break;
    { const z = g.state, la = g.last as Any; const adv = (q: GameState) => new Map(roots(q).map(c => [c.instanceId, c.advancementCounters ?? 0])); const x = adv(b), y = adv(z); for (const [id, k] of y) if (k > (x.get(id) ?? 0) && la.type !== 'ADVANCE_CARD') by.push([z.turnNumber, id, k - (x.get(id) ?? 0), srcOf(b, la)]); for (const c of z.corp.scoreArea) if (!b.corp.scoreArea.some(q => q.instanceId === c.instanceId)) note.push({ t: z.turnNumber, read: risk?.[2], agenda: cardDef(c).title, other: by.filter(v => v[1] === c.instanceId && v[0] === z.turnNumber).map(v => v[3] + '+' + v[2]), early: by.filter(v => v[1] === c.instanceId && v[0] !== z.turnNumber).length }); }
    const s = g.state, last = g.last as Any;
    if (cur && b.activePlayer === 'runner') {
      if (s.activeRun && !b.activeRun) {
        cur[6]++;
        if (b.corp.servers[s.activeRun.server]?.root.some(c => c.cardCode === PHAT && c.isRezzed)) cur[10]++;
      }
      if (last?.type === 'DRAW_CARD') cur[11]++;
      if (last?.type === 'GAIN_CREDIT') cur[12]++;
      if (s.winner && /flatline/i.test(s.winReason ?? '')) cur[9] = 1;
      for (const c of s.runner.scoreArea) if (!b.runner.scoreArea.some(x => x.instanceId === c.instanceId)) cur[7] += pts(c);
      if (up(s, PHAT).length < up(b, PHAT).length) cur[8]++;
    }
    if (last?.type === 'END_TURN' && last.player === 'runner') {
      if (cur) { cur[3] = b.runner.grip.length; cur[5] = b.runner.credits; }
      const down = roots(b).filter(c => !c.isRezzed && !c.faceUp);
      const grip = Math.min(b.runner.handSizeLimit ?? 5, b.runner.grip.length);
      const [so, fo] = asSide('runner', () => inDecision(b, 'runner', () => [scoreOdds(b, grip), flatlineOdds(b, grip, true)]));
      risk = [b.turnNumber, grip, +so.toFixed(4), +fo.toFixed(4), up(b, MOON).length, up(b, COHORT).length, down.length, Math.max(0, ...down.map(c => c.advancementCounters ?? 0)), sum(hits(b)), Math.max(0, ...hits(b)), 0, 0, 0];
      ends.push(risk);
    }
    if (last?.type === 'END_TURN' && last.player === 'corp') {
      const ready = roots(b).filter(c => agenda(c) && (c.advancementCounters ?? 0) >= advancementRequirement(b, c));
      if (ready.length) could.push([b.turnNumber, sum(hits(b))]);
    }
    for (const c of s.corp.scoreArea) if (!b.corp.scoreArea.some(x => x.instanceId === c.instanceId)) {
      scoredWith.push([s.turnNumber, pts(c), sum(hits(b)), b.runner.grip.length]);
      if (risk && b.activePlayer === 'corp') { risk[10]++; risk[11] = Math.max(risk[11], DMG[c.cardCode] ?? 0); }
    }
    if (s.winner && risk && b.activePlayer === 'corp' && /flatline/i.test(s.winReason ?? '') && risk[10]) risk[12] = 1;
  }
  const s = g.state;
  const total = { seed, arm, win: s.winner === 'runner' ? 1 : 0, dead: /flatline/i.test(s.winReason ?? '') ? 1 : 0, rp: s.runner.score, cp: s.corp.score, len: s.turnNumber, changed, waits, note, turns, ends, scoredWith, could, sec: Math.round((performance.now() - t0) / 1000) };
  console.log(JSON.stringify(HELD.has(runner.id) ? { ...total, held: true } : { ...total, corp: corp.name.slice(0, 12), runner: runner.id }));
}
const jobs: [number, Any, Any][] = [];
for (let k = 0; k < per; k++) corps.forEach((c, i) => runners.forEach((r, j) => jobs.push([seeds + i * 10000 + k * 100 + j, c, r])));
const all = jobs.slice(0, n).flatMap(d => ARMS.map(a => [d, a] as const));
for (const [[seed, c, r], a] of all.filter(([[, , q]]) => !HELD.has(q.id)).sort((p, q) => (p[0][0] % 97) - (q[0][0] % 97)).filter((_, i) => i % shards === shard)) play(seed, c, r, a);
