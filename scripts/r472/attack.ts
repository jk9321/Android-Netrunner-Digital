/**
 * R-472 build attack (r-d/r472/brief.md, red team, 12-25): whole games on the four AU Co. lists, both sides today's AI plus
 * one person's trick for the Corp in how it fills an open Archives. The same script runs on the build and on beta.
 * corps=today,hide,blanks,fast,small:
 *   hide: as many cards as today's answer sends facedown to open Archives, agendas first (scripts/r472/pair.ts).
 *   blanks: as many cards as an answer allows, never an agenda while another card can go; a spare last click (today's
 *     answer is a credit) with a full hand draws, so one more card is discarded.
 *   fast: agendas only onto a pile of 2 unseen cards or fewer, as many points at once as the answers allow, with the
 *     same spare last click; on the Corp's turn Moon Pool or Spin Doctor takes them back once 3 or more unseen cards lie there.
 *   small: no answer that leaves more than 3 unseen cards there where another leaves fewer; agendas go only while the
 *     pile stays at 3 or fewer; the same spare last click, and the same way back once it is over 3.
 * All but blanks keep an agenda they can score next turn and Regenesis, as hide does. One JSON line a game. Measurement only.
 *   SHARD=0/256 ARGS="corps=today,small per=10 seeds=27000000" bun scripts/r472/attack.ts
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, advancementRequirement, cardDef, createInitialGameState, executeAction, getLegalActions } from '../../src/core';
import { maxHandSize } from '../../src/core/engine/cardEffects';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { promptAnswers } from '../../src/ai/prompts';
import { certainInArchives } from '../../src/core/engine/helpers';
import { scoresArchivedAgendaOf } from '../../src/ai/cards';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? process.argv.slice(2).join(' ');
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const TRICKS = ['today', 'hide', 'blanks', 'fast', 'small'] as const;
type Trick = (typeof TRICKS)[number];
const ARMS = arg('corps', 'today').split(',').map(name => {
  if (!TRICKS.includes(name as Trick)) throw new Error('corp ' + name);
  return name as Trick;
});
const per = Number(arg('per', '10')), n = Number(arg('n', '1000000'));
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
type Deck = (typeof STANDARD_POOL_DECKS)[number];
const deck = (name: string): Deck => {
  const d = STANDARD_POOL_DECKS.find(x => x.name.startsWith(name));
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const deals: [number, Deck, Deck][] = [];
const seeds = Number(arg('seeds', '27000000'));
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner');
// The order and seeds of pair.ts's set=kind, so corps=today,hide replays its today/0 and hide/0
[...(JSON.parse(readFileSync('scripts/r472/au-lists.json', 'utf8')) as Deck[]), deck('Ca Phe Trung')].forEach((c, k) => {
  for (let g = 0; g < per; g++) runners.forEach((r, i) => deals.push([seeds + k * 100000 + g * 100 + i, c, r]));
});

const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
const pts = (c: CardInstance) => cardDef(c).agenda_points ?? 0;
const open = (s: GameState) => s.corp.servers.archives.ice.length === 0;
/** Facedown cards in Archives the Runner can't name. */
const unseen = (s: GameState) => s.corp.archives.faceDown.length - certainInArchives(s).reduce((k, [, m]) => k + m, 0);
/** The cards an answer sends facedown to Archives. */
const sent = (s: GameState, a: GameAction) => {
  const was = new Set(s.corp.archives.faceDown.map(c => c.instanceId));
  return executeAction(s, a).corp.archives.faceDown.filter(c => !was.has(c.instanceId));
};
const scoresNextTurn = (s: GameState, c: CardInstance) => advancementRequirement(s, c) <= 2 && s.corp.credits >= advancementRequirement(s, c);
/** What hiding this card is worth to the script: its points and a little more, 0 for a card it doesn't hide. */
const hideWorth = (s: GameState, c: CardInstance) => (!isAgenda(c) || scoresNextTurn(s, c) || scoresArchivedAgendaOf(c.cardCode) ? 0 : 10 + pts(c));
const zone = (s: GameState, id: string) => {
  const has = (cs: readonly CardInstance[]) => cs.some(c => c.instanceId === id);
  return has(s.corp.hq) ? 'hq' : has(s.corp.rd) ? 'rd' : has(s.corp.archives.faceDown) ? 'down' : has(s.corp.archives.faceUp) ? 'up' : has(s.corp.scoreArea) ? 'scored' : has(s.runner.scoreArea) ? 'stolen' : Object.values(s.corp.servers).some(v => has(v.root)) ? 'installed' : 'other';
};

const title = (s: GameState, id: string) => {
  const c = [...Object.values(s.corp.servers).flatMap(v => [...v.root, ...v.ice])].find(x => x.instanceId === id);
  return c ? cardDef(c).title : '';
};
const hiddenAgendas = (s: GameState) => s.corp.archives.faceDown.filter(isAgenda).length;

function play(seed: number, corp: Deck, runner: Deck, arm: Trick) {
  const t0 = performance.now();
  const start = { ...createInitialGameState(deckGameSetup(seed, corp as never, runner as never)), stops: { corp: 'ai', runner: 'ai' } as const };
  const corpAi = createAgent('corp', 'normal'), runnerAi = createAgent('runner', 'normal');
  /** Questions where the script had a say, answers it changed, spare clicks it drew with, times it took agendas back. */
  let chances = 0, swaps = 0, draws = 0, backs = 0;
  let taking = false;
  const corpPick = corpAi.chooseAction.bind(corpAi);
  /** The answer the trick likes best: highest first number, then the next; today's answer wins ties. */
  const best = (s: GameState, a: GameAction, score: (sentCards: CardInstance[], after: GameState) => number[] | undefined): GameAction => {
    if (a.type !== 'RESOLVE_PROMPT') return a;
    const today = new Set(sent(s, a).map(c => c.instanceId));
    const rate = (b: GameAction): number[] | undefined => {
      const after = executeAction(s, b), was = new Set(s.corp.archives.faceDown.map(c => c.instanceId));
      const cards = after.corp.archives.faceDown.filter(c => !was.has(c.instanceId));
      const r = score(cards, after);
      return r && (arm === 'hide' ? r : [...r, cards.filter(c => today.has(c.instanceId)).length]); // hide as pair.ts plays it: the first best answer
    };
    const better = (x: number[], y: number[]) => { const i = x.findIndex((v, k) => v !== y[k]); return i >= 0 && x[i] > y[i]; };
    let pick = a, top = rate(a);
    for (const b of promptAnswers(s, 'corp')) {
      if (b.type !== 'RESOLVE_PROMPT' || b.choice.kind !== a.choice.kind) continue;
      const r = rate(b);
      if (r && (!top || better(r, top))) [pick, top] = [b, r];
    }
    return pick;
  };
  const worth = (s: GameState, cards: CardInstance[]) => cards.reduce((v, c) => v + hideWorth(s, c), 0);
  const kept = (s: GameState, cards: CardInstance[]) => cards.filter(c => isAgenda(c) && !hideWorth(s, c)).length;
  corpAi.chooseAction = (s: GameState) => {
    const a = corpPick(s);
    if (arm === 'today' || !open(s)) return a;
    const pile = unseen(s);
    if (a.type !== 'RESOLVE_PROMPT') {
      taking = false;
      const mine = s.activePlayer === 'corp' && !s.activeRun && !s.pendingPrompts.length;
      if (!mine || arm === 'hide') return a;
      if (arm !== 'blanks' && hiddenAgendas(s) && pile >= (arm === 'fast' ? 3 : 4)) {
        const back = getLegalActions(s, 'corp').find(x => x.type === 'USE_ABILITY' && ['Moon Pool', 'Spin Doctor'].includes(title(s, x.cardInstanceId)));
        if (back) { backs++; taking = true; return back; }
      }
      const spare = a.type === 'GAIN_CREDIT' && s.corp.clicks === 1 && s.corp.hq.length >= maxHandSize(s, 'corp');
      const wants = arm === 'blanks' || (pile <= 2 && s.corp.hq.some(c => hideWorth(s, c) > 0));
      const draw = spare && wants ? getLegalActions(s, 'corp').find(x => x.type === 'DRAW_CARD') : undefined;
      if (draw) { draws++; return draw; }
      return a;
    }
    // Taking agendas back: the answer that leaves the fewest facedown in Archives
    if (taking) return best(s, a, (_, after) => [-hiddenAgendas(after)]);
    const answers = promptAnswers(s, 'corp').filter(b => b.type === 'RESOLVE_PROMPT' && b.choice.kind === (a as { choice: { kind: string } }).choice.kind);
    if (!sent(s, a).length && !answers.some(b => sent(s, b).length)) return a;
    chances++;
    const n0 = sent(s, a).length;
    let b: GameAction;
    if (arm === 'hide') b = best(s, a, cards => (cards.length === n0 ? [worth(s, cards)] : undefined));
    else if (arm === 'blanks') b = best(s, a, (cards, after) => (after.corp.hq.length < 3 && cards.length > n0 ? undefined : [-cards.filter(isAgenda).length, cards.length]));
    else if (arm === 'fast') b = pile <= 2 ? best(s, a, cards => (kept(s, cards) || cards.length < n0 ? undefined : [worth(s, cards), -cards.length])) : a;
    else b = best(s, a, (cards, after) => { const over = Math.max(0, unseen(after) - 3); return kept(s, cards) ? undefined : [-over, over ? 0 : worth(s, cards), -cards.length]; });
    if (b !== a) swaps++;
    return b;
  };
  const game = new GameRunner(start as GameState, { corp: corpAi, runner: runnerAi });
  const digest = createHash('sha1');
  /** Agendas put facedown in Archives: the turn, where from, and where each went. */
  const down = new Map<string, { t: number; pts: number; from: string; to: string }>();
  const fates: { t: number; pts: number; from: string; to: string }[] = [];
  const stolen: Record<string, number> = {}, runs: Record<string, number> = {};
  /** Each Runner turn's start: Archives open, unseen cards there, agendas facedown there, their points. */
  const board: [number, number, number, number][] = [];
  /** Each run on Archives: the turn, the clicks left as it began, unseen cards, agendas facedown there, points stolen. */
  const archives: { t: number; clicks: number; unseen: number; hidden: number; pts: number }[] = [];
  let turnSeen = -1, steps = 0;
  while (!game.state.winner && steps++ < 20000) {
    const before = game.state;
    if (before.activePlayer === 'runner' && before.runner.clicks > 0 && !before.activeRun && !before.pendingPrompts.length && before.turnNumber !== turnSeen) {
      turnSeen = before.turnNumber;
      const hidden = before.corp.archives.faceDown.filter(isAgenda);
      board.push([open(before) ? 1 : 0, unseen(before), hidden.length, hidden.reduce((v, c) => v + pts(c), 0)]);
    }
    if (!game.step()) break;
    const now = game.state;
    digest.update(JSON.stringify(game.last));
    if (now.activeRun && !before.activeRun) {
      const at = now.activeRun.server;
      runs[at] = (runs[at] ?? 0) + 1;
      if (at === 'archives') archives.push({ t: before.turnNumber, clicks: before.runner.clicks, unseen: unseen(before), hidden: before.corp.archives.faceDown.filter(isAgenda).length, pts: 0 });
    }
    for (const c of now.corp.archives.faceDown) if (isAgenda(c) && !down.has(c.instanceId)) down.set(c.instanceId, { t: now.turnNumber, pts: pts(c), from: zone(before, c.instanceId), to: 'down' });
    for (const [id, f] of down) {
      const to = zone(now, id);
      if (to === 'down') continue;
      f.to = to;
      if (to === 'up') continue; // accessed, and stolen or left there on a later step
      fates.push(f);
      down.delete(id);
    }
    for (const c of now.runner.scoreArea) {
      if (before.runner.scoreArea.some(x => x.instanceId === c.instanceId)) continue;
      const z = zone(before, c.instanceId);
      stolen[z] = (stolen[z] ?? 0) + pts(c);
      if ((z === 'down' || z === 'up') && before.activeRun?.server === 'archives' && archives.length) archives[archives.length - 1].pts += pts(c);
    }
  }
  fates.push(...down.values());
  const s = game.state;
  console.log(JSON.stringify({ seed, corp: corp.name, runner: runner.name, arm, winner: s.winner ?? null, why: s.winReason ?? null, cp: s.corp.score, rp: s.runner.score, turns: s.turnNumber, moves: digest.digest('hex').slice(0, 12), chances, swaps, draws, backs, corpCredits: s.corp.credits, runs, archives, stolen, fates, board, sec: Math.round((performance.now() - t0) / 1000) }));
}
/** decks=<name starts, comma-separated>: only the deals of those Corps, on the seeds they have in the whole set. */
const wanted = arg('decks', '').split(',').filter(Boolean);
const jobs = deals.filter(([, c]) => !wanted.length || wanted.some(w => c.name.startsWith(w))).slice(0, n).flatMap(d => ARMS.map(arm => [d, arm] as const));
for (const [[seed, corp, runner], arm] of jobs.filter((_, i) => i % shards === shard)) play(seed, corp, runner, arm);
