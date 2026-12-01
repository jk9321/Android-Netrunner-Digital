import { GameAction, GameState, activePrompt, cardDef, executeAction, findCardAnywhere, getLegalActions } from '../core';
import { answerPrompt } from './prompts';
import { cardSynergy } from './synergyTags';
import { knownIncome } from './nextTurnMoney';
import { scoreNowPlan } from './winNow';
import { tally } from './diagnostics';
import { noteSwallowed } from './stepCounts';

/**
 * Money step 5a, M1 (spec-money-generation.md; M0: econ operations sat playable in HQ 5.34 op-turns a game). The
 * counted pick for an econ operation that nets credits (rule 5.2.6: playing an operation is a Corp action, a click).
 * Nets: the Corp's credits after the play, its prompts answered as the Corp answers them, plus the known turn-start
 * income (corp/lines knownIncome), against the same before (1.10); an operation that also costs a card from HQ is left to
 * the Corp's own pick. Measured and not kept: econ abilities the same way
 * (never fired: the Corp never clicks for a credit while one is legal, run 43168471217), the operation ordered around
 * the Corp's own pick (-1.8 ± 2.1, run 43175743297), and only in place of a click for a credit or a draw (+0.9 ± 1.5,
 * run 43175972281).
 */

const worth = (s: GameState) => s.corp.credits + knownIncome(s);

/** The state after the action with its prompts answered as the Corp would answer them, or null when it does not settle on this Corp turn. */
function played(s: GameState, a: GameAction): GameState | null {
  try {
    let n = executeAction(s, a);
    for (let i = 0; i < 20 && activePrompt(n); i++) n = executeAction(n, answerPrompt(n, activePrompt(n)!.side, undefined, true));
    return activePrompt(n) || n.activePlayer !== 'corp' || n.turnNumber !== s.turnNumber || n.activeRun ? null : n;
  } catch (e) {
    noteSwallowed(e, 'incomeLine');
    return null;
  }
}

interface Option { action: GameAction; after: GameState; net: number }

/** A card rezzed before is installed and unrezzed after. */
function derezzed(before: GameState, after: GameState): boolean {
  const rezzed = new Set(Object.values(before.corp.servers).flatMap(v => [...v.root, ...v.ice]).filter(c => c.isRezzed).map(c => c.instanceId));
  return Object.values(after.corp.servers).some(v => [...v.root, ...v.ice].some(c => rezzed.has(c.instanceId) && !c.isRezzed));
}

/** Each legal econ operation with what it nets this turn (credits plus known turn-start income). */
function options(state: GameState, legal: GameAction[]): Option[] {
  const out: Option[] = [];
  const before = worth(state);
  for (const a of legal) {
    if (a.type !== 'PLAY_OPERATION_OR_EVENT') continue;
    const card = state.corp.hq.find(c => c.instanceId === a.cardInstanceId);
    if (!card || !((cardSynergy(cardDef(card)).gives?.econ ?? 0) > 0)) continue;
    const after = played(state, a);
    if (!after) continue;
    // A play that also pays with something credits do not count is not money alone, so the Corp's own pick decides it:
    // a card from HQ (Hansei Review), a rezzed card derezzed (rule 8.1.3: turned facedown, its rez cost paid again to
    // use it, 8.1.2), or bad publicity taken (rule 10.6: credits for the Runner during its runs)
    if (state.corp.hq.some(c => c.instanceId !== card.instanceId && !after.corp.hq.some(x => x.instanceId === c.instanceId))) continue;
    if (derezzed(state, after) || after.corp.badPublicity > state.corp.badPublicity) continue;
    const net = worth(after) - before;
    if (net > 0) out.push({ action: a, after, net });
  }
  return out;
}

/** The action installs an agenda or advances an installed agenda (rule 1.17.3a: an agenda is scored once its advancement counters meet its requirement). */
export function agendaStep(state: GameState, a: GameAction): boolean {
  if (a.type !== 'INSTALL_CARD' && a.type !== 'ADVANCE_CARD') return false;
  const card = a.type === 'INSTALL_CARD' ? state.corp.hq.find(c => c.instanceId === a.cardInstanceId) : findCardAnywhere(state, a.cardInstanceId);
  return !!card && cardDef(card).type_code === 'agenda';
}

/**
 * Untangle U-M E1 (tracker F156; red team findings 8, 9; rule 8.5.6a): the action protects an installed agenda: it
 * installs a card on, rezzes a card in, or advances ice of a remote whose root holds an agenda (any turn's).
 */
export function protectsAgenda(state: GameState, a: GameAction): boolean {
  const server = (id: string | undefined) => Object.values(state.corp.servers).find(v => v.isRemote && (v.id === id || [...v.ice, ...v.root].some(c => c.instanceId === id)));
  const target =
    a.type === 'INSTALL_CARD' ? (a.asNewRemote ? undefined : server(a.targetServerId)) : a.type === 'REZ_CARD' ? server(a.cardInstanceId) : a.type === 'ADVANCE_CARD' ? server(a.cardInstanceId) : undefined;
  if (!target?.root.some(c => cardDef(c).type_code === 'agenda')) return false;
  return a.type !== 'ADVANCE_CARD' || target.ice.some(c => c.instanceId === a.cardInstanceId);
}

/**
 * M1: the econ operation to play now, or null. Several: the one whose gain makes another of them, or a
 * score this turn (winNow scoreNowPlan), affordable first; otherwise the largest net gain.
 */
export function moneyPick(state: GameState, own?: GameAction | null): GameAction | null {
  if (state.activePlayer !== 'corp' || activePrompt(state) || state.activeRun || state.corp.clicks <= 0) return null;
  // The Corp's own pick moves an agenda toward a score (installs or advances one): that click belongs to the agenda's
  // line, not to money (bug report #15: Hedge Fund and Greasing the Palm took the clicks that move Offworld Office out of HQ)
  if (own && agendaStep(state, own)) return null;
  // Untangle U-M E1: nor the click that protects an installed agenda (ice or a card on its server, a rez there, an ice advance)
  if (own && protectsAgenda(state, own)) return null;
  const ops = options(state, getLegalActions(state, 'corp'));
  if (!ops.length) return null;
  const enables = (o: Option): boolean => {
    if (ops.length < 2) return false;
    const was = new Set(ops.map(x => (x.action as { cardInstanceId: string }).cardInstanceId));
    // Only cards that were in HQ before the play: one the play drew is the real top of R&D, which the Corp does not know
    // ahead (plan.hiddenDraws)
    const held = new Set(state.corp.hq.map(c => c.instanceId));
    const now = options(o.after, getLegalActions(o.after, 'corp')).map(x => (x.action as { cardInstanceId: string }).cardInstanceId).filter(id => held.has(id));
    // Hidden information (rules 10.2.2a): the cards the play drew are the real top of R&D, so the score check runs
    // without them in HQ (the Corp could not have counted on them before the play)
    const blind = { ...o.after, corp: { ...o.after.corp, hq: o.after.corp.hq.filter(c => held.has(c.instanceId)) } };
    return now.some(id => !was.has(id)) || !!scoreNowPlan(blind);
  };
  const ranked = ops.map(o => ({ o, first: enables(o) })).sort((a, b) => Number(b.first) - Number(a.first) || b.o.net - a.o.net);
  tally('money', 'ops');
  return ranked[0].o.action;
}
