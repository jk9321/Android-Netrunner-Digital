/**
 * Arruaceiras Crew pair (count-only, never merges): the Standard-pool pair script on 1,350 fresh deals of the two Runner
 * decks that play Crew, Bling Seb and girl wants her third (seeds 442000 to 443349, 45 a pairing). One JSON line a game:
 * winner and how, scores, turns, per-side agent ms and the behaviour lines, with Crew's: ice trashed with it (iceTrashes),
 * Devil Charms removed (charms), and `crewMissed`, the Runner turns that end with no run on a remote with an unknown or
 * agenda root behind rezzed ice of strength 2 or less that the rig can't pass, after Crew trashed ice and with none left.
 *   ai-script script=r418/crew-pair split=256 (SHARD k/n, OUT_DIR)
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cardDef, createInitialGameState, findCardAnywhere, iceStrength, type GameAction, type GameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { icePrice } from '../../src/ai/iceCosts';
import { agentDecision } from '../../src/ai/pricing';
import { BLOCK, total } from '../../src/ai/subroutineCosts';
import { valueLoops } from '../../src/ai/valueModel';
import { TurnFlag, turnFlag } from '../../src/core/engine/cardEffects';
import { activePrompt } from '../../src/core';
import { aiCacheClears } from '../cache-clears';

const deckNamed = (name: string) => {
  const d = STANDARD_POOL_DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const deals = JSON.parse(readFileSync(new URL('./crew-deals.json', import.meta.url), 'utf8')) as [number, string, string][];
type Agent = ReturnType<typeof createAgent>;
type Tally = Record<string, number>;
const bump = (t: Tally, k: string, by = 1) => { t[k] = (t[k] ?? 0) + by; };
/** Every choose* call of `agent` timed (outermost only); chooseAction's picks tallied by type. */
let lastSide: 'corp' | 'runner' | null = null;
/** The AI's caches emptied when the other side decides: an arm that prices a board by whose decision it is must not share them (every arm does it). */
function enter(side: 'corp' | 'runner'): void {
  if (lastSide !== side) for (const clear of Object.values(aiCacheClears)) clear();
  lastSide = side;
}
function timed(side: 'corp' | 'runner', agent: Agent, picks: Tally): { agent: Agent; clock: { ms: number } } {
  const clock = { ms: 0, depth: 0 };
  for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(agent))) {
    const f = (agent as unknown as Record<string, unknown>)[key];
    if (key === 'constructor' || typeof f !== 'function' || !/^choose/.test(key)) continue;
    (agent as unknown as Record<string, unknown>)[key] = (...a: unknown[]) => {
      if (clock.depth > 0) return (f as (...x: unknown[]) => unknown).apply(agent, a);
      enter(side);
      const t = performance.now();
      clock.depth++;
      try {
        const out = (f as (...x: unknown[]) => unknown).apply(agent, a);
        const type = (out as { type?: string } | null)?.type;
        if (key === 'chooseAction' && type) bump(picks, type);
        return out;
      } finally {
        clock.depth--;
        clock.ms += performance.now() - t;
      }
    };
  }
  return { agent, clock };
}
/** The run's target as the Runner sees it before the run starts. */
function target(s: GameState, server: string): string {
  if (server === 'hq' || server === 'rd' || server === 'archives') return server;
  const sv = s.corp.servers[server];
  if (!sv) return 'remote:gone';
  if (sv.ice.length) return 'remote:iced';
  if (!sv.root.length) return 'remote:empty';
  const known = sv.root.every(c => c.isRezzed || c.faceUp || (c as { runnerKnows?: boolean }).runnerKnows);
  return known ? 'remote:known-bare' : 'remote:unknown-bare';
}
const rezzed = (s: GameState) => Object.values(s.corp.servers).reduce((n, sv) => n + sv.ice.filter(c => c.isRezzed).length + sv.root.filter(c => c.isRezzed).length, 0);
/** A remote with a root card that may be an agenda, behind rezzed ice Crew could trash (strength 2 or less, its lowering's reach) and the rig can't pass. */
const shutByCrewIce = (s: GameState, ran: Set<string>): boolean => agentDecision('runner', () => Object.values(s.corp.servers).some(sv =>
  sv.id !== 'hq' && sv.id !== 'rd' && sv.id !== 'archives' && !ran.has(sv.id)
  && sv.root.some(c => !c.isRezzed && (!(c.faceUp || (c as { runnerKnows?: boolean }).runnerKnows) || cardDef(c).type_code === 'agenda'))
  && sv.ice.some(c => c.isRezzed && iceStrength(s, c) <= 2 && total(icePrice(s, c)) >= BLOCK)));
const inRig = (s: GameState, title: string) => Object.values(s.runner.rig).some(row => (row as Parameters<typeof cardDef>[0][]).some(c => cardDef(c).title === title));
function game(seed: number, corpName: string, runnerName: string, out: string) {
  const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
  const corpPicks: Tally = {};
  const runnerPicks: Tally = {};
  const corp = timed('corp', createAgent('corp', 'normal'), corpPicks);
  const runner = timed('runner', createAgent('runner', 'normal'), runnerPicks);
  let act: GameAction | undefined;
  const own = runner.agent.chooseAction.bind(runner.agent);
  runner.agent.chooseAction = ((...a: Parameters<typeof own>) => (act = own(...a))) as typeof own;
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: corp.agent, runner: runner.agent });
  const loops0 = [...valueLoops.values()].reduce((n, v) => n + v, 0);
  const t0 = Date.now();
  const runs: Tally = {};
  const trashRuns: Tally = {};
  let open: { cls: string; turn: number; flag: number } | undefined;
  let trashes = 0, disc = 0, rezzes = 0, rezSpend = 0, corpTurns = 0, heldAgendas = 0, lastCorpTurn = -1;
  let runnerTurns = 0, tagsAtEnd = 0, tagsLost = 0, hqStolen = 0, remoteStolen = 0, stolen = 0, audreyTurn: number | null = null;
  let iceTrashes = 0, charms = 0, crewMissed = 0;
  const ranOn = new Set<string>();
  let n = 0;
  while (n++ < 20000 && !gr.state.winner && Date.now() - t0 < 40 * 60 * 1000) {
    const s = gr.state;
    if (s.activePlayer === 'corp' && s.turnNumber !== lastCorpTurn) {
      lastCorpTurn = s.turnNumber;
      corpTurns++;
      heldAgendas += s.corp.hq.filter(c => cardDef(c).type_code === 'agenda').length;
    }
    const p = activePrompt(s) as { kind?: string; side?: string; count?: number } | undefined;
    if (p?.kind === 'discard' && p.side === 'runner') disc += p.count ?? 0;
    const credits = s.corp.credits;
    const rz = rezzed(s);
    const tf = turnFlag(s, TurnFlag.accessTrashes);
    act = undefined;
    if (!gr.step()) break;
    const t = gr.state;
    const user = act as { type: string; cardInstanceId?: string } | undefined;
    const card = user?.type === 'USE_ABILITY' && user.cardInstanceId ? findCardAnywhere(s, user.cardInstanceId) : undefined;
    if (card && cardDef(card).title === 'Arruaceiras Crew' && !t.runner.rig.resources.some(c => c.instanceId === card.instanceId)) iceTrashes++;
    if (s.runner.rig.hardware.filter(c => cardDef(c).title === 'Devil Charm').length > t.runner.rig.hardware.filter(c => cardDef(c).title === 'Devil Charm').length) charms++;
    if (t.activeRun) ranOn.add(t.activeRun.server);
    if (s.activePlayer === 'runner' && t.activePlayer !== 'runner') {
      if (iceTrashes > 0 && !inRig(t, 'Arruaceiras Crew') && shutByCrewIce(s, ranOn)) crewMissed++;
      ranOn.clear();
    }
    if (t.turnNumber === s.turnNumber && turnFlag(t, TurnFlag.accessTrashes) > tf) trashes += turnFlag(t, TurnFlag.accessTrashes) - tf;
    if (t.runner.tags < s.runner.tags) tagsLost += s.runner.tags - t.runner.tags;
    if (s.activePlayer === 'runner' && t.activePlayer !== 'runner') { runnerTurns++; tagsAtEnd += t.runner.tags; }
    if (t.runner.scoreArea.length > s.runner.scoreArea.length) {
      const had = new Set(s.runner.scoreArea.map(c => c.instanceId)), hq = new Set(s.corp.hq.map(c => c.instanceId));
      const remote = new Set(Object.values(s.corp.servers).filter(sv => sv.isRemote).flatMap(sv => sv.root.map(c => c.instanceId)));
      for (const c of t.runner.scoreArea) {
        if (had.has(c.instanceId)) continue;
        const points = cardDef(c).agenda_points ?? 0;
        stolen += points;
        if (hq.has(c.instanceId)) hqStolen += points;
        if (remote.has(c.instanceId)) remoteStolen += points;
      }
    }
    if (audreyTurn === null && inRig(t, 'Audrey v2')) audreyTurn = t.turnNumber;
    if (rezzed(t) > rz) { rezzes += rezzed(t) - rz; rezSpend += Math.max(0, credits - t.corp.credits); }
    if (t.activeRun && !open) {
      // Classed on the board before the step that started it
      const cls = target(s, t.activeRun.server);
      bump(runs, cls);
      open = { cls, turn: t.turnNumber, flag: turnFlag(t, TurnFlag.accessTrashes) };
    }
    if (open && !t.activeRun) {
      if (t.turnNumber === open.turn && turnFlag(t, TurnFlag.accessTrashes) > open.flag) bump(trashRuns, open.cls);
      open = undefined;
    }
  }
  const s = gr.state;
  const loops = [...valueLoops.values()].reduce((m, v) => m + v, 0) - loops0;
  appendFileSync(out, JSON.stringify({
    seed, corp: corpName, runner: runnerName, winner: s.winner ?? null, how: s.winReason ?? null, cs: s.corp.score, rs: s.runner.score, turns: s.turnNumber,
    corpMs: Math.round(corp.clock.ms), runnerMs: Math.round(runner.clock.ms), loops,
    runs, trashRuns, clickRuns: runnerPicks.INITIATE_RUN ?? 0, trashes, disc, runnerPicks,
    corpTurns, heldAgendas, installs: corpPicks.INSTALL_CARD ?? 0, advances: corpPicks.ADVANCE_CARD ?? 0, rezzes, rezSpend, runnerTurns, tagsAtEnd, tagsLost, audreyTurn, stolen, hqStolen, remoteStolen, iceTrashes, charms, crewMissed,
  }) + '\n');
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
const from = Number(process.env.FROM ?? 0), n = Number(process.env.N ?? deals.length);
deals.slice(from, from + n).forEach((d, j) => {
  if (j % shards !== shard) return;
  for (const clear of Object.values(aiCacheClears)) clear();
  game(d[0], d[1], d[2], outFile);
});
