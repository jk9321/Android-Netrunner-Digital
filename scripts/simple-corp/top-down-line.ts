/**
 * Top-Down Solutions line, step 2 (short-list/f372-wide-lists/top-down-line.md): each board of top-down-boards.json
 * played to the end in four arms, the hidden cards (R&D's order, so the Corp's draws, and the Runner's) dealt again per
 * sample (runnerReply.ts guessHidden), the same deals for all arms. Measurement only, no src change: the arms are
 * wrappers around today's Corp.
 *   A  this click a credit, then today's Corp
 *   B  this click Top-Down Solutions, then today's Corp
 *   C  Top-Down, then on this Corp turn and the next: Top-Down's own install question is answered by the install rule
 *      below (topDownAnswer), and wherever today's Corp clicks for a credit in its main phase, a legal install that costs
 *      0 comes first: an asset into an iced remote with an empty root, else a first ice in front of
 *      a remote holding a bare asset, else an asset or a first ice on a new remote. Agendas are not part of the rule.
 *   D  a credit, then the same install rule as C
 * Every sample starts from today's Corp as it stood at the board in the recorded game (warmBoard: the plan it made
 * earlier in that turn), since a fresh Corp picks another move than the recorded credit on 21 of the 120 boards.
 * One work item = one sample deal of one board in one arm; SHARD gives each piece a run of neighbouring items. One JSON
 * line an item.
 *
 *   ARGS='boards=scripts/simple-corp/top-down-boards.json samples=0-1' SHARD=0/256 bun scripts/simple-corp/top-down-line.ts
 *   (arms=A,C to play some arms only). TRACE=1 prints the Corp's moves of the board's turn and its next turn.
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, actingSide, availableCredits, cardDef, executeAction, getLegalActions, isLegalAction, rezCostOf } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { guessHidden } from '../../src/ai/runnerReply';
import { SimpleCorpAI } from '../../src/ai/simpleCorp';
import { aiCacheClears } from '../cache-clears';
import { boardAt, corpMain, topDownPlay } from './top-down-boards';

type Arm = 'A' | 'B' | 'C' | 'D';
const ARMS: Arm[] = ['A', 'B', 'C', 'D'];
const ARGS = process.env.ARGS ?? '';
const arg = (k: string) => ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1];
const K = 8;
const TRACE = !!process.env.TRACE && process.env.TRACE !== '0';
type Board = { id: string; seed: number; corp: string; runner: string; at: number; moves: GameAction[] };

type Install = Extract<GameAction, { type: 'INSTALL_CARD' }>;
const typeOf = (s: GameState, id: string) => {
  const c = s.corp.hq.find(x => x.instanceId === id);
  return c ? cardDef(c).type_code : undefined;
};
const remotes = (s: GameState) => Object.values(s.corp.servers).filter(v => v.isRemote);
/** The install rule's pick: a legal install that costs 0, in the plan's order, or none. */
export function freeInstall(s: GameState): Install | undefined {
  const installs = getLegalActions(s, 'corp').filter((a): a is Install => a.type === 'INSTALL_CARD' && !a.faceUp && !a.trashFirst?.length && s.corp.hq.some(c => c.instanceId === a.cardInstanceId));
  const to = (a: Install) => (a.targetServerId ? s.corp.servers[a.targetServerId] : undefined);
  const isAssetRoot = (a: Install) => typeOf(s, a.cardInstanceId) === 'asset';
  const isIce = (a: Install) => typeOf(s, a.cardInstanceId) === 'ice';
  const bareAsset = (id?: string) => {
    const v = id ? s.corp.servers[id] : undefined;
    return !!v && v.isRemote && !v.ice.length && v.root.length > 0 && v.root.some(c => cardDef(c).type_code === 'asset') && !v.root.some(c => cardDef(c).type_code === 'agenda');
  };
  return (
    installs.find(a => isAssetRoot(a) && !a.asNewRemote && to(a)?.isRemote && to(a)!.ice.length > 0 && to(a)!.root.length === 0) ??
    installs.find(a => isIce(a) && !a.asNewRemote && bareAsset(a.targetServerId)) ??
    installs.find(a => (isAssetRoot(a) || isIce(a)) && !!a.asNewRemote)
  );
}

/** The Corp's own memory of its turn (the planner's remembered line, the free-action count), copied into each sample. */
type CorpMemory = { planMemory: unknown; freeKey: string; freeCount: number };
const memoryOf = (c: SimpleCorpAI) => c as unknown as CorpMemory;
/**
 * The board with today's Corp as it stood there in the recorded game: a fresh Corp asked every Corp decision of the
 * board's turn before it (the recorded move is still the one played), so it holds the plan it made earlier in the turn.
 * `differ`: decisions where the asked Corp picked another move than the recorded one.
 */
export function warmBoard(b: Board): { state: GameState; memory: CorpMemory; differ: number } {
  const T = boardAt(b, b.at).turnNumber;
  // t0: the first position of the Corp's turn T (the board itself when it is that turn's first decision)
  let s = boardAt(b, 0);
  let t0 = 0;
  while (t0 < b.at && !(s.activePlayer === 'corp' && s.turnNumber === T)) s = executeAction(s, b.moves[t0++]);
  const corp = new SimpleCorpAI();
  let differ = 0;
  for (let i = t0; i < b.at; i++) {
    if (actingSide(s) === 'corp') {
      for (const clear of Object.values(aiCacheClears)) clear();
      if (JSON.stringify(corp.chooseAction(s)) !== JSON.stringify(b.moves[i])) differ++;
    }
    s = executeAction(s, b.moves[i]);
  }
  return { state: s, memory: structuredClone({ ...memoryOf(corp) }) as CorpMemory, differ };
}

/**
 * Arm C's answer to Top-Down Solutions' own "install up to 2 cards from HQ" question, by the install rule's order over
 * the cards it offers: an asset into an iced remote with an empty root, else a first ice in front of a remote holding a
 * bare asset, else an asset or a first ice on a new remote (all install for 0). `plan` carries the picked card's server
 * from the card question to the server question. Undefined: not that question, or no card fits (today's Corp answers).
 */
function topDownAnswer(s: GameState, plan: { card?: string; target?: string }): GameAction | undefined {
  const p = s.pendingPrompts[0];
  if (!p || p.side !== 'corp' || !p.message?.startsWith('Top-Down Solutions: you may install')) {
    if (p?.kind === 'effect_choice' && plan.card && (p.source?.data as { cardId?: string } | undefined)?.cardId === plan.card) {
      const pick = getLegalActions(s, 'corp').find(a => a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' && a.choice.optionId === plan.target);
      plan.card = undefined;
      return pick;
    }
    return undefined;
  }
  const offered = new Set((p as { candidateIds?: string[] }).candidateIds ?? []);
  const cards = s.corp.hq.filter(c => offered.has(c.instanceId));
  const rs = remotes(s);
  const icedEmpty = rs.find(v => v.ice.length > 0 && v.root.length === 0);
  const bareAsset = rs.find(v => !v.ice.length && v.root.some(c => cardDef(c).type_code === 'asset') && !v.root.some(c => cardDef(c).type_code === 'agenda'));
  const asset = cards.find(c => cardDef(c).type_code === 'asset');
  const ice = cards.find(c => cardDef(c).type_code === 'ice');
  const pick =
    (asset && icedEmpty && { card: asset.instanceId, target: icedEmpty.id }) ||
    (ice && bareAsset && { card: ice.instanceId, target: bareAsset.id }) ||
    ((asset ?? ice) && { card: (asset ?? ice)!.instanceId, target: 'new' });
  if (!pick) return undefined;
  const answer = getLegalActions(s, 'corp').find(a => a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' && a.choice.cardInstanceIds.length === 1 && a.choice.cardInstanceIds[0] === pick.card);
  if (answer) Object.assign(plan, pick);
  return answer;
}

/** Trace only: each remote as id (ice count) root titles. */
const remotesLine = (s: GameState) => remotes(s).map(v => `${v.id}(${v.ice.length} ice)[${v.root.map(c => cardDef(c).title).join(',')}]`).join(' ');

const credit = (s: GameState) => getLegalActions(s, 'corp').find(a => a.type === 'GAIN_CREDIT');
const fullRemotes = (s: GameState) => remotes(s).filter(v => v.root.length > 0 && v.ice.length > 0).length;
const installedCount = (s: GameState) => Object.values(s.corp.servers).reduce((n, v) => n + v.ice.length + v.root.length, 0);
const bucket = (server: string | undefined) => (!server ? 'other' : server.startsWith('remote') ? 'remote' : server);
function describe(s: GameState, a: GameAction): string {
  if (a.type === 'RESOLVE_PROMPT') return `RESOLVE_PROMPT ${s.pendingPrompts[0]?.message?.slice(0, 60) ?? ''} -> ${JSON.stringify(a).slice(0, 160)}`;
  const id = (a as { cardInstanceId?: string }).cardInstanceId;
  const c = id ? [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])].find(x => x.instanceId === id) : undefined;
  const where = a.type === 'INSTALL_CARD' ? (a.asNewRemote ? ' -> new remote' : ` -> ${a.targetServerId}`) : '';
  return `${a.type}${c ? ' ' + cardDef(c).title : ''}${where}`;
}

/** Assets and ice: the kinds the install rule puts down, each installable for 0 (an ice on a new remote). */
const isFreeKind = (c: GameState['corp']['hq'][number]) => ['asset', 'ice'].includes(cardDef(c).type_code);
const HAND_LIMIT = 'maximum hand size';
function countPlay(s: GameState, a: GameAction, plays: Record<string, number>) {
  if (a.player !== 'corp') return;
  const inHq = (id: string) => s.corp.hq.find(c => c.instanceId === id);
  if (a.type === 'PLAY_OPERATION_OR_EVENT') {
    const t = inHq(a.cardInstanceId) && cardDef(inHq(a.cardInstanceId)!).title;
    if (t === 'Top-Down Solutions') plays.topDown++;
    if (t === 'Fully Operational') plays.fullyOperational++;
    if (t === 'Flood the Market') plays.floodTheMarket++;
  }
  if (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'discard' && s.pendingPrompts[0]?.message?.includes(HAND_LIMIT)) {
    for (const c of a.choice.cardInstanceIds.map(inHq).filter(x => !!x)) {
      plays.handDiscards++;
      if (isFreeKind(c)) plays.freeDiscards++;
      if (cardDef(c).type_code === 'agenda') plays.agendaDiscards++;
      if (cardDef(c).title === 'Top-Down Solutions') plays.topDownDiscards++;
    }
  }
}

/** One sample of one arm to the end of the game. */
function playOut(start: GameState, memory: CorpMemory, arm: Arm, trace: boolean) {
  for (const clear of Object.values(aiCacheClears)) clear();
  const T = start.turnNumber;
  const pointsAt0 = start.runner.score;
  const corp = new SimpleCorpAI();
  Object.assign(corp, structuredClone(memory));
  const own = corp.chooseAction.bind(corp);
  let first = true;
  let ruled = 0;
  // A and D: today's Corp makes the first move itself (so its remembered plan moves on as in the recorded game); the
  // credit is forced only if it picks anything else, and `agreed` says which
  let agreed = 1;
  const topDown: { card?: string; target?: string } = {};
  corp.chooseAction = s => {
    if (first) {
      first = false;
      let a = arm === 'A' || arm === 'D' ? own(s) : topDownPlay(s);
      if ((arm === 'A' || arm === 'D') && a?.type !== 'GAIN_CREDIT') {
        agreed = 0;
        a = credit(s);
      }
      if (!a || !isLegalAction(s, a)) throw new Error(`arm ${arm}: the first move is not legal on the dealt board`);
      return a;
    }
    if (arm === 'C' && (s.turnNumber === T || s.turnNumber === T + 1)) {
      const t = topDownAnswer(s, topDown);
      if (t) {
        if (trace) console.error(`  [${arm} T${s.turnNumber} c${s.corp.clicks} $${s.corp.credits}] (rule) Top-Down's install question answered by the install rule; remotes ${remotesLine(s)}`);
        return t;
      }
    }
    const a = own(s);
    if ((arm === 'C' || arm === 'D') && a.type === 'GAIN_CREDIT' && corpMain(s) && (s.turnNumber === T || s.turnNumber === T + 1)) {
      const f = freeInstall(s);
      if (f) {
        ruled++;
        if (trace) console.error(`  [${arm} T${s.turnNumber} c${s.corp.clicks} $${s.corp.credits}] (rule) today's credit click becomes the free install below; remotes ${remotesLine(s)}`);
        return f;
      }
      if (trace) console.error(`  [${arm} T${s.turnNumber} c${s.corp.clicks} $${s.corp.credits}] (rule) no free install: HQ ${s.corp.hq.map(c => cardDef(c).title).join(', ')}`);
    }
    return a;
  };
  const g = new GameRunner(start, { corp, runner: createAgent('runner', 'normal') });
  const stolen: Record<string, number> = { hq: 0, rd: 0, archives: 0, remote: 0, other: 0 };
  let threeOn: { credits: number; stolen: number; fullRemotes: number; freeInHq: number } | null = null;
  // The bar's play counts, Corp moves from the board to the end of the game
  const plays = { topDown: 0, fullyOperational: 0, floodTheMarket: 0, handDiscards: 0, freeDiscards: 0, agendaDiscards: 0, topDownDiscards: 0 };
  let installedTurnT = 0;
  const installed0 = installedCount(start);
  // Going broke (read beside the win result): the Corp's credits at the start of its turns T+1 to T+4, and each Runner
  // approach to unrezzed ice the Corp could not pay to rez (from the board to the end; `early`: Runner turns T to T+2)
  const turnStarts: number[] = [];
  const unpaid = { approaches: 0, unpaid: 0, early: 0, earlyApproaches: 0 };
  const approached = new Set<string>();
  for (let i = 0; i < 8000 && !g.state.winner; i++) {
    const s = g.state;
    if (!threeOn && s.activePlayer === 'corp' && s.turnNumber === T + 3) threeOn = { credits: s.corp.credits, stolen: s.runner.score - pointsAt0, fullRemotes: fullRemotes(s), freeInHq: s.corp.hq.filter(isFreeKind).length };
    if (s.activePlayer === 'corp' && s.turnNumber > T && s.turnNumber <= T + 4 && turnStarts.length < s.turnNumber - T) turnStarts.push(s.corp.credits);
    const run = s.activeRun;
    if (run?.phase === 'approach_ice' && run.icePosition !== null && !run.positionEmpty) {
      const ice = s.corp.servers[run.server]?.ice[run.icePosition];
      const key = `${s.turnNumber}|${s.runsThisTurn.length}|${run.server}|${run.icePosition}`;
      if (ice && !ice.isRezzed && !approached.has(key)) {
        approached.add(key);
        const early = s.turnNumber <= T + 2;
        unpaid.approaches++;
        if (early) unpaid.earlyApproaches++;
        if (rezCostOf(s, ice) > availableCredits(s, 'corp', { kind: 'rez', card: ice })) {
          unpaid.unpaid++;
          if (early) unpaid.early++;
        }
      }
    }
    const server = s.activeRun?.server;
    const before = s.runner.score;
    if (!g.step()) break;
    if (trace && g.last!.player === 'corp' && s.activePlayer === 'corp' && s.turnNumber <= T + 1) console.error(`  [${arm} T${s.turnNumber} c${s.corp.clicks} $${s.corp.credits}] ${describe(s, g.last!)}`);
    if (s.activePlayer === 'corp' && s.turnNumber === T && g.state.activePlayer === 'runner' && !installedTurnT) installedTurnT = installedCount(g.state) - installed0;
    if (g.state.runner.score > before) stolen[bucket(server)] += g.state.runner.score - before;
    countPlay(s, g.last!, plays);
  }
  return { agreed, win: g.state.winner === 'corp' ? 1 : 0, points: g.state.corp.score - g.state.runner.score, stolen, threeOn, ruled, installedTurnT, plays, turnStarts, unpaid };
}

if (import.meta.main) {
  const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
  const boards = JSON.parse(readFileSync(arg('boards')!, 'utf8')) as Board[];
  const only = arg('arms')?.split(',') as Arm[] | undefined;
  // samples=a-b (default 0-7): which of the 8 sample deals; a run can play some of them and another run the rest
  const [k0, k1] = (arg('samples') ?? `0-${K - 1}`).split('-').map(Number);
  const ks = Array.from({ length: k1 - k0 + 1 }, (_, i) => k0 + i);
  // One work item = one sample deal of one board in one arm; a piece takes a run of neighbouring items, so a board is
  // warmed once a piece
  const items = boards.flatMap(b => (only ?? ARMS).flatMap(arm => ks.map(k => ({ b, arm, k }))));
  const from = Math.floor((items.length * shard) / shards);
  const to = Math.floor((items.length * (shard + 1)) / shards);
  let warm: { id: string; board: ReturnType<typeof warmBoard> } | undefined;
  for (const { b, arm, k } of items.slice(from, to)) {
    const t0 = Date.now();
    if (warm?.id !== b.id) warm = { id: b.id, board: warmBoard(b) };
    const { state: s, memory, differ } = warm.board;
    if (!corpMain(s) || !topDownPlay(s) || !credit(s)) throw new Error(`board ${b.id}: not a board of the rule`);
    if (TRACE) console.error(`board ${b.id} arm ${arm} sample ${k}`);
    const r = playOut(guessHidden(s, k), memory, arm, TRACE);
    console.log(JSON.stringify({ id: b.id, seed: b.seed, corp: b.corp, runner: b.runner, arm, k, differ, turn: s.turnNumber, credits: s.corp.credits, clicks: s.corp.clicks, ...r, secs: (Date.now() - t0) / 1000 }));
  }
}
