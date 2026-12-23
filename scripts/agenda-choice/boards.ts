/**
 * Install an agenda or hold it, played to the end (netrunner-ai/judge-check/agenda-plan.md). Measurement only: no src
 * change. Plays each game with today's AIs and keeps, for every Corp turn, the first main-phase decision where an agenda
 * could leave HQ. One of those per game (picked by the seed) is played to its end by the normal AIs from K redealt hands
 * (runnerReply.ts guessHidden), the same hands for both arms:
 *   go    the agenda leaves HQ this turn. Where today's Corp did that, in its own order (its moves up to the install are
 *         repeated, as long as they are legal on the dealt hand); where it held, the install simpleCorp.ts offers, now.
 *         On a kind `score` board, the score line it plays
 *   hold  no agenda leaves HQ this turn; everything else is today's AI
 *
 * The rules' offers and the hold are reached through a Bun load hook on simpleCorp.ts (the file on disk is unchanged);
 * the script stops if one of the hooked lines moved.
 *
 *   ARGS='games=264 k=16' SHARD=0/256 bun scripts/agenda-choice/boards.ts
 *
 * ARGS: games, base (first seed), k (redealt hands a board). One JSON line a game, one a hand.
 */
import { plugin } from 'bun';
import type { CardInstance, GameAction, GameState, ServerState } from '../../src/core';

type Offers = { actions: GameAction[]; reflex: boolean; wins?: true };
interface Hooks {
  offers?: (state: GameState, c: Offers) => void;
  /** Set while an agenda may not leave HQ on this board. */
  held?: (s: GameState) => boolean;
}
const hooks: Hooks = {};
(globalThis as { __agendaChoice?: Hooks }).__agendaChoice = hooks;
const H = '(globalThis as { __agendaChoice?: any }).__agendaChoice';
/** The legal actions less every install of an agenda out of HQ, on a held board. */
const KEEP = `(${H}.held?.(state) ? (xs: GameAction[]) => xs.filter(a => a.type !== 'INSTALL_CARD' || !state.corp.hq.some(c => c.instanceId === a.cardInstanceId && isAgenda(c))) : (xs: GameAction[]) => xs)`;
const SWAPS: [string, string][] = [
  ['const c = mainCandidates(ctx, SIMPLE.lookahead);', `const c = mainCandidates(ctx, SIMPLE.lookahead); ${H}.offers?.(state, c);`],
  ["const legal = keptActions(view, getLegalActions(state, 'corp'));", `const legal = ${KEEP}(keptActions(view, getLegalActions(state, 'corp')));`],
  ["const legal = keptActions(state, getLegalActions(state, 'corp'));", `const legal = ${KEEP}(keptActions(state, getLegalActions(state, 'corp')));`],
  // The score line is searched on the board, not on the legal list: a held board only scores what is installed
  ['const score = scoreNowPlan(v, this.playout);', `const score = ${H}.held?.(v) ? undefined : scoreNowPlan(v, this.playout);`],
  ['const score = scoreNowPlan(s, ctx.near);', `const score = ${H}.held?.(s) ? undefined : scoreNowPlan(s, ctx.near);`],
];
plugin({
  name: 'agenda-choice',
  setup(b) {
    b.onLoad({ filter: /src[\\/]ai[\\/]simpleCorp\.ts$/ }, async a => {
      let src = await Bun.file(a.path).text();
      for (const [from, to] of SWAPS) {
        if (src.split(from).length !== 2) throw new Error('agenda-choice: a hooked line moved in simpleCorp.ts: ' + from);
        src = src.replace(from, () => to);
      }
      return { contents: src, loader: 'ts' };
    });
  },
});

const { advancementRequirement, cardDef, createInitialGameState, isLegalAction } = await import('../../src/core');
const { createAgent } = await import('../../src/ai');
const { GameRunner } = await import('../../src/ai/playout');
const { guessHidden } = await import('../../src/ai/runnerReply');
const { SimpleCorpAI, locked } = await import('../../src/ai/simpleCorp');
const { deckGameSetup } = await import('../../src/data/decks');
const { STANDARD_POOL_DECKS } = await import('../../src/data/testDecks/standardPool');
const { aiCacheClears } = await import('../cache-clears');

const arg = (k: string, d: number) => Number((process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\d+)`))?.[1] ?? d);
const GAMES = arg('games', 264), BASE = arg('base', 12300000), K = arg('k', 16);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
/** Held-back decks (tracker F324) are left out: they are never traced and drive no fix. */
const HELD_BACK = ['A Perfect Flag', 'nobody has to drown', 'Twink by the Pool', 'KhusYUM', 'Up in Arms', 'goodstuff MuslihaT', 'BLUE TSUNAMI'];
const open = (side: 'corp' | 'runner') => STANDARD_POOL_DECKS.filter(d => d.side === side && !HELD_BACK.some(h => d.name.startsWith(h)));
const CORPS = open('corp'), RUNNERS = open('runner');

type Install = Extract<GameAction, { type: 'INSTALL_CARD' }>;
const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
const points = (cs: CardInstance[]) => cs.reduce((n, c) => n + (cardDef(c).agenda_points ?? 0), 0);
const agendaIn = (s: GameState, a: GameAction): a is Install => a.type === 'INSTALL_CARD' && !a.faceUp && s.corp.hq.some(c => c.instanceId === a.cardInstanceId && isAgenda(c));
const clearCaches = () => { for (const clear of Object.values(aiCacheClears)) clear(); };

interface Board { state: GameState; kind: 'window' | 'score'; first: GameAction; offers: number; at: number }
/** The turn's agenda choice on this decision, if it is one: a line that wins now is none, nor is a score that uses no agenda in HQ. */
function boardOf(s: GameState, c: Offers, at: number): Board | null {
  if (c.wins || !s.corp.hq.some(isAgenda)) return null;
  const install = c.actions.find(a => agendaIn(s, a));
  if (!c.reflex) return install ? { state: s, kind: 'window', first: install, offers: c.actions.length, at } : null;
  // A reflex is the score-now line; it takes an agenda out of HQ unless what it scores is on the table already
  const onTable = Object.values(s.corp.servers).some(v => v.root.some(isAgenda));
  return onTable || c.actions[0].type === 'SCORE_AGENDA' || c.actions[0].type === 'END_TURN' ? null : { state: s, kind: 'score', first: c.actions[0], offers: 1, at };
}

/** Plain facts at the board, the list fixed in the plan before any result. */
function factsOf(b: Board) {
  const s = b.state, all = Object.values(s.corp.servers), hq = s.corp.servers.hq;
  const card = b.kind === 'window' ? s.corp.hq.find(c => c.instanceId === (b.first as Install).cardInstanceId)! : undefined;
  const server: ServerState | undefined = b.kind === 'window' ? s.corp.servers[(b.first as Install).targetServerId!] : undefined;
  const need = card ? advancementRequirement(s, card) : 0;
  return {
    turn: s.turnNumber, clicks: s.corp.clicks, cr: s.corp.credits, rcr: s.runner.credits, cs: s.corp.score, rs: s.runner.score,
    hq: s.corp.hq.length, hqAg: s.corp.hq.filter(isAgenda).length, hqPts: points(s.corp.hq), iceHq: hq.ice.length, iceRd: s.corp.servers.rd.ice.length,
    remIce: server?.ice.length ?? 0, remUp: server?.ice.filter(c => c.isRezzed).length ?? 0, lock: server && locked(s, server) ? 1 : 0,
    pts: card ? (cardDef(card).agenda_points ?? 0) : 0, need,
    // Whether next turn's three clicks finish it, with this turn's left after the install spent on advancing
    next: card && need - (s.corp.clicks - 1) <= 3 ? 1 : 0,
    grip: s.runner.grip.length, brk: s.runner.rig.programs.filter(c => (cardDef(c).keywords ?? '').includes('Icebreaker')).length, tags: s.runner.tags,
    remotes: all.filter(v => v.isRemote).length,
  };
}

/**
 * The board to its end by today's AIs. `path`: the Corp's moves until the agenda is out, its last the agenda's own (played
 * at once when a move before it is not legal here); null on hold, where no agenda leaves HQ this turn.
 */
function playOut(start: GameState, path: GameAction[] | null) {
  clearCaches();
  const corp = new SimpleCorpAI();
  const own = corp.chooseAction.bind(corp);
  const turn = start.turnNumber;
  const todo = [...(path ?? [])];
  let cut = 0;
  corp.chooseAction = s => {
    if (s.turnNumber !== turn) todo.length = 0;
    if (!todo.length) return own(s);
    if (!isLegalAction(s, todo[0])) {
      cut = todo.length;
      todo.splice(0, todo.length - 1);
      // A move that asks a question first: answered by today's Corp, the agenda play after it
      if (!isLegalAction(s, todo[0])) return own(s);
    }
    return todo.shift()!;
  };
  hooks.held = path ? undefined : s => s.turnNumber === turn && s.activePlayer === 'corp';
  try {
    const g = new GameRunner(start, { corp, runner: createAgent('runner', 'normal') });
    const stolen: Record<string, number> = {};
    let scoredNow = 0, out = 0;
    for (let i = 0; i < 20000 && !g.state.winner; i++) {
      const at = g.state;
      if (!g.step()) break;
      if (at.turnNumber === turn && at.activePlayer === 'corp') {
        scoredNow += g.state.corp.score - at.corp.score;
        if (agendaIn(at, g.last!)) out++;
      }
      if (g.state.runner.score > at.runner.score) {
        const v = at.activeRun?.server ?? 'other', k = v.startsWith('remote') ? 'remote' : v;
        stolen[k] = (stolen[k] ?? 0) + g.state.runner.score - at.runner.score;
      }
    }
    if (!g.state.winner) return null;
    return { w: g.state.winner === 'corp' ? 1 : 0, m: g.state.corp.score - g.state.runner.score, end: g.state.turnNumber, now: scoredNow, out, cut, stolen };
  } finally {
    hooks.held = undefined;
  }
}

for (let q = 0; q < GAMES; q++) {
  if (q % shards !== shard) continue;
  const seed = BASE + q, t0 = performance.now();
  const c = CORPS[q % CORPS.length], r = RUNNERS[(q * 7 + Math.floor(q / CORPS.length)) % RUNNERS.length];
  clearCaches();
  const g = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, c as never, r as never)), stops: { corp: 'ai', runner: 'ai' } }, { corp: new SimpleCorpAI(), runner: createAgent('runner', 'normal') });
  const seen: { now: { state: GameState; c: Offers } | null } = { now: null };
  hooks.offers = (state, o) => { seen.now = { state, c: { ...o, actions: [...o.actions] } }; };
  const boards: (Board & { went: 0 | 1; path: GameAction[] })[] = [];
  let decisions = 0;
  for (let i = 0; i < 20000 && !g.state.winner; i++) {
    seen.now = null;
    const s = g.state;
    if (!g.step()) break;
    const o = seen.now;
    const last = boards.at(-1);
    // Only the game's own decision (a search inside it asks Corps of its own)
    if (o && o.state === s) {
      decisions++;
      const b = last?.state.turnNumber === s.turnNumber ? null : boardOf(s, o.c, i);
      if (b) boards.push({ ...b, went: 0, path: [] });
    }
    // What today's Corp did with the choice: its moves until an agenda left HQ in that turn, or none did
    const now = boards.at(-1);
    if (now && !now.went && s.turnNumber === now.state.turnNumber && s.activePlayer === 'corp' && g.last!.player === 'corp') {
      now.path.push(g.last!);
      if (now.kind === 'score' ? g.state.corp.score > s.corp.score : agendaIn(s, g.last!)) now.went = 1;
    }
  }
  hooks.offers = undefined;
  const b = boards.length ? boards[seed % boards.length] : null;
  const card = b && b.kind === 'window' ? cardDef(b.state.corp.hq.find(x => x.instanceId === (b.first as Install).cardInstanceId)!).title : null;
  console.log(JSON.stringify({
    kind: 'game', seed, corp: c.name, runner: r.name, winner: g.state.winner, turns: g.state.turnNumber, decisions,
    boards: boards.map(x => [x.state.turnNumber, x.kind, x.went]),
    board: b && { kind: b.kind, at: b.at, went: b.went, offers: b.offers, first: b.first, path: b.went ? b.path : [b.first], card, facts: factsOf(b) }, ms: Math.round(performance.now() - t0),
  }));
  for (let k = 0; b && k < K; k++) {
    const t = performance.now(), start = guessHidden(b.state, k);
    const go = playOut(start, b.went ? b.path : [b.first]), hold = playOut(start, null);
    console.log(JSON.stringify({ kind: 'deal', seed, k, go, hold, ms: Math.round(performance.now() - t) }));
  }
}
