import { CardInstance, GameAction, GameState, ServerState, activePrompt, cardDef, findCardAnywhere, getCardScript, getLegalActions, isLegalAction } from '../../core';
import { iceScript } from '../../core/engine/ice';
import { BLOCK, accessTrap, iceCost, iceCreditNeed, isTrap, subroutineFacts, tagCost } from '../runs';
import { rezCost } from '../../core/engine/cardEffects';
import { deckCount, rezEffectWorth, rezzedWorth, runTimed } from '../effectValues';
import { CARDS, archivesPayoffOf, rezEffectOf } from '../cards';
import type { StopperCost, StopperEffect, StopperFacts } from '../cards/types';
import { modelRezParts, rezEndPorts, rezReading, runBypassed } from '../rezModel';
import { agendasUnseen, certainWin, reachablePoints, runLoss, stake, stakeServer, stealPrice } from './pools';
import { stealWins } from '../valueModel';
import { serverHold } from './hold';
import { rezMoney } from './rezMoney';
import { digValue, evaluate } from '../evaluate';
import { answerPrompt, simulate } from '../prompts';
import { plan, pricing, valueSet, withPricing } from '../pricing';
import { CARD_PROFILES, ECON_SCALE } from '../cardProfiles';
import { isEconAsset, upgradeValue } from '../cardValues';

const type = (card: CardInstance) => cardDef(card).type_code;
// A subroutine that can end the run, read from its facts (R-C1 S, with the Corp side's OK; the old /end the run/ text
// test, answer-identical on every scripted ice's labels: tests/subroutinePrices.test.ts)
export const labelEndsRun = (label: string) => ((f = subroutineFacts(label)) => !!f.orEndRun || f.does.some(e => e.kind === 'endRun' || e.kind === 'corpMayTrashHqToEndRun'))();
export const hasEndTheRun = (ice: CardInstance) => (iceScript(ice)?.subroutines ?? []).some(s => labelEndsRun(s.label));

/**
 * Step 4 Stage B2 (spec-step4-corp-core.md 1.3, P8): the Corp's counted rez decision during a run, moved here from
 * rezModel.ts unchanged, with its stop count read straight from the hold owner (serverHold 'thisRun', corp/hold.ts;
 * rezModel's stopSpend and stopCost before it are gone). The priced rez (modelRezGain) stays in rezModel.ts as a library.
 */

/**
 * Counted rez (roadmap step 3, spec-step3-rez.md): a rez decision on approached ice by counting, consulted before
 * modelRezGain. 'rez', 'pass', or null (no opinion: modelRezGain decides). The Corp may rez the approached ice in the
 * approach-ice window (rules 6.4.3, 6.9.2b); ice left unrezzed is passed (6.9.2c). Uses the run's real numbers:
 *  - stops: the Runner can't pay through this ice with its credits now (iceCreditNeed, 7.1 aside), counting the rezzed
 *    ice still ahead of it, while that ice alone would not stop it (the rez is what ends the run);
 *  - toll: it can, for credits; free: it passes for no credits (no opinion: the rez costs the Runner nothing), unless
 *    the hold count needs this ice for an agenda in the root (countNeeds: Ballista's "or end the run" is free by the
 *    price rules against a Runner with programs, and the hold walk takes the end, 1.14.5).
 * R2 an agenda in the root and the rez stops the run by the count with the set further in (rezStops): rez. R3 a run
 * on HQ with an agenda in HQ (R3s stops, R3t toll): rez. R4 a run on R&D with no agenda in HQ and agendas left in R&D
 * by the Corp's own deck list minus what it has seen (never the order; R4s, R4t): rez. R5 Archives ice with no agenda in Archives and no Runner card that pays off an
 * Archives run (installed or in its deck list, CardAI archivesPayoff): don't rez. Stacked with corpAI's R6 at 10 games
 * +0.4 ± 0.7 (run 42981640841 vs 42978477338), 130 fewer central points in Corp losses; went broke +3.8 ± 1.2 and stayed
 * broke +2.1 ± 0.9, never recovered flat (292 vs 293): shipped on recovery (AI Coordinator ruling, step3-report.md).
 */
export function countedRez(state: GameState, ice: CardInstance): 'rez' | 'pass' | null {
  const run = state.activeRun;
  if (!run || run.icePosition === null) return null;
  const server = state.corp.servers[run.server];
  if (!server) return null;
  // Match point (spec-match-point-rez.md E1): a rez that stops a game-winning run is made, and a rez that would leave
  // the Corp short of the inner ice that stops it is not, ahead of every other rule
  const atMatch = matchPointRez(state, ice);
  if (atMatch) return atMatch;
  // R5, R3, R4 read the server the run breaches (stakeServer, F169: Maintenance Access's HQ, Eru's and Beatriz's R&D; no
  // breach, none of them); `server` above stays the attacked one, whose ice is approached
  const at = stakeServer(run);
  // R5: Archives ice with no agenda there and no Runner Archives card is not rezzed
  if (at === 'archives' && !archivesWantsIce(state)) return 'pass';
  const up = { ...ice, isRezzed: true };
  const view: GameState = { ...state, corp: { ...state.corp, servers: { ...state.corp.servers, [server.id]: { ...server, ice: server.ice.map(c => (c.instanceId === ice.instanceId ? up : c)) } } } };
  // The run bypasses this ice once rezzed (runBypassed; U7b: rezReading's walk, no unrezzed ice further in): its subroutines
  // never resolve (6.5.8a-b, 6.9.2b). Ice with a rez effect (Ping's tag) or a bypass the walk pays for (F155) goes to modelRez
  const reading = rezReading(state, ice);
  const walked = reading?.bypass;
  // F195 (b): a free bypass whose rez branch ends by the Corp's own stopper (LEO trashes the rezzed bioroid) goes to the priced compare
  if (walked === 'paid' || (walked ? walked === 'free' : runBypassed(view, up))) return walked === 'paid' || reading?.stopper || rezEffectOf(cardDef(ice).code) ? null : 'pass';
  const need = iceCreditNeed(view, up);
  if (need === 0 && !countNeeds(state, ice)) return null;
  // The rezzed ice further in stops the Runner already (the hold owner, nothing more rezzed): this rez adds nothing the
  // run needs. Stage B2 replaced countedRez's own sum over iceCreditNeed (stage-b/b2-rez-log.md section 3)
  if (serverHold(state, run.server, { when: 'thisRun', mustRez: [], further: false }).holds) return null;
  // The one stop count (rezStops), here with no further rezzes: this ice and the rezzed ice further in (R3, R4)
  const stops = rezStops(state, ice, false);
  const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
  // R2: the rez stops a steal from the root on this run, by the count the agenda was committed on: this ice with the set
  // of the ice further in that the Corp can still afford (rez-set build brief; deal 1081 T16, an outer ice that stops
  // only with the inner one)
  if (server.root.some(isAgenda) && rezStops(state, ice, true)) return 'rez';
  const hqAgendas = state.corp.hq.filter(isAgenda).length;
  // R3 (Jeff): a run on HQ with an agenda in it, stop or toll; a toll that spends the money kept for the rest of the
  // Runner's turn is passed (F1, spendsKept)
  if (at === 'hq' && hqAgendas > 0) return stops || !spendsKept(state, ice) ? 'rez' : 'pass';
  // R4 (Jeff): a run on R&D with no agenda in HQ and agendas left in R&D by the deck list, stop or toll (F1 as R3)
  if (at === 'rd' && hqAgendas === 0 && agendasUnseen(state) > 0) return stops || !spendsKept(state, ice) ? 'rez' : 'pass';
  return null;
}

/**
 * Stage D item 3, exploit F1 (item3-rez-money/design-answer.md sections 2 and 6): a toll rez on R3 or R4 (it does not
 * stop the run) is passed when passing keeps the money the rez would spend. Two boards, each counted by rezMoney's keep
 * through the rest of the Runner's turn (restOfTurn: the run over, its clicks left, its credits once it has paid through
 * this run), the run's own server left out: the rez world (this ice rezzed, the Runner paying its toll) and the pass
 * world (this ice left unrezzed). The pass is made only when (1) after the rez the Corp cannot pay the rez world's keep,
 * (2) every server that keep is for can still be held in the pass world (in its byServer) and (3) the Corp can pay the
 * pass world's keep. Otherwise the rez is made as before (a Corp already below the keep, or a server only the toll's
 * cost holds). Asked only at an R3 or R4 toll; the pass world is counted only when (1) holds.
 */
export function spendsKept(state: GameState, ice: CardInstance): boolean {
  const run = state.activeRun;
  const cost = rezCost(state, ice);
  // No run left this turn keeps nothing; a free rez spends nothing
  if (!run || cost <= 0 || state.runner.clicks <= 0) return false;
  const credits = state.corp.credits;
  const keep = (mustRez: string[]) => {
    const toll = serverHold(state, run.server, { when: 'thisRun', mustRez, further: false });
    const runnerCredits = toll.holds ? state.runner.credits : Math.max(0, state.runner.credits - toll.need);
    return rezMoney(state, { restOfTurn: { runnerCredits }, except: run.server });
  };
  const rez = keep([ice.instanceId]);
  if (credits - cost >= rez.keep) return false;
  const pass = keep([]);
  return credits >= pass.keep && Object.keys(rez.byServer).every(id => id in pass.byServer);
}

/**
 * Match point (spec-match-point-rez.md E1): the Runner needs p more agenda points to win (rules 1.7.2a), the run's
 * server can give it p this run (reachablePoints), and rezzing this ice stops the run by the count: with it rezzed,
 * the rezzed ice further in, and some set of the unrezzed ice further in that the Corp can still afford after this rez
 * (it gets each of their windows: 6.4.3, 6.9.2b), the Runner's credits now can't pay through (iceCreditNeed, as
 * countedRez's stop test). Then the rez is made: the other side of it is a chance the game ends now. A rez that only
 * tolls is not a match-point rez (matchPointRez says when it is a pass).
 */
export function matchPoint(state: GameState, ice: CardInstance): boolean {
  return matchPointRez(state, ice) === 'rez';
}

/**
 * The match-point answer at this window. 'rez': rezzing this ice stops the run, and no set without it stops for less
 * (rezStops). 'pass': rezzing it doesn't stop the run, but some affordable set of the ice further in does, and paying
 * for this rez would leave the Corp short of that set (game #51 #219: Paywall for 1 of 4 credits, N-Pot needs 4).
 * null: off match point, or neither (a toll that keeps the inner stop affordable is left to the other rules).
 */
export function matchPointRez(state: GameState, ice: CardInstance): 'rez' | 'pass' | null {
  const run = state.activeRun;
  const server = run ? state.corp.servers[run.server] : undefined;
  if (!run || !server || run.icePosition === null) return null;
  // The run can take the points that win the Runner the game (stealWins, valueModel.ts: rules 1.7.2a, 10.3.1c; F173 B3)
  if (!stealWins(state, reachablePoints(state))) return null;
  const withIt = serverHold(state, run.server, { when: 'thisRun', mustRez: [ice.instanceId], further: true }).rezCost;
  const without = serverHold(state, run.server, { when: 'thisRun', mustRez: [], further: true }).rezCost;
  if (withIt !== Infinity) return without < withIt ? null : 'rez';
  if (without !== Infinity && state.corp.credits - rezCost(state, ice) < without) return 'pass';
  return null;
}

/**
 * Rezzing this approached ice stops the run by the count: with it rezzed, the rezzed ice further in, and some set of the
 * unrezzed ice further in that the Corp can still afford after this rez, the Runner's credits now can't pay through.
 * Ice the run's bypasses skip on that board (bypassesAhead, the approached ice included; 6.5.8a) never resolves, so it
 * is left out of the sum. With further, a set without this ice that the Corp can afford and that stops for less makes
 * this window no opinion: that inner rez happens at its own window (6.9.2b).
 */
export function rezStops(state: GameState, ice: CardInstance, further = true, strict = false): boolean {
  const run = state.activeRun;
  if (!run) return false;
  const withIt = serverHold(state, run.server, { when: 'thisRun', mustRez: [ice.instanceId], further }).rezCost;
  if (withIt === Infinity) return false;
  if (!further) return true;
  const without = serverHold(state, run.server, { when: 'thisRun', mustRez: [], further: true }).rezCost;
  return strict ? without > withIt : without >= withIt;
}

/**
 * The hold count needs this ice for an agenda in the root (rez-set build brief rev 2; red team findings 4 and 5): with it
 * rezzed a set stops the run (rezStops with further), and no set without it stops for the same cost or less (strict: a
 * free ice that adds nothing to the stop is not shown). Where it does, the free gate gives way; R3 and R4 never meet it.
 */
function countNeeds(state: GameState, ice: CardInstance): boolean {
  const server = state.activeRun ? state.corp.servers[state.activeRun.server] : undefined;
  return !!server?.root.some(c => type(c) === 'agenda') && rezStops(state, ice, true, true);
}

/**
 * Archives is worth ice (Jeff, 2026-11-11): it has a stake (an agenda in it, by the stake owner; c0-rulings 16:00Z (4)),
 * or the Runner's deck list has a card that pays off an Archives run (CardAI archivesPayoff).
 */
export function archivesWantsIce(state: GameState): boolean {
  return stake(state, 'archives').points > 0 || deckCount(state, 'runner', c => archivesPayoffOf(c.cardCode)) > 0;
}

/**
 * The Corp's rez window during a run (chooseRez), moved here from corpAI.ts unchanged (Stage B2): the counted rez
 * (countedRez) first, then the priced rez (modelRezParts: rez less pass; a tie at the lost game rezzes, F173 R1), the
 * old importance-scored branch (reached only with plan.modelRez off), upgrades, and the run stoppers. serverImportance
 * and the run-stopper thresholds are debt (docs/ai-priced-quantities.md): replacing a threshold is a rule change, Stage D.
 */
export function decideRez(state: GameState, cards: CardInstance[], synergy: boolean): GameAction | null {
  const run = state.activeRun;
  if (!run) return null;
  // Priced at the server the run will breach (F158, #82: a Maintenance Access run's last window is at Archives, 6.9.4e;
  // stakeServer, F169: Eru's and Beatriz's R&D too). A run that breaches nothing (Burner) stakes nothing: importance 0, no upgrade
  const at = stakeServer(run);
  const server = at ? state.corp.servers[at] : undefined;
  const importance = serverImportance(state, server, synergy);
  let best: { card: CardInstance; score: number } | null = null;
  for (const card of cards) {
    const def = cardDef(card);
    const cost = rezCost(state, card);
    if (!isLegalAction(state, { type: 'REZ_CARD', player: 'corp', cardInstanceId: card.instanceId })) continue;
    // Counted rez (step 3): rez, pass, or no opinion (the value model decides)
    if (def.type_code === 'ice' && synergy && run.phase === 'approach_ice') {
      const call = countedRez(state, card);
      if (call === 'rez') return { type: 'REZ_CARD', player: 'corp', cardInstanceId: card.instanceId };
      if (call === 'pass') continue;
    }
    let score: number;
    if (def.type_code === 'ice' && synergy && plan().modelRez) {
      // plan.modelRez: the rez priced by the value model (rezModel.ts), in credits; rezzed when it gains anything.
      // Lifted onto the old scale's threshold (2) so an upgrade in the same window still compares on its own terms
      const parts = modelRezParts(state, card, synergy);
      const gain = parts ? parts.rez - parts.pass : -Infinity;
      // F173 review R1: where passing reads the lost game (a certain win, gotIn) and the rez reads no better, the rez is
      // made: the credits it costs buy nothing once the Runner has won (rules 1.7.2a, 10.3.1c), so it weakly dominates
      const lost = !!parts && !(gain > 0) && parts.pass <= evaluate({ ...state, winner: 'runner' }, 'corp');
      if (!(gain > 0) && !lost) continue;
      score = lost ? 2 : 2 + gain;
    } else if (def.type_code === 'ice') {
      // Ping tags the Runner when rezzed during a run; ice that ends the run protects best
      const onRez = ECON_SCALE * rezEffectWorth(card, tagCost(state));
      score = importance + (hasEndTheRun(card) ? 1 : 0) + onRez;
      if (state.corp.credits - cost < 2 && importance < 4) score -= 2;
      // plan.rezToll (Jeff, 2026-11-05: the Corp's money goes on ice rezzed in runs): ice the Runner can pay its way
      // through doesn't stop the run, it only takes a toll. Outside a server holding an agenda, paying more to rez it
      // than twice the toll (this run's and about one more) loses money: 27% of the Corp's in-run rez money went there
      if (synergy && importance < 7) {
        const rezzed = { ...card, isRezzed: true };
        const need = iceCreditNeed(state, rezzed);
        if (need > 0 && need < BLOCK && need <= state.runner.credits && 2 * iceCost(state, rezzed) < cost) continue;
      }
    } else if (def.type_code === 'upgrade') {
      // Upgrades: by what they do here (model), up to the 2 an upgrade gives up against ice;
      // one that does nothing in a run waits for the Corp's turn, keeping the money for ice
      const [remote, central] = upgradeValue(card.cardCode, state);
      score = !runTimed(card) || !server ? -1 : importance - 2 + Math.min(2, Math.max(0, server.isRemote ? remote : central));
    } else if (onRezOnly(card)) {
      score = 3; // Spin Doctor (Jeff): the Runner came anyway, so the same 2 cards cost it a run
    } else {
      score = -1; // assets are rezzed on the Corp's own turn
    }
    if (score >= 2 && (!best || score > best.score)) best = { card, score };
  }
  if (best) return { type: 'REZ_CARD', player: 'corp', cardInstanceId: best.card.instanceId };
  return run.phase === 'approach_server' ? runStopper(state, importance, synergy) : null;
}

// The run-stopper thresholds every identity uses (registry debt; rez-build A), moved unchanged in untangle U8
const STOP_IMPORTANCE = 6;
const SELF_TRASH_IMPORTANCE = 7;
type StopperUse = { action: GameAction; stopper: StopperFacts };

/**
 * The run-stopper policy (untangle U8), keyed by the card entry's cost (CardAI.stopper), in today's order: each step takes
 * the first legal use of its cost, in the legal-action order, that fires; a `gated` step and every step after it need
 * STOP_IMPORTANCE. No step for `removeTag` (B-1001 never fires, F111) or `creditsAndHq` (Anoetic Void, a prompt:
 * prompts.ts runAnswer). No card code: a new stopper is a card entry. LEO first (Jeff): worth it when the run would take
 * more than the bioroid it trashes (leoGain above 0; plan.leoValue); a card trashed to end the run (Event Horizon) only
 * for a run that would take an agenda.
 */
export const STOPPER_POLICY: { cost: StopperCost['kind']; gated: boolean; fires: (state: GameState, use: StopperUse, importance: number, synergy: boolean) => boolean }[] = [
  { cost: 'trashBioroid', gated: false, fires: (state, use, _importance, synergy) => leoGain(state, use.action, synergy) > 0 },
  { cost: 'counter', gated: true, fires: (state, use) => counterStopFires(state, use.stopper.effect) },
  { cost: 'trashSelf', gated: true, fires: (_state, use, importance) => importance >= SELF_TRASH_IMPORTANCE && use.stopper.effect.kind === 'endRun' },
];

/** A hosted counter's stop by its effect: an end always; a redirect to Archives unless Archives holds an agenda or the
 * attacked server (not runDestination: a pending redirect would still apply) is Archives; titles with a target. */
function counterStopFires(state: GameState, effect: StopperEffect): boolean {
  if (effect.kind === 'endRun') return true;
  if (effect.kind === 'protectedTitles') return !!perfectRecallTarget(state);
  return effect.to === 'archives' && !state.corp.archives.faceDown.some(c => type(c) === 'agenda') && state.activeRun?.server !== 'archives';
}

/** A run stopper, when the Runner is about to get into something that matters: the legal uses of cards with a stopper
 * entry, by STOPPER_POLICY. */
function runStopper(state: GameState, importance: number, synergy: boolean): GameAction | null {
  const uses = getLegalActions(state, 'corp').flatMap((action): StopperUse[] => {
    const stopper = action.type === 'USE_ABILITY' ? CARDS[findCardAnywhere(state, action.cardInstanceId)?.cardCode ?? '']?.stopper : undefined;
    return stopper ? [{ action, stopper }] : [];
  });
  for (const step of STOPPER_POLICY) {
    if (step.gated && importance < STOP_IMPORTANCE) return null;
    for (const use of uses) if (use.stopper.cost.kind === step.cost && step.fires(state, use, importance, synergy)) return use.action;
  }
  return null;
}

/**
 * LEO against letting the Runner in: the board after trashing the bioroid the AI would pick and
 * ending the run, against the board after the run takes what it would (agendas in the root
 * stolen; HQ and R&D by the odds, runLoss).
 */
function leoGain(state: GameState, action: GameAction, synergy: boolean): number {
  return leoUse(state, action, synergy).gain;
}

/** leoGain and the board LEO leaves (the bioroid trashed, the run ended), the Runner's turn on or the Corp's next (`next`). */
function leoUse(state: GameState, action: GameAction, synergy: boolean): { gain: number; after?: GameState } {
  let after = simulate(state, action);
  for (let i = 0; after && i < 3 && activePrompt(after)?.side === 'corp'; i++) after = simulate(after, answerPrompt(after, 'corp', undefined, synergy));
  if (!after) return { gain: -Infinity };
  // Out of clicks, the Runner can't come back this turn: the Corp moves next (protects or scores the agenda)
  const next = (st: GameState): GameState => (st.runner.clicks > 0 ? st : { ...st, activePlayer: 'corp' });
  const run = state.activeRun!;
  // The server the run breaches (stakeServer, F169); a run that breaches nothing (Burner) takes nothing for LEO to save
  const at = stakeServer(run);
  const server = at ? state.corp.servers[at] : undefined;
  if (!server) return { gain: 0 };
  // F195 (corp-cp-fix rev 1 C1): LEO's end is final only where the Runner can't get back in this turn: no click left, or
  // the server holds for the rest of its turn (serverHold restOfTurn, corp/hold.ts). Otherwise the bioroid is trashed to
  // delay a breach that still comes (xn859 T4: the Runner reruns the opened HQ), and LEO is kept
  if (after.runner.clicks > 0 && !serverHold(after, server.id, { when: 'restOfTurn' }).holds) return { gain: 0 };
  const agendas = server.root.filter(c => type(c) === 'agenda');
  let letIn: number;
  const rootPoints = agendas.reduce((n, a) => n + (cardDef(a).agenda_points ?? 0), 0);
  if (agendas.length > 0 && stealWins(state, rootPoints) && !certainWin(state, server.id, 1)) {
    // F173 (S2): a winning root set the Runner may not be able to steal: its price on the clock (stealPrice), off the
    // board with the agendas gone and the score unchanged
    const gone = structuredClone(state);
    const root = gone.corp.servers[server.id].root;
    for (const a of agendas) root.splice(root.findIndex(c => c.instanceId === a.instanceId), 1);
    gone.activeRun = null;
    letIn = evaluate(next(gone), 'corp') - stealPrice(state, rootPoints);
  } else if (agendas.length > 0) {
    const stolen = structuredClone(state);
    const root = stolen.corp.servers[server.id].root;
    for (const a of agendas) {
      const i = root.findIndex(c => c.instanceId === a.instanceId);
      stolen.runner.scoreArea.push(...root.splice(i, 1));
      stolen.runner.score += cardDef(a).agenda_points ?? 0;
    }
    stolen.activeRun = null;
    // F173 rev 2: a certain winning root set ends the game (10.3.1c): evaluate's sentinel
    if (stealWins(state, rootPoints)) stolen.winner = 'runner';
    letIn = evaluate(next(stolen), 'corp');
  } else letIn = evaluate(state, 'corp') - runLoss(state); // runLoss reads the breached server itself (stakeServer, F169)
  const ended = next(after);
  return { gain: evaluate(ended, 'corp') - letIn, after: ended };
}

/**
 * F195 (corp-cp-fix item 1): the Corp's own stopper on the rez model's end board (rezModel.ts branch, a line that breaches
 * the attacked server), the board at the approach to the server (6.9.4g). STOPPER_POLICY's trashBioroid step there: where
 * a legal LEO use fires (leoGain above 0, its rev 1 C1 gate included), the branch is worth LEO's after-board; else undefined.
 * Read by the rez model through rezEndPorts (registered below: rezModel.ts can't import corp/, the import-cycle rule).
 */
function leoEnd(board: GameState): number | undefined {
  const corp = board.corp;
  const has = (c: CardInstance) => CARDS[c.cardCode]?.stopper?.cost.kind === 'trashBioroid';
  if (!has(corp.identity) && !Object.values(corp.servers).some(v => [...v.root, ...v.ice].some(has))) return undefined;
  for (const action of getLegalActions(board, 'corp')) {
    const card = action.type === 'USE_ABILITY' ? findCardAnywhere(board, action.cardInstanceId) : undefined;
    if (!card || !has(card)) continue;
    const use = leoUse(board, action, true);
    if (use.gain > 0 && use.after) return evaluate(use.after, 'corp');
  }
  return undefined;
}
rezEndPorts.leoEnd = leoEnd;

/** An asset whose whole worth is what it does when rezzed (Spin Doctor), not a money asset that pays out. */
export function onRezOnly(card: CardInstance): boolean {
  return type(card) === 'asset' && !CARD_PROFILES[card.cardCode] && /^When you rez this asset, draw/i.test(cardDef(card).stripped_text ?? '');
}

export function agendaStakes(state: GameState, agenda: CardInstance): number {
  const points = cardDef(agenda).agenda_points ?? 1;
  return points + (stealWins(state, points) ? 3 : 0) + 0.25 * Math.min(agenda.advancementCounters, 4);
}

/**
 * Perfect Recall: the card in HQ to reveal so the Runner can't steal it on
 * this run: on an HQ run the agenda worth most there; on a run where the
 * root holds an agenda, a copy of it in HQ. Undefined: nothing worth it.
 */
export function perfectRecallTarget(state: GameState): string | undefined {
  const run = state.activeRun;
  if (!run || (run.protectedTitles?.length ?? 0) > 0) return undefined;
  const agendas = state.corp.hq.filter(c => type(c) === 'agenda');
  const breached = stakeServer(run); // HQ on a Maintenance Access run (F158), R&D on Eru's and Beatriz's (F169), none on Burner's
  if (!breached) return undefined;
  if (breached === 'hq') return [...agendas].sort((a, b) => (cardDef(b).agenda_points ?? 0) - (cardDef(a).agenda_points ?? 0))[0]?.instanceId;
  const target = state.corp.servers[breached]?.root.find(c => type(c) === 'agenda');
  return target ? agendas.find(c => cardDef(c).title === cardDef(target).title)?.instanceId : undefined;
}

/** How much the Corp cares about keeping the Runner out of this server (for rez decisions). */
function serverImportance(state: GameState, server: ServerState | undefined, aware = false): number {
  if (!server) return 0;
  const agenda = server.root.find(c => type(c) === 'agenda');
  if (agenda) return aware ? 7 + 1.5 * agendaStakes(state, agenda) : 10;
  if (server.id === 'hq') {
    const inHq = state.corp.hq.filter(c => type(c) === 'agenda');
    return 3 + (aware ? inHq.reduce((n, a) => n + agendaStakes(state, a), 0) : inHq.length * 2);
  }
  if (server.id === 'rd') return 4;
  if (server.id === 'archives') return state.corp.archives.faceDown.some(c => type(c) === 'agenda') ? 6 : 0.5;
  if (server.root.some(c => c.advancementCounters > 0)) return 1; // a trap: let them in
  if (server.root.some(c => c.isRezzed && isEconAsset(c.cardCode))) return 3;
  return server.root.length > 0 ? 2 : 0.5;
}

// ------------------------------------------------------------- Stage C5: a root card's rez on the Corp's own turn
// Moved from corpAI.ts (rezTimingBlocked, the structural half of rezValue, idleUpgrade, rezToUse, clickOnly,
// turnStartOnly) for corp/candidates.ts. The ranking's numbers for the rez's worth (econ + 1, ECON_SCALE times
// rezzedWorth) are gone: the candidate's play value (evaluate after the rez, less before) orders it.

/**
 * plan.clearinghouseRez (Phase 2 O4c): only access traps skip the rez on the Corp's turn; a Hostile asset that fires on
 * the Corp's own turn is inactive until rezzed (rule 8.5.2) and is rezzed in the window before the turn begins (5.6.1b-d).
 */
const springsOnAccess = (code: string): boolean => (plan().clearinghouseRez ? accessTrap(code) : isTrap(code));

/** A Corp asset that pays when the Corp's turn begins, with nothing at the end of the turn before it (plan.turnStartRez). */
export const turnStartOnly = (card: CardInstance): boolean => {
  const triggers = getCardScript(card.cardCode)?.triggers;
  return type(card) === 'asset' && !!triggers?.turn_begins && !triggers.discard_phase_ends;
};

/**
 * Clicks a click-only asset's ability takes (Humanoid Resources): an asset that does nothing on its own but through
 * a click ability, with nothing on rez, at the turn's start or while it sits rezzed. 0 for anything else.
 */
export function clickOnly(card: CardInstance): number {
  const def = cardDef(card);
  if (def.type_code !== 'asset') return 0;
  const text = def.stripped_text ?? '';
  const ability = /^((?:click,? ?)+)/i.exec(text);
  if (!ability || /when you rez|when your turn begins|whenever|each turn|while/i.test(text)) return 0;
  return (ability[1].match(/click/gi) ?? []).length;
}

/** Rez windows for a card in a server's root on the Corp's own turn: true while now is not its time (timing, not worth). */
export function rezTimingBlocked(state: GameState, card: CardInstance): boolean {
  const corp = state.corp;
  const start = state.turnStep?.kind === 'corp_turn_start';
  // A money asset that pays when the Corp's turn begins is rezzed in the window just before then (rules 5.6.1b-d):
  // it pays at once, and the Runner gets no turn to trash it full (plan.assetRezTiming)
  if (CARD_PROFILES[card.cardCode]?.every === 'turn' && !start) return true;
  // The same for any asset whose payoff is "when your turn begins" (plan.turnStartRez)
  if (turnStartOnly(card) && !start) return true;
  // (Jeff) Spin Doctor: left unrezzed it may draw a run; rezzed in the action phase only when the cards are needed now
  if (onRezOnly(card) && !start && corp.hq.length > 1 && digValue(state, 'corp') <= 0) return true;
  // (Jeff's bug report, 2026-10-31; plan.rezWhenUsed) a click-only asset is rezzed in the paid ability window just
  // before the action that uses it (rule 5.6.2a)
  if (clickOnly(card) && corp.clicks < clickOnly(card)) return true;
  // plan.clickMoneyRez (Jeff, 2026-11-04): money taken with a click is rezzed when a click is left to take it, or in the
  // window just before the turn begins
  if (CARD_PROFILES[card.cardCode]?.every === 'click' && corp.clicks < 1 && !start) return true;
  return false;
}

/**
 * Whether a root card may be rezzed now on the Corp's own turn (its worth is the candidate's play value): not outside
 * its window (rezTimingBlocked); a click-only asset only when using it is then the Corp's next move (plan.rezToUse,
 * `next` is the first candidate after the rez); never an agenda or an access trap (it waits for the access), a card
 * timed to a run (runTimed: rezzed when the Runner comes, decideRez); an upgrade in a remote with no agenda only while
 * the rez leaves keep (Jeff: set up in advance, never out of the ice's rez money; the ranking's rezReserve, now keep).
 */
export function rezAllowed(state: GameState, card: CardInstance, keep: number, next: (after: GameState) => GameAction | undefined): boolean {
  if (rezTimingBlocked(state, card)) return false;
  if (clickOnly(card)) return rezToUse(state, card, next);
  if (isEconAsset(card.cardCode)) return true;
  if (type(card) === 'agenda' || springsOnAccess(card.cardCode) || runTimed(card)) return false;
  if (type(card) === 'upgrade') {
    const server = Object.values(state.corp.servers).find(s => s.root.some(c => c.instanceId === card.instanceId));
    if (server?.isRemote && !server.root.some(c => type(c) === 'agenda') && state.corp.credits - rezCost(state, card) < keep) return false;
  }
  // Worth once rezzed, less the rez cost, above zero (the ranking's rezValue test, carried here: c0-rulings 16:00Z (3));
  // Clearinghouse with no counters has nothing to fire
  return rezzedWorth(state, card, rezCost(state, card)) > 0;
}

/** Rezzing a click-only asset (plan.rezToUse): only when its ability is then the Corp's next move. */
function rezToUse(state: GameState, card: CardInstance, next: (after: GameState) => GameAction | undefined): boolean {
  // Assets whose rez-to-use is being judged further up (pricing context): no nested rez-to-use inside
  const rezzingToUse = pricing().rezzingToUse;
  if (state.turnStep?.kind === 'corp_turn_start' || rezzingToUse.size > 0) return false;
  const after = simulate(state, { type: 'REZ_CARD', player: 'corp', cardInstanceId: card.instanceId });
  if (!after) return false;
  // A frame with the asset in the set (B1b: a frame's set is a value, never changed in place)
  const best = withPricing({ rezzingToUse: valueSet([...rezzingToUse, card.instanceId]) }, () => next(after));
  return !!best && best.type === 'USE_ABILITY' && best.cardInstanceId === card.instanceId;
}
