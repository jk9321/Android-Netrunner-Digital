/**
 * Remote or central, played to the end (class C; netrunner-ai/simple-corp/remote-or-central/plan.md). Measurement only:
 * no src change. Plays each deal with today's AIs and keeps the Corp's main-phase decisions where it can install ice and
 * the steps' offers to the look-ahead (mainCandidates) hold an ice install on only one of the two placements: the
 * remote (the scoring remote, else a new one) or the thinnest central (R&D or HQ, the `centrals` step's order). One such
 * board per deal (picked by the seed), then the same ice on each placement, the hidden cards dealt again K times
 * (runnerReply.ts guessHidden), each board played to its end by the normal AIs. Also asks a fresh Corp at the board
 * which it picks: with today's offers, with the missing placement added, and with the two placements alone. One JSON line a deal.
 *
 * The offers are read through a Bun load hook that adds one call after `mainCandidates(ctx, SIMPLE.lookahead)` in
 * simpleCorp.ts as it loads (the file on disk is unchanged); the script stops if that line moved.
 *
 *   ARGS='k=16 deals=scripts/simple-corp/remote-or-central-deals.json' SHARD=0/256 bun scripts/simple-corp/remote-or-central.ts
 */
import { plugin } from 'bun';
import type { GameAction, GameState } from '../../src/core';

const HOOK = 'const c = mainCandidates(ctx, SIMPLE.lookahead);';
type Offers = { actions: GameAction[]; reflex?: boolean };
type Hook = (state: GameState, c: Offers) => void;
const hooks = globalThis as { __remoteOrCentral?: Hook };
plugin({
  name: 'remote-or-central-offers',
  setup(b) {
    b.onLoad({ filter: /src[\\/]ai[\\/]simpleCorp\.ts$/ }, async a => {
      const src = await Bun.file(a.path).text();
      if (!src.includes(HOOK)) throw new Error('remote-or-central: the hook line moved in simpleCorp.ts');
      return { contents: src.replace(HOOK, `${HOOK} (globalThis as { __remoteOrCentral?: (s: GameState, c: unknown) => void }).__remoteOrCentral?.(state, c);`), loader: 'ts' };
    });
  },
});

const { cardDef, createInitialGameState, getLegalActions, isLegalAction } = await import('../../src/core');
const { createAgent } = await import('../../src/ai');
const { scoringRemoteNow } = await import('../../src/ai/board');
const { GameRunner } = await import('../../src/ai/playout');
const { guessHidden } = await import('../../src/ai/runnerReply');
const { SimpleCorpAI } = await import('../../src/ai/simpleCorp');
const { deckGameSetup } = await import('../../src/data/decks');
const { STANDARD_POOL_DECKS } = await import('../../src/data/testDecks/standardPool');
const { aiCacheClears } = await import('../cache-clears');
const { readFileSync } = await import('node:fs');

const ARGS = process.env.ARGS ?? '';
const arg = (k: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1];
const K = Number(arg('k') ?? 16);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = JSON.parse(readFileSync(arg('deals')!, 'utf8')) as [number, string, string][];
const deck = (name: string) => {
  const d = STANDARD_POOL_DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};

type Install = Extract<GameAction, { type: 'INSTALL_CARD' }>;
const isIceInstall = (s: GameState, a: GameAction): a is Install =>
  a.type === 'INSTALL_CARD' && !a.faceUp && !a.trashFirst?.length && s.corp.hq.some(c => c.instanceId === a.cardInstanceId && cardDef(c).type_code === 'ice');
const toRemote = (a: Install) => !!a.asNewRemote || (a.targetServerId ?? '').startsWith('remote');
/** The thinnest central: R&D or HQ with less ice, R&D on a tie (the `centrals` step's order). */
const thinnest = (s: GameState) => [s.corp.servers.rd, s.corp.servers.hq].sort((x, y) => x.ice.length - y.ice.length)[0].id;
/** The remote placement: the scoring remote (board.ts scoringRemoteNow), else a new remote. */
const remoteTarget = (s: GameState) => scoringRemoteNow(s)?.id ?? 'new';
function installOf(s: GameState, card: string, target: string): Install | undefined {
  return getLegalActions(s, 'corp').find(
    (a): a is Install => a.type === 'INSTALL_CARD' && a.cardInstanceId === card && !a.faceUp && !a.trashFirst?.length && (target === 'new' ? !!a.asNewRemote : a.targetServerId === target)
  );
}

type Board = { state: GameState; offered: 'remote' | 'central'; remote: Install; central: Install; offers: number };
/** A board of the class: a looked-at decision whose offers hold ice on one of the two placements only. */
function boardOf(s: GameState, c: Offers): Board | null {
  if (c.reflex || c.actions.length < 2) return null;
  const ice = c.actions.filter(a => isIceInstall(s, a));
  const central = thinnest(s);
  const r = ice.find(toRemote);
  const ce = ice.find(a => a.targetServerId === central);
  if (!!r === !!ce) return null;
  const card = (r ?? ce)!.cardInstanceId;
  const remote = r ?? installOf(s, card, remoteTarget(s));
  const centralAct = ce ?? installOf(s, card, central);
  if (!remote || !centralAct || !isLegalAction(s, remote) || !isLegalAction(s, centralAct)) return null;
  return { state: s, offered: r ? 'remote' : 'central', remote, central: centralAct, offers: c.actions.length };
}

const same = (a: GameAction | undefined, b: GameAction) => !!a && JSON.stringify(a) === JSON.stringify(b);
const pickOf = (a: GameAction | undefined, b: Board) => (same(a, b.remote) ? 'remote' : same(a, b.central) ? 'central' : 'other');
const bucket = (server: string | undefined) => (!server ? 'other' : server.startsWith('remote') ? 'remote' : server);

/**
 * A fresh Corp's pick at the board: with today's offers (`today`), the missing placement added at their end (`both`), or
 * the two placements alone, today's first (`pair`).
 */
function lookPick(b: Board, offers: 'today' | 'both' | 'pair'): GameAction {
  for (const clear of Object.values(aiCacheClears)) clear();
  const missing = b.offered === 'remote' ? b.central : b.remote;
  hooks.__remoteOrCentral = (s, c) => {
    if (s !== b.state) return;
    if (offers === 'both') c.actions.push(missing);
    if (offers === 'pair') c.actions.splice(0, c.actions.length, b.offered === 'remote' ? b.remote : b.central, missing);
  };
  try {
    return new SimpleCorpAI().chooseAction(b.state);
  } finally {
    hooks.__remoteOrCentral = undefined;
  }
}

/** The board to its end, its first Corp action `first`, everything after it today's AIs. */
function playOut(start: GameState, first: Install) {
  for (const clear of Object.values(aiCacheClears)) clear();
  const corp = new SimpleCorpAI();
  const own = corp.chooseAction.bind(corp);
  let forced = false;
  corp.chooseAction = s => {
    if (forced) return own(s);
    forced = true;
    if (!isLegalAction(s, first)) throw new Error('the placement is not legal on the dealt board');
    return first;
  };
  const g = new GameRunner(start, { corp, runner: createAgent('runner', 'normal') });
  const stolen: Record<string, number> = { hq: 0, rd: 0, archives: 0, remote: 0, other: 0 };
  for (let i = 0; i < 6000 && !g.state.winner; i++) {
    const server = g.state.activeRun?.server;
    const before = g.state.runner.score;
    if (!g.step()) break;
    if (g.state.runner.score > before) stolen[bucket(server)] += g.state.runner.score - before;
  }
  if (!forced) throw new Error('the decision did not come');
  return { win: g.state.winner === 'corp' ? 1 : 0, points: g.state.corp.score - g.state.runner.score, stolen };
}

for (const [seed, corpName, runnerName] of deals.filter((_, i) => i % shards === shard)) {
  const t0 = Date.now();
  const boards: Board[] = [];
  let pending: Board | null | undefined;
  const actual = new Map<Board, GameAction>();
  hooks.__remoteOrCentral = (s, c) => {
    pending = boardOf(s, c);
  };
  const s0 = createInitialGameState(deckGameSetup(seed, deck(corpName) as never, deck(runnerName) as never));
  const g = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: new SimpleCorpAI(), runner: createAgent('runner', 'normal') });
  for (let i = 0; i < 6000 && !g.state.winner; i++) {
    pending = null;
    const before = g.state;
    if (!g.step()) break;
    const b = pending ?? null;
    // Only the game's own decision (a search inside it could ask a Corp of its own)
    if (b && b.state === before) {
      boards.push(b);
      actual.set(b, g.last!);
    }
  }
  hooks.__remoteOrCentral = undefined;
  const corpDecisions = { boards: boards.length, offeredRemote: boards.filter(b => b.offered === 'remote').length };
  if (!boards.length) {
    console.log(JSON.stringify({ seed, corp: corpName, runner: runnerName, board: false, ...corpDecisions, winner: g.state.winner, secs: (Date.now() - t0) / 1000 }));
    continue;
  }
  const b = boards[seed % boards.length];
  const s = b.state;
  const look = { today: pickOf(lookPick(b, 'today'), b), both: pickOf(lookPick(b, 'both'), b), pair: pickOf(lookPick(b, 'pair'), b) };
  const remote: ReturnType<typeof playOut>[] = [];
  const central: ReturnType<typeof playOut>[] = [];
  for (let k = 0; k < K; k++) {
    const start = guessHidden(s, k);
    remote.push(playOut(start, b.remote));
    central.push(playOut(start, b.central));
  }
  const cols = (r: typeof remote) => ({ win: r.map(x => x.win), points: r.map(x => x.points), stolen: r.map(x => x.stolen) });
  const ice = s.corp.hq.find(c => c.instanceId === b.remote.cardInstanceId)!;
  console.log(
    JSON.stringify({
      seed, corp: corpName, runner: runnerName, board: true, ...corpDecisions, gameWinner: g.state.winner,
      turn: s.turnNumber, clicks: s.corp.clicks, credits: s.corp.credits, score: [s.corp.score, s.runner.score],
      offered: b.offered, offers: b.offers, ice: cardDef(ice).title, remoteTo: b.remote.asNewRemote ? 'new' : b.remote.targetServerId, centralTo: b.central.targetServerId,
      iceOn: { remote: b.remote.asNewRemote ? 0 : s.corp.servers[b.remote.targetServerId!].ice.length, rd: s.corp.servers.rd.ice.length, hq: s.corp.servers.hq.ice.length },
      agendasInHq: s.corp.hq.filter(c => cardDef(c).type_code === 'agenda').length,
      pick: { game: pickOf(actual.get(b), b), ...look },
      remote: cols(remote), central: cols(central), secs: (Date.now() - t0) / 1000,
    })
  );
}
