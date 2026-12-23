/**
 * One spare ice on Archives, played to the end (netrunner-ai/short-list/f373-bypass/archives-deterrent.md, step 1). Plays
 * each deal to the first Corp click for a credit or a card where the rule holds, deals the hidden cards again K times and
 * plays the board out with the normal AIs, once with the ice on Archives in place of that click and once as the Corp
 * plays today, on the same deals. One JSON line a board. Measurement only.
 *
 *   ARGS='k=16 deals=scripts/simple-corp/archives-spare-deals.json' SHARD=0/256 bun scripts/simple-corp/archives-spare.ts
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, cardDef, createInitialGameState, executeAction, getLegalActions } from '../../src/core';
import { iceSubtypes } from '../../src/core/engine/ice';
import { createAgent } from '../../src/ai';
import { agendaRemote, scoringRemoteNow } from '../../src/ai/board';
import { CARDS } from '../../src/ai/cards';
import { stakeServer } from '../../src/ai/corp/pools';
import { iceNeedNow } from '../../src/ai/iceFit';
import { GameRunner } from '../../src/ai/playout';
import { guessHidden } from '../../src/ai/runnerReply';
import { SimpleCorpAI } from '../../src/ai/simpleCorp';
import { BLOCK } from '../../src/ai/subroutineCosts';
import { rezCost } from '../../src/core/engine/cardEffects';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { aiCacheClears } from '../cache-clears';

const ARGS = process.env.ARGS ?? '';
const arg = (k: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1];
const K = Number(arg('k') ?? 16);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = JSON.parse(readFileSync(arg('deals') ?? 'scripts/simple-corp/archives-spare-deals.json', 'utf8')) as [number, string, string][];
const DECKS = [...STANDARD_POOL_DECKS, JSON.parse(readFileSync('tests/fixtures/human-games/report-123.json', 'utf8')).config.runnerDeck as (typeof STANDARD_POOL_DECKS)[number]];
const deck = (name: string) => {
  const d = DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d as never;
};
const type = (c: CardInstance) => cardDef(c).type_code;

/** A Runner card whose run on Archives takes from HQ or R&D (its own run facts). */
const sideDoor = (code: string): boolean => {
  const card = CARDS[code];
  const attacks = card?.runFacts?.attacks === 'archives' && (card.run as (() => { breachAs?: string }) | undefined)?.().breachAs;
  return attacks === 'hq' || attacks === 'rd' || card?.runFacts?.redirect?.at === 'archives';
};

/** The rule: the ice it puts on Archives here, or null. A Corp under 3 credits takes its credit first (the Runner prices an unknown ice as unlikely to be rezzed then). */
function spare(s: GameState): { ice: CardInstance; action: GameAction } | null {
  const { hq, rd, archives } = s.corp.servers;
  if (s.activePlayer !== 'corp' || s.activeRun || s.pendingPrompts.length || s.corp.clicks <= 0 || s.corp.credits < 3 || archives.ice.length || !hq.ice.length || !rd.ice.length) return null;
  const rig = [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
  if (![...rig, ...s.runner.grip, ...s.runner.stack, ...s.runner.heap].some(c => sideDoor(c.cardCode))) return null;
  const inHq = s.corp.hq.filter(c => type(c) === 'ice');
  const remote = scoringRemoteNow(s) ?? agendaRemote(s);
  if (inHq.length < (remote?.ice.length ? 1 : 2)) return null;
  const have = new Set((remote?.ice ?? []).flatMap(c => iceSubtypes(c)));
  // The scoring remote's own order (simpleCorp.ts bestIceFor), least wanted first, then the cheapest rez
  const wanted = (c: CardInstance) => {
    const need = iceNeedNow(s, c);
    return (need === BLOCK ? 20 : need) + (iceSubtypes(c).some(k => !have.has(k)) ? 0.5 : 0) - (rezCost(s, c) > s.corp.credits ? 10 : 0);
  };
  const ice = inHq.map(c => ({ c, w: wanted(c), r: rezCost(s, c) })).sort((a, b) => a.w - b.w || a.r - b.r)[0].c;
  const action = getLegalActions(s, 'corp').find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === ice.instanceId && a.targetServerId === 'archives' && !a.trashFirst?.length && !a.faceUp);
  return action ? { ice, action } : null;
}

interface Door { turn: number; to: string; /** Archives' ice met: none, facedown or rezzed at the run's start. */ ice: 'none' | 'down' | 'up'; rezzed: boolean; stopped: boolean; credits: number; cards: number; points: number }

/** The board from this action to the end by the normal AIs. */
function play(start: GameState, first: GameAction, iceId: string) {
  for (const clear of Object.values(aiCacheClears)) clear();
  const g = new GameRunner(executeAction(start, first), { corp: new SimpleCorpAI(), runner: createAgent('runner', 'normal') });
  const doors: Door[] = [];
  const stolen: Record<string, number> = {};
  let run: { door?: Door; at: string; ice: Door['ice']; start: GameState; past: boolean } | null = null;
  for (let i = 0; i < 6000 && !g.state.winner; i++) {
    const s = g.state;
    if (!g.step()) break;
    const t = g.state;
    if (t.activeRun && (!run || !s.activeRun)) {
      const ice = t.corp.servers.archives.ice;
      run = { at: t.activeRun.server, ice: !ice.length ? 'none' : ice.some(c => c.isRezzed) ? 'up' : 'down', start: t, past: false };
    }
    if (!run) continue;
    const to = t.activeRun && stakeServer(t.activeRun);
    if (!run.door && run.at === 'archives' && to && to !== 'archives') {
      run.door = { turn: t.turnNumber, to, ice: run.ice, rezzed: false, stopped: false, credits: 0, cards: 0, points: 0 };
      doors.push(run.door);
    }
    const d = run.door;
    // What Archives' ice took: from the run's start until the Runner is past it or the run is over
    if (d && !run.past) {
      d.credits = run.start.runner.credits - t.runner.credits;
      d.cards = run.start.runner.grip.length - t.runner.grip.length;
      run.past = !t.activeRun || t.activeRun.server !== 'archives' || t.activeRun.isSuccessful;
    }
    if (t.runner.score > s.runner.score) {
      const k = d ? 'door' : (s.activeRun?.server ?? '?').replace(/-\d+$/, '');
      stolen[k] = (stolen[k] ?? 0) + t.runner.score - s.runner.score;
      if (d) d.points += t.runner.score - s.runner.score;
    }
    if (!t.activeRun) {
      if (d) {
        d.stopped = !t.runsThisTurn.at(-1)?.successful;
        d.rezzed = run.ice !== 'none' && t.corp.servers.archives.ice.some(c => c.isRezzed);
      }
      run = null;
    }
  }
  const s = g.state;
  const onArchives = s.corp.servers.archives.ice.find(c => c.instanceId === iceId);
  return { win: s.winner === 'corp' ? 1 : 0, corp: s.corp.score, runner: s.runner.score, turns: s.turnNumber, fate: onArchives ? (onArchives.isRezzed ? 'rezzed' : 'down') : 'elsewhere', doors, stolen };
}

for (const [seed, corpName, runnerName] of deals.filter((_, i) => i % shards === shard)) {
  const t0 = Date.now();
  const s0: GameState = { ...createInitialGameState(deckGameSetup(seed, deck(corpName), deck(runnerName))), stops: { corp: 'ai', runner: 'ai' } };
  const g = new GameRunner(s0, { corp: new SimpleCorpAI(), runner: createAgent('runner', 'normal') });
  let hit: { s: GameState; today: GameAction; ice: CardInstance; action: GameAction } | null = null;
  for (let i = 0; i < 6000 && !g.state.winner && !hit; i++) {
    const s = g.state;
    if (!g.step()) break;
    const a = g.last!;
    if (a.player !== 'corp' || (a.type !== 'GAIN_CREDIT' && a.type !== 'DRAW_CARD')) continue;
    const r = spare(structuredClone(s));
    if (r) hit = { s, today: a, ...r };
  }
  if (!hit) {
    console.log(JSON.stringify({ seed, corp: corpName, runner: runnerName, board: false, secs: (Date.now() - t0) / 1000 }));
    continue;
  }
  const { s, today, ice, action } = hit;
  const redeals = Array.from({ length: K }, (_, k) => guessHidden(s, k));
  const remote = scoringRemoteNow(s) ?? agendaRemote(s);
  console.log(JSON.stringify({
    seed, corp: corpName, runner: runnerName, board: true, turn: s.turnNumber, today: today.type, ice: cardDef(ice).title, price: rezCost(s, ice), credits: s.corp.credits,
    hqIce: s.corp.hq.filter(c => type(c) === 'ice').length, layers: [s.corp.servers.hq.ice.length, s.corp.servers.rd.ice.length, remote?.ice.length ?? 0], score: [s.corp.score, s.runner.score],
    rule: redeals.map(b => play(b, action, ice.instanceId)), now: redeals.map(b => play(b, today, ice.instanceId)), secs: (Date.now() - t0) / 1000,
  }));
}
