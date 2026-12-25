/**
 * R-476 red team: whole games against a Corp that plays today's AI plus a person's trick, on the tree it is run from
 * (beta = the old agenda read, ai-rd-r476 = the pool's odds). One JSON line a game. Measurement only.
 * corps=<name>[+hide], comma-separated:
 *   today          no script.
 *   hold.<I>.<T>.<Q>.<where>   an agenda is installed only from turn T on and into a remote with at least I pieces of ice, or
 *                  when it can be scored the same turn; else that click is a draw (HQ below its size) or a credit. Ice bound for
 *                  HQ once HQ has Q pieces goes to <where> instead: rd, or even (R&D or the best-iced remote, the fewer pieces). stack: rd, and
 *                  a remote's ice after its first goes to R&D too until R&D has 3 pieces. I = 0: agendas as today.
 *   +hide          agendas go to open Archives first where today's answer sends cards there (scripts/r472/pair.ts).
 * decks=<name starts, | between>, per= games a pairing, open=1 leaves out the held-back Runners.
 *   SHARD=0/256 ARGS="corps=today,hold.2.1.1.even decks=Ca|Reapality per=4 seeds=21000000" bun scripts/r476/person.ts
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { CardInstance, GameAction, GameState, advancementRequirement, cardDef, createInitialGameState, executeAction, getLegalActions } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { promptAnswers } from '../../src/ai/prompts';
import { scoresArchivedAgendaOf } from '../../src/ai/cards';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const ARGS = process.env.ARGS ?? process.argv.slice(2).join(' ');
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
interface Corp { name: string; hold?: { ice: number; turn: number; hq: number; where: string }; hide: boolean }
const CORPS: Corp[] = arg('corps', 'today').split(',').map(name => {
  const [base, ...more] = name.split('+');
  const [kind, ice, turn, hq, where] = base.split('.');
  if (!['today', 'hold'].includes(kind) || (kind === 'hold' && !['rd', 'even', 'stack'].includes(where)) || more.some(m => m !== 'hide')) throw new Error('corp ' + name);
  return { name, hold: kind === 'hold' ? { ice: Number(ice), turn: Number(turn), hq: Number(hq), where } : undefined, hide: more.includes('hide') };
});
const HELD = /KhusYUM|Up in Arms|goodstuff|BLUE TSUNAMI|A Perfect Flag|nobody has to drown|Twink by/i;
const per = Number(arg('per', '4')), seeds = Number(arg('seeds', '21000000')), n = Number(arg('n', '1000000'));
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const wanted = arg('decks', '').split('|').filter(Boolean);
type Deck = (typeof STANDARD_POOL_DECKS)[number];
const corps = STANDARD_POOL_DECKS.filter(d => d.side === 'corp' && (!wanted.length || wanted.some(w => d.name.startsWith(w))));
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner' && !(arg('open', '') === '1' && HELD.test(d.name)));
const deals: [number, Deck, Deck][] = [];
for (let g = 0; g < per; g++) for (const c of corps) for (const r of runners) deals.push([seeds + g * 10000 + STANDARD_POOL_DECKS.indexOf(c) * 100 + STANDARD_POOL_DECKS.indexOf(r), c, r]);

const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
const pts = (c: CardInstance) => cardDef(c).agenda_points ?? 0;
const sum = (cards: CardInstance[]) => cards.filter(isAgenda).reduce((v, c) => v + pts(c), 0);
const archivesOpen = (s: GameState) => s.corp.servers.archives.ice.length === 0;
const sent = (s: GameState, a: GameAction) => {
  const was = new Set(s.corp.archives.faceDown.map(c => c.instanceId));
  return executeAction(s, a).corp.archives.faceDown.filter(c => !was.has(c.instanceId));
};
const scoresNextTurn = (s: GameState, c: CardInstance) => advancementRequirement(s, c) <= 2 && s.corp.credits >= advancementRequirement(s, c);
const hideWorth = (s: GameState, c: CardInstance) => (!isAgenda(c) || scoresNextTurn(s, c) || scoresArchivedAgendaOf(c.cardCode) ? 0 : 10 + pts(c));
const zone = (s: GameState, id: string) => {
  const has = (cs: readonly CardInstance[]) => cs.some(c => c.instanceId === id);
  return has(s.corp.hq) ? 'hq' : has(s.corp.rd) ? 'rd' : has([...s.corp.archives.faceDown, ...s.corp.archives.faceUp]) ? 'archives' : 'installed';
};
const kind = (server: string) => (['hq', 'rd', 'archives'].includes(server) ? server : 'remote');

/** The hiding answer (scripts/r472/pair.ts): as many cards as today's answer sends to open Archives, agendas first. */
function hiding(s: GameState, a: GameAction): GameAction {
  if (a.type !== 'RESOLVE_PROMPT' || !archivesOpen(s)) return a;
  const base = sent(s, a);
  if (!base.length) return a;
  const worth = (cards: CardInstance[]) => cards.reduce((v, c) => v + hideWorth(s, c), 0);
  let best: GameAction = a, w = worth(base);
  for (const b of promptAnswers(s, 'corp')) {
    if (b.type !== 'RESOLVE_PROMPT' || b.choice.kind !== a.choice.kind) continue;
    const cards = sent(s, b);
    if (cards.length === base.length && worth(cards) > w) [best, w] = [b, worth(cards)];
  }
  return best;
}
/** The holding answer to an install, or undefined where today's stands. */
function holding(s: GameState, a: GameAction, h: NonNullable<Corp['hold']>): { a: GameAction; why: 'held' | 'ice' } | undefined {
  if (a.type !== 'INSTALL_CARD' || s.activePlayer !== 'corp' || s.pendingPrompts.length) return undefined;
  const card = s.corp.hq.find(c => c.instanceId === a.cardInstanceId);
  if (!card) return undefined;
  const legal = getLegalActions(s, 'corp');
  if (isAgenda(card)) {
    const ice = a.targetServerId ? (s.corp.servers[a.targetServerId]?.ice.length ?? 0) : 0;
    const need = advancementRequirement(s, card);
    const now = s.corp.clicks - 1 >= need && s.corp.credits >= need;
    if (now || h.ice === 0 || (s.turnNumber >= h.turn && ice >= h.ice)) return undefined;
    const other = (s.corp.hq.length < s.corp.handSizeLimit ? legal.find(x => x.type === 'DRAW_CARD') : undefined) ?? legal.find(x => x.type === 'GAIN_CREDIT');
    return other && { a: other, why: 'held' };
  }
  if (cardDef(card).type_code !== 'ice' || !a.targetServerId) return undefined;
  const target = s.corp.servers[a.targetServerId];
  const stacked = h.where === 'stack' && !!target?.isRemote && target.ice.length >= 1 && s.corp.servers.rd.ice.length < 3;
  if (!stacked && (a.targetServerId !== 'hq' || target.ice.length < h.hq)) return undefined;
  const remotes = Object.values(s.corp.servers).filter(v => v.isRemote && v.ice.length).sort((x, y) => y.ice.length - x.ice.length);
  const to = h.where !== 'even' || !remotes.length || s.corp.servers.rd.ice.length <= remotes[0].ice.length ? 'rd' : remotes[0].id;
  const moved = legal.find(x => x.type === 'INSTALL_CARD' && x.cardInstanceId === card.instanceId && x.targetServerId === to && !x.trashFirst?.length);
  return moved && { a: moved, why: 'ice' };
}

function play(seed: number, corp: Deck, runner: Deck, arm: Corp) {
  const t0 = performance.now();
  const start = { ...createInitialGameState(deckGameSetup(seed, corp as never, runner as never)), stops: { corp: 'ai', runner: 'ai' } as const };
  const corpAi = createAgent('corp', 'normal');
  const changed = { held: 0, ice: 0, hid: 0 };
  const pick = corpAi.chooseAction.bind(corpAi);
  corpAi.chooseAction = (s: GameState) => {
    const a = pick(s);
    const h = arm.hold && holding(s, a, arm.hold);
    if (h) {
      changed[h.why]++;
      return h.a;
    }
    const b = arm.hide ? hiding(s, a) : a;
    if (b !== a) changed.hid++;
    return b;
  };
  const game = new GameRunner(start as GameState, { corp: corpAi, runner: createAgent('runner', 'normal') });
  const digest = createHash('sha1');
  /** By server kind: runs made, runs that reached the breach, points stolen. */
  const runs: Record<string, [number, number]> = {}, stolen: Record<string, number> = {};
  /** Each Runner turn's start: agendas in HQ, HQ's size, HQ's ice, R&D's ice, agendas in Archives, runs on HQ and on R&D
   *  this turn, agenda points in HQ, the most ice on a remote, agendas installed, the Corp's points. */
  const board: number[][] = [];
  let turnSeen = -1, steps = 0, run: { at: string; in: boolean } | null = null;
  while (!game.state.winner && steps++ < 20000) {
    const before = game.state;
    if (before.activePlayer === 'runner' && before.runner.clicks > 0 && !before.activeRun && before.turnNumber !== turnSeen) {
      turnSeen = before.turnNumber;
      const c = before.corp;
      const remotes = Object.values(c.servers).filter(v => v.isRemote);
      board.push([c.hq.filter(isAgenda).length, c.hq.length, c.servers.hq.ice.length, c.servers.rd.ice.length, [...c.archives.faceDown, ...c.archives.faceUp].filter(isAgenda).length, 0, 0, sum(c.hq), Math.max(0, ...remotes.map(v => v.ice.length)), remotes.flatMap(v => v.root).filter(isAgenda).length, c.score]);
    }
    if (!game.step()) break;
    const now = game.state;
    digest.update(JSON.stringify(game.last));
    if (now.activeRun && !before.activeRun) {
      run = { at: kind(now.activeRun.server), in: false };
      (runs[run.at] ??= [0, 0])[0]++;
      const b = board[board.length - 1];
      if (b && run.at === 'hq') b[5]++;
      if (b && run.at === 'rd') b[6]++;
    }
    if (run && !run.in && now.activeRun?.phase === 'access') {
      run.in = true;
      runs[run.at][1]++;
    }
    if (!now.activeRun) run = null;
    for (const c of now.runner.scoreArea) {
      if (before.runner.scoreArea.some(x => x.instanceId === c.instanceId)) continue;
      const z = zone(before, c.instanceId);
      stolen[z] = (stolen[z] ?? 0) + pts(c);
    }
  }
  const s = game.state;
  console.log(JSON.stringify({ seed, corp: corp.name, runner: runner.name, arm: arm.name, winner: s.winner ?? null, why: s.winReason ?? null, cp: s.corp.score, rp: s.runner.score, turns: s.turnNumber, moves: digest.digest('hex').slice(0, 12), changed, runs, stolen, board, sec: Math.round((performance.now() - t0) / 1000) }));
}
// only=1: just the games listed in missing.json ("<seed> <corp name>"), to fill a run whose pieces hit the CI time stop.
const only = arg('only', '') === '1' ? new Set<string>(JSON.parse(readFileSync(new URL('./missing.json', import.meta.url), 'utf8'))) : undefined;
const jobs = deals.slice(0, n).flatMap(d => CORPS.map(c => [d, c] as const)).filter(([[seed], c]) => !only || only.has(`${seed} ${c.name}`));
for (const [[seed, corp, runner], arm] of jobs.filter((_, i) => i % shards === shard)) play(seed, corp, runner, arm);
