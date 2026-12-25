/**
 * R-472 step 1 (r-d/r472/brief.md): whole games, the same deals in every arm, both sides today's AI plus a script.
 * arms=<corp>/<look>[/<cap>], comma-separated: today/0, hide/3, hide/peek, hide/3/2.
 * corp hide: where today's answer to a question sends cards from HQ or R&D facedown to Archives while Archives has no
 *   ice, the same number goes, agendas first, the most points first; it keeps an agenda it can install and score next
 *   turn (2 counters or fewer, paid) and one that scores a card from Archives (Regenesis). cap: it hides only while at
 *   most that many unseen cards would lie there.
 * look N: the Runner's first click runs Archives while it has no ice and at least N facedown cards the Runner can't name
 *   lie there (0: today's Runner). peek: whenever an agenda really is facedown there, the most any look could save.
 * set=three (Ca Phe Trung, Flower, A Kingly Gift x the 15 Runners, per= games a pairing, Ca Phe twice that) or set=pool
 *   (the Standard deals of scripts/r476/pair.ts, the same seeds and games: today/0 is R-476's plain arm) or set=kind (six
 *   Corps that can put agendas in Archives and use them there: three other players' AU Co. lists in au-lists.json, Ca Phe
 *   Trung, The Man Who Seeks Pleasure, A Kingly Gift, x the 15 Runners). One JSON line a game. Measurement only.
 *   SHARD=0/256 ARGS="set=three arms=today/0,hide/0 per=20 seeds=19000000" bun scripts/r472/pair.ts
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, advancementRequirement, cardDef, createInitialGameState, executeAction, getLegalActions } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { promptAnswers } from '../../src/ai/prompts';
import { certainInArchives } from '../../src/core/engine/helpers';
import { scoresArchivedAgendaOf } from '../../src/ai/cards';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? process.argv.slice(2).join(' ');
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
type Arm = { name: string; hide: boolean; look: number | 'peek'; cap: number };
const ARMS: Arm[] = arg('arms', 'today/0').split(',').map(name => {
  const [corp, look, cap] = name.split('/');
  if (!['today', 'hide'].includes(corp) || !(look === 'peek' || Number(look) >= 0)) throw new Error('arm ' + name);
  return { name, hide: corp === 'hide', look: look === 'peek' ? 'peek' : Number(look), cap: Number(cap ?? 99) };
});
const set = arg('set', 'three'), per = Number(arg('per', '20')), n = Number(arg('n', '1000000'));
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
type Deck = (typeof STANDARD_POOL_DECKS)[number];
const deck = (name: string): Deck => {
  const d = STANDARD_POOL_DECKS.find(x => x.name.startsWith(name));
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const deals: [number, Deck, Deck][] = [];
if (set === 'pool') {
  const seeds = Number(arg('seeds', '16000000'));
  const seen = new Map<string, number>();
  (JSON.parse(readFileSync('scripts/simple-corp/std-deals.json', 'utf8')) as [number, string, string][])
    .filter(([, corp, runner]) => {
      const k = corp + '|' + runner;
      seen.set(k, (seen.get(k) ?? 0) + 1);
      return seen.get(k)! <= per;
    })
    .forEach(([, corp, runner], i) => deals.push([seeds + i, deck(corp), deck(runner)]));
} else if (set === 'three') {
  const seeds = Number(arg('seeds', '19000000'));
  const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner');
  ['Ca Phe Trung', 'Flower in a Hurricane', 'A Kingly Gift'].forEach((name, c) => {
    for (let g = 0; g < per * (c === 0 ? 2 : 1); g++) runners.forEach((r, i) => deals.push([seeds + c * 100000 + g * 100 + i, deck(name), r]));
  });
} else if (set === 'kind') {
  const seeds = Number(arg('seeds', '24000000'));
  const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner');
  const corps = [...(JSON.parse(readFileSync('scripts/r472/au-lists.json', 'utf8')) as Deck[]), ...['Ca Phe Trung', 'The Man Who Seeks Pleasure', 'A Kingly Gift'].map(deck)];
  corps.forEach((c, k) => {
    for (let g = 0; g < per; g++) runners.forEach((r, i) => deals.push([seeds + k * 100000 + g * 100 + i, c, r]));
  });
} else throw new Error('set=' + set);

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

function play(seed: number, corp: Deck, runner: Deck, arm: Arm) {
  const t0 = performance.now();
  const start = { ...createInitialGameState(deckGameSetup(seed, corp as never, runner as never)), stops: { corp: 'ai', runner: 'ai' } as const };
  const corpAi = createAgent('corp', 'normal'), runnerAi = createAgent('runner', 'normal');
  /** Questions where the script had a say, answers it changed, first clicks it spent looking. */
  let chances = 0, swaps = 0, looks = 0;
  const corpPick = corpAi.chooseAction.bind(corpAi);
  corpAi.chooseAction = (s: GameState) => {
    const a = corpPick(s);
    if (!arm.hide || a.type !== 'RESOLVE_PROMPT' || !open(s)) return a;
    const base = sent(s, a);
    if (!base.length) return a;
    chances++;
    const worth = (cards: CardInstance[]) => cards.reduce((v, c) => v + hideWorth(s, c), 0);
    let best: GameAction = a, w = worth(base);
    for (const b of promptAnswers(s, 'corp')) {
      if (b.type !== 'RESOLVE_PROMPT' || b.choice.kind !== a.choice.kind) continue;
      const cards = sent(s, b);
      if (cards.length === base.length && worth(cards) > w) [best, w] = [b, worth(cards)];
    }
    if (best === a || unseen(s) + base.length > arm.cap) return a;
    swaps++;
    return best;
  };
  const runnerPick = runnerAi.chooseAction.bind(runnerAi);
  /** The clicks the Runner's turn began with, set by the loop below. */
  let firstClicks = -1, lookedOn = -1;
  runnerAi.chooseAction = (s: GameState) => {
    const wanted = arm.look === 'peek' ? s.corp.archives.faceDown.some(isAgenda) : arm.look > 0 && unseen(s) >= arm.look;
    if (wanted && open(s) && s.activePlayer === 'runner' && !s.activeRun && !s.pendingPrompts.length && s.runner.clicks === firstClicks && lookedOn !== s.turnNumber) {
      const run = getLegalActions(s, 'runner').find(x => x.type === 'INITIATE_RUN' && x.targetServerId === 'archives');
      if (run) {
        lookedOn = s.turnNumber;
        looks++;
        return run;
      }
    }
    return runnerPick(s);
  };
  const game = new GameRunner(start as GameState, { corp: corpAi, runner: runnerAi });
  const digest = createHash('sha1');
  /** Agendas put facedown in Archives: the turn, where from, and where each went. */
  const down = new Map<string, { t: number; pts: number; from: string; to: string }>();
  const fates: { t: number; pts: number; from: string; to: string }[] = [];
  const stolen: Record<string, number> = {}, runs: Record<string, number> = {};
  /** Each Runner turn's start: Archives open, unseen cards there, agendas facedown there, their points. */
  const board: [number, number, number, number][] = [];
  /** Each run on Archives: the turn, the clicks left as it began, unseen cards, agendas facedown there, whose idea, points stolen. */
  const archives: { t: number; clicks: number; unseen: number; hidden: number; by: 'script' | 'own'; pts: number }[] = [];
  let turnSeen = -1, steps = 0, looksSeen = 0;
  while (!game.state.winner && steps++ < 20000) {
    const before = game.state;
    if (before.activePlayer === 'runner' && before.runner.clicks > 0 && !before.activeRun && !before.pendingPrompts.length && before.turnNumber !== turnSeen) {
      turnSeen = before.turnNumber;
      firstClicks = before.runner.clicks;
      const hidden = before.corp.archives.faceDown.filter(isAgenda);
      board.push([open(before) ? 1 : 0, unseen(before), hidden.length, hidden.reduce((v, c) => v + pts(c), 0)]);
    }
    if (!game.step()) break;
    const now = game.state;
    digest.update(JSON.stringify(game.last));
    if (now.activeRun && !before.activeRun) {
      const at = now.activeRun.server;
      runs[at] = (runs[at] ?? 0) + 1;
      if (at === 'archives') archives.push({ t: before.turnNumber, clicks: before.runner.clicks, unseen: unseen(before), hidden: before.corp.archives.faceDown.filter(isAgenda).length, by: looks > looksSeen ? 'script' : 'own', pts: 0 });
      looksSeen = looks;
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
  console.log(JSON.stringify({ seed, corp: corp.name, runner: runner.name, arm: arm.name, winner: s.winner ?? null, why: s.winReason ?? null, cp: s.corp.score, rp: s.runner.score, turns: s.turnNumber, moves: digest.digest('hex').slice(0, 12), chances, swaps, looks, runs, archives, stolen, fates, board, sec: Math.round((performance.now() - t0) / 1000) }));
}
/** corps=<name starts, comma-separated>: only the deals of those Corps, on the seeds they have in the whole set. */
const wanted = arg('corps', '').split(',').filter(Boolean);
const jobs = deals.filter(([, c]) => !wanted.length || wanted.some(w => c.name.startsWith(w))).slice(0, n).flatMap(d => ARMS.map(arm => [d, arm] as const));
for (const [[seed, corp, runner], arm] of jobs.filter((_, i) => i % shards === shard)) play(seed, corp, runner, arm);
