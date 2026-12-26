/**
 * Measurement only: a search over the Corp's turn now and its next one, from the cards it holds or has installed. The
 * turn now is enumerated (setup moves only), the Runner's turn passes, and beta's own win and score search
 * (src/ai/winNow.ts) is asked at the start of the next turn, without the card drawn there.
 * Nothing hidden is read: R&D is blank and the grip is a guess (guessHidden) all through the search.
 */
import { CardInstance, GameAction, GameState, HIDDEN_CORP, HIDDEN_RUNNER, activePrompt, cardDef, executeAction, findCardAnywhere, getLegalActions, isHidden, isLegalAction, maxHandSize } from '../../src/core';
import type { Agent } from '../../src/ai/agent';
import { agendaCountersOf, clicksGivenOf, installsFromHqOf, placesCountersOf } from '../../src/ai/cards';
import { ownTurnDamage } from '../../src/ai/damageClock';
import { GameRunner } from '../../src/ai/playout';
import { answerPrompt } from '../../src/ai/prompts';
import { key, scoreNowPlan, winFromStartAction, winNowAction } from '../../src/ai/winNow';

export const LIMITS = { nodes: Number(process.env.NODES ?? 2500), ends: Number(process.env.ENDS ?? 500), prompts: 8 };

const typeOf = (c: CardInstance) => cardDef(c).type_code;
export const isAgenda = (c: CardInstance) => typeOf(c) === 'agenda';
const roots = (s: GameState) => Object.values(s.corp.servers).flatMap(v => v.root);
/** A card a score or a kill can be made with. */
const piece = (s: GameState, c: CardInstance): boolean =>
  isAgenda(c) || !!placesCountersOf(c.cardCode) || !!agendaCountersOf(c.cardCode) || clicksGivenOf(c.cardCode) > 0 || installsFromHqOf(c.cardCode) > 0 || ownTurnDamage(s, c.cardCode) > 0;

const blankCorp = (c: CardInstance): CardInstance => ({ instanceId: c.instanceId, cardCode: HIDDEN_CORP, isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] });
const blankRunner = (c: CardInstance): CardInstance => ({ instanceId: c.instanceId, cardCode: HIDDEN_RUNNER, isRezzed: false, advancementCounters: 0, tokens: {}, hostedCardIds: [] });
export const blankRd = (s: GameState): GameState => ({ ...s, corp: { ...s.corp, rd: s.corp.rd.map(c => (isHidden(c) ? c : blankCorp(c))) } });
const sameRd = (a: GameState, b: GameState) => a.corp.rd.length === b.corp.rd.length && a.corp.rd.every((c, i) => c.instanceId === b.corp.rd[i].instanceId);

const cardOf = (s: GameState, a: GameAction) => {
  const id = (a as { cardInstanceId?: string }).cardInstanceId;
  return id ? findCardAnywhere(s, id) : undefined;
};

/** The setup moves worth trying now; no draws, no trashing of its own cards, equal copies once. */
function moves(s: GameState): GameAction[] {
  const prompt = activePrompt(s);
  const seen = new Set<string>();
  const legal = getLegalActions(s, 'corp');
  if (prompt) return legal.slice(0, LIMITS.prompts);
  return legal.filter(a => {
    const c = cardOf(s, a);
    switch (a.type) {
      case 'SCORE_AGENDA':
      case 'GAIN_CREDIT':
        return true;
      case 'PLAY_OPERATION_OR_EVENT':
      case 'USE_ABILITY':
        break;
      case 'ADVANCE_CARD':
        if (!c || !isAgenda(c)) return false;
        break;
      case 'INSTALL_CARD': {
        if (!c || a.trashFirst?.length || (a as { faceUp?: boolean }).faceUp) return false;
        const server = a.targetServerId ? s.corp.servers[a.targetServerId] : undefined;
        if (typeOf(c) === 'ice') {
          // Ice only over a remote that holds an agenda or could take one
          if (!server?.isRemote || server.ice.length > 2) return false;
        } else {
          if (!piece(s, c)) return false;
          if (server && !server.isRemote) return false;
          if (server && server.root.some(r => typeOf(r) !== 'upgrade') && typeOf(c) !== 'upgrade') return false;
        }
        break;
      }
      default:
        return false;
    }
    const k = `${a.type}|${c?.cardCode}|${c?.advancementCounters}|${c && roots(s).includes(c) ? c.instanceId : ''}|${(a as { targetServerId?: string }).targetServerId ?? ''}|${(a as { abilityIndex?: number }).abilityIndex ?? ''}|${(a as { abilityId?: string }).abilityId ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const boardKey = (s: GameState) =>
  `${key(s, true, 'rd')}|${Object.values(s.corp.servers).map(v => `${v.isRemote ? 'r' : v.id}:${v.ice.map(c => c.cardCode).join('.')}:${v.root.map(c => `${c.cardCode}${c.advancementCounters}${c.isRezzed ? 'z' : ''}`).sort().join('.')}`).sort().join('/')}|${s.runner.credits}`;

export interface End { board: GameState; line: GameAction[]; points: number }

/** Every end of the turn the setup moves reach (deduplicated), and whether a limit cut the list. */
export function ends(from: GameState): { ends: End[]; capped: boolean } {
  const start = blankRd(from);
  const out: End[] = [];
  const seen = new Set<string>();
  let nodes = 0;
  // Breadth first by click, so a limit thins every kind of line and not only the last
  let layer: End[] = [{ board: start, line: [], points: 0 }];
  let capped = false;
  while (layer.length) {
    const next: End[] = [];
    for (const e of layer) {
      const s = e.board;
      if (!activePrompt(s) && s.corp.clicks <= 0 && !getLegalActions(s, 'corp').some(a => a.type === 'SCORE_AGENDA')) {
        if (out.length >= LIMITS.ends) { capped = true; continue; }
        out.push(e);
        continue;
      }
      if (nodes >= LIMITS.nodes || e.line.length > 16) { capped = true; continue; }
      const prompt = activePrompt(s);
      const options = prompt?.side === 'runner' ? [answerPrompt(s, 'runner')] : moves(s);
      for (const a of options) {
        nodes++;
        let to: GameState;
        try { to = executeAction(s, a); } catch { continue; }
        if (to.winner === 'corp') continue; // a win now is beta's own search
        if (to.winner || to.activePlayer !== 'corp' || to.activeRun || !sameRd(s, to)) continue;
        const k = boardKey(to);
        if (seen.has(k)) continue;
        seen.add(k);
        next.push({ board: to, line: [...e.line, a], points: to.corp.score - start.corp.score });
      }
    }
    // The boards nearest a score first, should the limit bite
    layer = next.sort((a, b) => near(b.board) - near(a.board));
  }
  return { ends: out, capped };
}
const near = (s: GameState) => s.corp.score * 10 + roots(s).filter(isAgenda).reduce((n, c) => n + 1 + c.advancementCounters, 0) * 2 + s.corp.credits / 10;

/** The Corp's discard to hand size here: cards no score is made of first, then ice. */
function discard(s: GameState): GameAction | undefined {
  const prompt = activePrompt(s);
  if (prompt?.kind !== 'discard' || prompt.side !== 'corp') return undefined;
  const rank = (c: CardInstance) => (isAgenda(c) ? 3 : piece(s, c) ? 2 : typeOf(c) === 'ice' ? 1 : 0);
  const ids = [...s.corp.hq].sort((a, b) => rank(a) - rank(b)).slice(0, prompt.count).map(c => c.instanceId);
  const a: GameAction = { type: 'RESOLVE_PROMPT', player: 'corp', promptId: prompt.id, choice: { kind: 'discard', cardInstanceIds: ids } };
  return isLegalAction(s, a) ? a : undefined;
}
export const idleCorp: Agent = {
  side: 'corp',
  chooseAction: s => {
    if (activePrompt(s)) return discard(s) ?? answerPrompt(s, 'corp');
    const legal = getLegalActions(s, 'corp');
    const of = (t: GameAction['type']) => legal.find(a => a.type === t);
    return of('END_TURN') ?? of('PASS') ?? of('START_TURN') ?? of('GAIN_CREDIT') ?? legal[0];
  },
};
const idleRunner: Agent = {
  side: 'runner',
  chooseAction: s => {
    if (activePrompt(s)) return answerPrompt(s, 'runner');
    const legal = getLegalActions(s, 'runner');
    const of = (t: GameAction['type']) => legal.find(a => a.type === t);
    return of('GAIN_CREDIT') ?? of('END_TURN') ?? of('PASS') ?? of('START_TURN') ?? legal[0];
  },
};

/** Plays from a turn's end to where the Corp's next turn begins (before its draw where the engine stops there), or the game's end. */
export function toNextTurn(board: GameState, runner: Agent, corp: Agent = idleCorp): GameState | null {
  const g = new GameRunner(board, { corp, runner }, true);
  try {
    for (let i = 0; i < 400 && !g.state.winner; i++) {
      if (g.state.turnNumber > board.turnNumber && g.state.activePlayer === 'corp' && !activePrompt(g.state) && !g.state.turnStep) return g.state;
      if (!g.step()) return null;
    }
  } catch { return null; }
  return g.state.winner ? g.state : null;
}

/** toNextTurn against a Runner that only fills its grip and takes credits. */
export function idleTurn(board: GameState): GameState | null {
  const { grip, stack } = board.runner;
  const drawn = Math.min(stack.length, Math.max(0, maxHandSize(board, 'runner') - grip.length));
  return toNextTurn({ ...board, runner: { ...board.runner, grip: [...grip, ...stack.slice(0, drawn)].map(blankRunner), stack: stack.slice(drawn).map(blankRunner) } }, idleRunner);
}

export interface Next { win: boolean; points: number }
/** What the Corp's turn beginning on `start` can win or score from what it knew on `end` (no card drawn since). */
export function next(start: GameState | null, end: GameState): Next {
  if (!start) return { win: false, points: 0 };
  if (start.winner) return { win: start.winner === 'corp', points: 0 };
  const held = new Set(end.corp.hq.map(c => c.instanceId));
  const known = blankRd({ ...start, corp: { ...start.corp, hq: start.corp.hq.filter(c => held.has(c.instanceId)) } });
  if (winFromStartAction(known) ?? winNowAction(known)) return { win: true, points: 0 };
  return { win: false, points: scoreNowPlan(known)?.points ?? 0 };
}
