/**
 * Measurement only: today's Corp with one rule over it (First) against today's Corp (SimpleCorpAI), both arms of a deal in
 * one line of JSON. The rule: an upgrade that ends a run on its own server (CardAI.stopper), held in HQ with none in play,
 * goes into a remote behind two or more ice as the turn's first click. A turn that can win or score is left alone. The
 * rule reads the view today's Corp decides from (corpDecisionView).
 *   SHARD=0/4 ARGS="n=40 base=90000 arms=rule,own" bun scripts/void-first/play.ts
 */
import { CardInstance, GameAction, GameState, ServerState, cardDef, createInitialGameState, getLegalActions, isLegalAction } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { CARDS } from '../../src/ai/cards';
import { GameRunner } from '../../src/ai/playout';
import { SimpleCorpAI } from '../../src/ai/simpleCorp';
import { corpDecisionView } from '../../src/ai/turnPlanner';
import { scoreNowPlan, winNowAction } from '../../src/ai/winNow';
import { FORT_LISTS } from './deck';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const type = (c: CardInstance) => cardDef(c).type_code;
const agenda = (c: CardInstance) => type(c) === 'agenda';
const stopper = (c: CardInstance) => {
  const f = CARDS[c.cardCode]?.stopper;
  return type(c) === 'upgrade' && f?.effect.kind === 'endRun' && f.where === 'thisServer';
};
const servers = (s: GameState): ServerState[] => Object.values(s.corp.servers);
const remotes = (s: GameState) => servers(s).filter(v => v.isRemote);
const rezzed = (v: ServerState) => v.ice.filter(c => c.isRezzed).length;
const MIN_ICE = 2;

/** The install the rule asks for, whatever the click: null with nothing to place or nowhere to place it. */
function wanted(s: GameState): GameAction | null {
  const card = s.corp.hq.find(stopper);
  if (!card || servers(s).some(v => v.root.some(stopper))) return null;
  const homes = remotes(s).filter(v => v.ice.length >= MIN_ICE).sort((a, b) => rezzed(b) - rezzed(a) || b.ice.length - a.ice.length);
  const L = getLegalActions(s, 'corp') as Any[];
  for (const v of homes) {
    const a = L.find(x => x.type === 'INSTALL_CARD' && x.cardInstanceId === card.instanceId && x.targetServerId === v.id && !x.trashFirst?.length);
    if (a) return a;
  }
  return null;
}

class First extends SimpleCorpAI {
  used = 0;
  /** Turns the rule stood aside for a win or a score. */
  aside = 0;
  private turn = -1;
  private clicks = 0;
  chooseAction(state: GameState): GameAction {
    const own = super.chooseAction(state);
    if (state.activePlayer !== 'corp' || state.turnStep || state.pendingPrompts.length || state.activeRun) return own;
    if (state.turnNumber !== this.turn) { this.turn = state.turnNumber; this.clicks = state.corp.clicks; }
    if (state.corp.clicks < 1 || state.corp.clicks !== this.clicks) return own;
    const s = corpDecisionView(state);
    const a = wanted(s);
    if (!a || !isLegalAction(state, a)) return own;
    if (own.type === 'SCORE_AGENDA' || winNowAction(s) || scoreNowPlan(s)) { this.aside++; return own; }
    this.used++;
    return a;
  }
}

const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [k, n] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const N = +arg('n', '40'), BASE = +arg('base', '90000');
const ARMS = arg('arms', 'rule,own').split(',');
const HELD = /KhusYUM|Up in Arms|goodstuff MuslihaT|BLUE TSUNAMI/i;
const corps = [STANDARD_POOL_DECKS.find(d => d.id === 'std-flower-in-a-hurricane')!, ...FORT_LISTS];
const runners = STANDARD_POOL_DECKS.filter(d => d.side === 'runner' && !HELD.test(d.name));

function play(seed: number, corpDeck: Any, runnerDeck: Any, arm: string) {
  const corp = arm === 'rule' ? new First() : new SimpleCorpAI();
  const s0 = createInitialGameState(deckGameSetup(seed, corpDeck, runnerDeck));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } } as Any, { corp, runner: createAgent('runner', 'normal') });
  // stop: uses of the run stopper with and without an agenda in the attacked root. skip: turns that start with the rule's
  // install open, and those that end without it. steals: agendas stolen from remotes and elsewhere
  const o = { turns: 0, runnerTurns: 0, poor: 0, up: 0, stop: [0, 0], skip: [0, 0], steals: [0, 0], agendas: 0 };
  let last = '', open = false;
  const seen = new Set<string>();
  for (let i = 0; i < 20000 && !gr.state.winner; i++) {
    const s = gr.state;
    const key = `${s.turnNumber}${s.activePlayer}`;
    if (key !== last && !s.turnStep) {
      last = key;
      const up = remotes(s).some(v => v.ice.length >= MIN_ICE && v.root.some(stopper));
      if (s.activePlayer === 'corp') {
        o.turns++;
        if (s.corp.credits < 3) o.poor++;
        open = !s.pendingPrompts.length && !!wanted(s);
        if (open) o.skip[0]++;
      } else {
        o.runnerTurns++;
        if (up) o.up++;
        if (open && !up) o.skip[1]++;
        open = false;
      }
    }
    for (const v of remotes(s)) for (const c of v.root) if (agenda(c) && !seen.has(c.instanceId)) { seen.add(c.instanceId); o.agendas++; }
    const server = s.activeRun ? s.corp.servers[s.activeRun.server] : undefined;
    if (!gr.step()) break;
    const t = gr.state;
    if (server && t.log.slice(s.log.length).some(l => /Corp paid 2 \[credit\] and trashed 2 cards from HQ \(Anoetic Void\)/.test(l.message))) o.stop[server.root.some(agenda) ? 0 : 1]++;
    if (server && t.runner.scoreArea.length > s.runner.scoreArea.length) o.steals[server.isRemote ? 0 : 1]++;
  }
  const e = gr.state;
  return { win: e.winner === 'corp', why: e.winReason, corp: e.corp.score, runner: e.runner.score, ...o, used: (corp as Any).used, aside: (corp as Any).aside };
}

for (let i = 0; i < N; i++) {
  if (i % n !== k) continue;
  const c = corps[i % corps.length], r = runners[Math.floor(i / corps.length) % runners.length];
  const out: Any = { seed: BASE + i, deck: c.id, r: r.id };
  for (const a of ARMS) { const t = Date.now(); out[a] = play(BASE + i, c, r, a); out[a].ms = Date.now() - t; }
  console.log(JSON.stringify(out));
}
