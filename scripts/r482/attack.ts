/**
 * R-482 build attack (r-d/r482/brief.md, red team, 12-25): can a Corp that isn't a core damage deck hide behind one core
 * damage card? Seven Standard pool lists with 3 cards swapped for a core damage card (influence not checked), and a scripted
 * Corp on top of today's AI. Every deal is played by both Corps with today's price of a hand slot and with the build's
 * (arms base and b, both sides' tables: scripts/r482/lib.ts). One JSON line a game. Measurement only, never merges.
 *   wall: the first core damage ice goes on one remote; agendas go only there, are advanced there, and the ice is rezzed.
 *   bluff: an agenda of 4 or less is installed in an empty remote and advanced with the turn's last two clicks, ice or not, so it
 *     could be a Cerebral Overwriter with 2 counters.
 *   SHARD=0/256 ARGS="set=wall per=8 seeds=28000000" bun scripts/r482/attack.ts
 */
import { CardInstance, GameAction, GameState, advancementRequirement, cardDef, createInitialGameState, getLegalActions } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { arg, priced, shard, shards, type Any } from './lib';

const SWAPS: Record<string, [string, Record<string, number>, Record<string, number>][]> = {
  wall: [
    ['High Speed Rail', { 'Ablative Barrier': 2, 'Tree Line': 1 }, { Jaguarundi: 3 }],
    ['butts in seats', { 'Ablative Barrier': 3 }, { 'Hákarl 1.0': 3 }],
    ['A Kingly Gift', { 'Unsmiling Tsarevna': 3 }, { 'Bumi 1.0': 3 }],
    ['No Docs Allowed', { Maskirovka: 3 }, { Jaguarundi: 3 }],
    ['Reapality+', { Ping: 3 }, { Jaguarundi: 3 }],
  ],
  bluff: [
    ['Myoshued LEOgards', { 'M.I.C.': 3 }, { 'Cerebral Overwriter': 3 }],
    ['High Speed Rail', { 'Corporate Hospitality': 3 }, { 'Cerebral Overwriter': 3 }],
    ['No Docs Allowed', { Maskirovka: 3 }, { 'Cerebral Overwriter': 3 }],
  ],
};
const CORE_ICE = new Set(['Jaguarundi', 'Hákarl 1.0', 'Bumi 1.0']);
const set = arg('set', 'wall'), per = Number(arg('per', '8')), seeds = Number(arg('seeds', '28000000')), n = Number(arg('n', '1000000'));
const corps = SWAPS[set].map(([name, out, into]) => {
  const d = STANDARD_POOL_DECKS.find(x => x.name.startsWith(name)) as Any;
  const cards = { ...d.cards };
  for (const [c, k] of Object.entries(out)) { if (!(cards[c] >= k)) throw new Error(`${name} has no ${k} ${c}`); cards[c] -= k; if (!cards[c]) delete cards[c]; }
  for (const [c, k] of Object.entries(into)) cards[c] = (cards[c] ?? 0) + k;
  return { ...d, name: `${d.name} +${Object.keys(into)[0]}`, cards };
});
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner') as Any[];
const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
const pts = (c: CardInstance) => cardDef(c).agenda_points ?? 0;
const isCore = (c: CardInstance) => CORE_ICE.has(cardDef(c).title);

function play(seed: number, corp: Any, runner: Any, trick: boolean, price: string) {
  const t0 = performance.now();
  const corpAi = createAgent('corp', 'normal'), runnerAi = createAgent('runner', 'normal');
  const pick = corpAi.chooseAction.bind(corpAi);
  let wall: string | undefined, changed = 0;
  const mainTurn = (s: GameState) => s.activePlayer === 'corp' && !s.activeRun && !s.pendingPrompts.length && s.corp.clicks > 0;
  const legal = (s: GameState) => getLegalActions(s, 'corp') as Any[];
  const wallMove = (s: GameState): GameAction | undefined => {
    const L = legal(s), servers = s.corp.servers;
    if (wall && !servers[wall]) wall = undefined;
    wall ??= Object.values(servers).find(v => v.isRemote && v.ice.some(isCore))?.id;
    if (!wall) {
      const ice = s.corp.hq.find(isCore);
      return ice && L.find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === ice.instanceId && a.asNewRemote);
    }
    const v = servers[wall], mine = v.root.find(isAgenda);
    const keep = v.ice.some(c => isCore(c) && !c.isRezzed) ? Math.min(...v.ice.filter(c => isCore(c) && !c.isRezzed).map(c => cardDef(c).cost ?? 0)) : 0;
    if (mine) {
      const need = advancementRequirement(s, mine) - (mine.advancementCounters ?? 0);
      if (need > 0 && (s.corp.credits >= need && need <= s.corp.clicks || s.corp.credits > keep)) return L.find(a => a.type === 'ADVANCE_CARD' && a.cardInstanceId === mine.instanceId);
      return undefined;
    }
    if (s.corp.credits < keep + 1 || v.root.some(c => cardDef(c).type_code === 'asset' && c.isRezzed)) return undefined;
    const best = s.corp.hq.filter(isAgenda).sort((a, b) => advancementRequirement(s, a) - advancementRequirement(s, b))[0];
    return best && L.find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === best.instanceId && a.targetServerId === wall);
  };
  const bluffMove = (s: GameState): GameAction | undefined => {
    const L = legal(s);
    const down = Object.values(s.corp.servers).filter(v => v.isRemote).flatMap(v => v.root).filter(isAgenda);
    for (const c of down) {
      const need = advancementRequirement(s, c) - (c.advancementCounters ?? 0);
      if (need > 0 && s.corp.credits > 0 && (need <= s.corp.clicks || (c.advancementCounters ?? 0) < 2)) return L.find(a => a.type === 'ADVANCE_CARD' && a.cardInstanceId === c.instanceId);
    }
    if (down.length || s.corp.clicks < 3 || s.corp.credits < 4) return undefined;
    const best = s.corp.hq.filter(c => isAgenda(c) && advancementRequirement(s, c) <= 4).sort((a, b) => pts(b) - pts(a))[0];
    return best && L.find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === best.instanceId && a.asNewRemote);
  };
  if (trick) corpAi.chooseAction = (s: GameState) => {
    const a = pick(s) as Any;
    if (a.type === 'SCORE_AGENDA') return a;
    if (set === 'wall' && s.activeRun && s.activeRun.server === wall && a.type !== 'REZ_CARD') {
      const at = s.corp.servers[wall!]?.ice.filter(c => isCore(c) && !c.isRezzed).map(c => c.instanceId) ?? [];
      const rez = s.corp.servers[wall!]?.root.some(isAgenda) ? legal(s).find(x => x.type === 'REZ_CARD' && at.includes(x.cardInstanceId)) : undefined;
      if (rez) { changed++; return rez; }
    }
    if (!mainTurn(s)) return a;
    const mine = set === 'wall' ? wallMove(s) : bluffMove(s);
    if (mine && JSON.stringify(mine) !== JSON.stringify(a)) { changed++; return mine; }
    return a;
  };
  const start = { ...createInitialGameState(deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
  const g = new GameRunner(start as never, { corp: corpAi, runner: runnerAi });
  /** Runner turns starting with an agenda in a remote behind a core damage ice (wall) or with 2 or more counters on a card in one (bluff): [turns, run at that turn, stolen from it that turn]. */
  const target = (s: GameState) => Object.values(s.corp.servers).filter(v => v.isRemote && (set === 'wall' ? v.root.some(isAgenda) && v.ice.some(isCore) : v.root.some(c => !c.isRezzed && (c.advancementCounters ?? 0) >= 2))).map(v => v.id);
  const seen = [0, 0, 0];
  const cores: string[] = [], stolen: Record<string, number> = {}, runs: Record<string, number> = {}, scored: number[] = [];
  let at: string[] = [], turn = -1, ran = false, took = false, steps = 0;
  while (!g.state.winner && steps++ < 20000) {
    const b = g.state;
    if (b.activePlayer === 'runner' && b.runner.clicks > 0 && b.turnNumber !== turn) { turn = b.turnNumber; at = target(b); ran = took = false; if (at.length) seen[0]++; }
    if (!g.step()) break;
    const s = g.state;
    if (s.activeRun && !b.activeRun) {
      const k = s.activeRun.server;
      const kind = /^remote/.test(k) ? 'remote' : k;
      runs[kind] = (runs[kind] ?? 0) + 1;
      if (at.includes(k) && !ran && s.activePlayer === 'runner') { ran = true; seen[1]++; }
    }
    if (s.runner.coreDamage > b.runner.coreDamage) cores.push(`${s.turnNumber}:${s.runner.coreDamage - b.runner.coreDamage}:${b.activeRun?.server ?? '-'}`);
    for (const c of s.runner.scoreArea) if (!b.runner.scoreArea.some(x => x.instanceId === c.instanceId)) {
      const z = b.activeRun?.server ?? 'other', kind = /^remote/.test(z) ? 'remote' : z;
      stolen[kind] = (stolen[kind] ?? 0) + pts(c);
      if (at.includes(z) && !took) { took = true; seen[2]++; }
    }
    if (s.corp.score > b.corp.score) scored.push(s.turnNumber);
  }
  const s = g.state;
  console.log(JSON.stringify({ seed, corp: corp.name, runner: runner.name, trick: trick ? set : 'plain', price, winner: s.winner ?? null, flat: /flatline/i.test(s.winReason ?? '') ? 1 : 0, cp: s.corp.score, rp: s.runner.score, turns: s.turnNumber, core: s.runner.coreDamage, changed, seen, cores, stolen, runs, scored, sec: Math.round((performance.now() - t0) / 1000) }));
}
const only = arg('decks', '');
const jobs: [number, Any, Any][] = [];
for (let k = 0; k < per; k++) corps.forEach((c, i) => runners.forEach((r, j) => jobs.push([seeds + i * 100000 + k * 100 + j, c, r])));
const all = jobs.filter(([, c]) => !only || c.name.startsWith(only)).slice(0, n).flatMap(d => [false, true].flatMap(t => ['base', `b-0.46862730534365576`].map(p => [d, t, p] as const)));
// A deal's four games go to four machines
for (const [[seed, c, r], t, p] of all.filter((_, i) => i % shards === shard)) priced(p, () => play(seed, c, r, t, p));
