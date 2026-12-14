import { CardInstance, GameAction, GameState, ServerState, activePrompt, cardDef, copyBoard, findCardAnywhere, getCardScript, getLegalActions, isLegalAction } from '../../core';
import { accessTrap, asRezzed, iceCreditNeed, isTrap } from '../runs';
import { rezCost, sameNameUniques } from '../../core/engine/cardEffects';
import { RunFlag, runFlagOf } from '../../core/engine/flags';
import { deckCount, rezzedWorth, rootSlot, runTimed } from '../effectValues';
import { CARDS, archivesPayoffOf, rezEffectOf, stolenPointsOf, turnStartPlacesOf } from '../cards';
import type { StopperCost, StopperEffect, StopperFacts } from '../cards/types';
import { modelRezParts, rezEndPorts, rezReading, runBypassed } from '../rezModel';
import { agendasUnseen, certainWin, reachablePoints, runLoss, stake, stakeServer, stealPrice } from './pools';
import { stealWins } from '../valueModel';
import { serverHold } from './hold';
import { serverStoppers } from '../walk/stoppers';
import { K } from '../params';
import { rezMoney } from './rezMoney';
import { digValue, evaluate } from '../evaluate';
import { answerPrompt, simulate } from '../prompts';
import { P, plan } from '../pricing';
import { CARD_PROFILES } from '../cardProfiles';
import { isEconAsset, upgradeValue } from '../cardValues';

const type = (card: CardInstance) => cardDef(card).type_code;

/**
 * The Corp's counted rez decision during a run, its stop count read straight from the hold owner (serverHold 'thisRun',
 * corp/hold.ts). The priced rez (modelRezGain) stays in rezModel.ts as a library.
 */

/**
 * Counted rez: a rez decision on approached ice by counting, consulted before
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
 * Archives run (installed or in its deck list, CardAI archivesPayoff): don't rez.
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
  const up = asRezzed(state, ice);
  const view: GameState = { ...state, corp: { ...state.corp, servers: { ...state.corp.servers, [server.id]: { ...server, ice: server.ice.map(c => (c.instanceId === ice.instanceId ? up : c)) } } } };
  // The run bypasses this ice once rezzed (runBypassed; rezReading's walk, no unrezzed ice further in): its subroutines
  // never resolve (6.5.8a-b, 6.9.2b). Ice with a rez effect (Ping's tag) or a bypass the walk pays for (F155) goes to modelRez
  const reading = rezReading(state, ice);
  const walked = reading?.bypass;
  // F195 (b): a free bypass whose rez branch ends by the Corp's own stopper (LEO trashes the rezzed bioroid) goes to the priced compare
  if (walked === 'paid' || (walked ? walked === 'free' : runBypassed(view, up))) return walked === 'paid' || reading?.stopper || rezEffectOf(cardDef(ice).code) ? null : 'pass';
  const need = iceCreditNeed(view, up);
  if (need === 0 && !countNeeds(state, ice)) return null;
  // The rezzed ice further in stops the Runner already (the hold owner, nothing more rezzed): this rez adds nothing the
  // run needs
  if (serverHold(state, run.server, { when: 'thisRun', mustRez: [], further: false }).holds) return null;
  // The one stop count (rezStops), here with no further rezzes: this ice and the rezzed ice further in (R3, R4)
  const stops = rezStops(state, ice, false);
  const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
  // R2: the rez stops a steal from the root on this run, by the count the agenda was committed on: this ice with the set
  // of the ice further in that the Corp can still afford (an outer ice may stop only with
  // the inner one)
  if (server.root.some(isAgenda) && rezStops(state, ice, true)) return 'rez';
  const hqAgendas = state.corp.hq.filter(isAgenda).length;
  // R3 (Jeff's rule): a run on HQ with an agenda in it, stop or toll; a toll that spends the money kept for the rest of the
  // Runner's turn is passed (F1, spendsKept)
  if (at === 'hq' && hqAgendas > 0) return stops || !spendsKept(state, ice) ? 'rez' : 'pass';
  // R4 (Jeff's rule): a run on R&D with no agenda in HQ and agendas left in R&D by the deck list, stop or toll (F1 as R3)
  if (at === 'rd' && hqAgendas === 0 && agendasUnseen(state) > 0) return stops || !spendsKept(state, ice) ? 'rez' : 'pass';
  return null;
}

/**
 * F1: a toll rez on R3 or R4 (it does not
 * stop the run) is passed when passing keeps the money the rez would spend. Two boards, each counted by rezMoney's keep
 * through the rest of the Runner's turn (restOfTurn: the run over, its clicks left, its credits once it has paid through
 * this run), the run's own server left out: the rez world (this ice rezzed, the Runner paying its toll) and the pass
 * world (this ice left unrezzed). The pass is made only when (1) after the rez the Corp cannot pay the rez world's keep,
 * (2) every server that keep is for can still be held in the pass world (in its byServer) and (3) the Corp can pay the
 * pass world's keep. Otherwise the rez is made (a Corp already below the keep, or a server only the toll's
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
 * The hold count needs this ice for an agenda in the root: with it
 * rezzed a set stops the run (rezStops with further), and no set without it stops for the same cost or less (strict: a
 * free ice that adds nothing to the stop is not shown). Where it does, the free gate gives way; R3 and R4 never meet it.
 */
function countNeeds(state: GameState, ice: CardInstance): boolean {
  // The agenda the breach would take: in the root of the server the run breaches (stakeServer, F169)
  const at = state.activeRun && stakeServer(state.activeRun);
  const server = at ? state.corp.servers[at] : undefined;
  return !!server?.root.some(c => type(c) === 'agenda') && rezStops(state, ice, true, true);
}

/**
 * Archives is worth ice (Jeff's rule): it has a stake (an agenda in it, by the stake owner),
 * or the Runner's deck list has a card that pays off an Archives run (CardAI archivesPayoff).
 */
export function archivesWantsIce(state: GameState): boolean {
  return stake(state, 'archives').points > 0 || deckCount(state, 'runner', c => archivesPayoffOf(c.cardCode)) > 0;
}

/**
 * The Corp's rez window during a run (chooseRez): the counted rez
 * (countedRez) first, then the priced rez (modelRezParts: rez less pass; a tie at the lost game rezzes, F173),
 * upgrades, and the run stoppers. serverImportance and the run-stopper thresholds are debt (docs/ai-priced-quantities.md):
 * replacing a threshold is F197's, in learned round 1 with F171 (Jeff's call).
 */
export function decideRez(state: GameState, cards: CardInstance[]): GameAction | null {
  const run = state.activeRun;
  if (!run) return null;
  // Priced at the server the run will breach (F158, #82: a Maintenance Access run's last window is at Archives, 6.9.4e;
  // stakeServer, F169: Eru's and Beatriz's R&D too). A run that breaches nothing (Burner) stakes nothing: importance 0, no upgrade
  const at = stakeServer(run);
  const server = at ? state.corp.servers[at] : undefined;
  const importance = serverImportance(state, server);
  let best: { card: CardInstance; score: number } | null = null;
  for (const card of cards) {
    const def = cardDef(card);
    if (!isLegalAction(state, { type: 'REZ_CARD', player: 'corp', cardInstanceId: card.instanceId })) continue;
    // A second copy of an active unique card would trash the first (rule 10.1.1): never rezzed
    if (sameNameUniques(state, card).length) continue;
    // Counted rez (step 3): rez, pass, or no opinion (the value model decides)
    if (def.type_code === 'ice' && run.phase === 'approach_ice') {
      const call = countedRez(state, card);
      if (call === 'rez') return { type: 'REZ_CARD', player: 'corp', cardInstanceId: card.instanceId };
      if (call === 'pass') continue;
    }
    let score: number;
    if (def.type_code === 'ice') {
      // The rez priced by the value model (rezModel.ts), in credits; rezzed when it gains anything.
      // Lifted onto the old scale's threshold (2) so an upgrade in the same window still compares on its own terms
      const parts = modelRezParts(state, card);
      const gain = parts ? parts.rez - parts.pass : -Infinity;
      // F173: where passing reads the lost game (a certain win, gotIn) and the rez reads no better, the rez is
      // made: the credits it costs buy nothing once the Runner has won (rules 1.7.2a, 10.3.1c), so it weakly dominates
      const lost = !!parts && !(gain > 0) && parts.pass <= evaluate({ ...state, winner: 'runner' }, 'corp');
      if (!(gain > 0) && !lost) continue;
      score = lost ? 2 : 2 + gain;
    } else if (def.type_code === 'upgrade') {
      // Upgrades: by what they do here (model), up to the 2 an upgrade gives up against ice;
      // one that does nothing in a run waits for the Corp's turn, keeping the money for ice
      const [remote, central] = upgradeValue(card.cardCode, state, rootSlot(state, card));
      score = !runTimed(card) || !server ? -1 : importance - 2 + Math.min(2, Math.max(0, server.isRemote ? remote : central));
    } else if (onRezOnly(card)) {
      score = 3; // Spin Doctor (Jeff's rule): the Runner came anyway, so the same 2 cards cost it a run
    } else {
      score = -1; // assets are rezzed on the Corp's own turn
    }
    if (score >= 2 && (!best || score > best.score)) best = { card, score };
  }
  if (best) return { type: 'REZ_CARD', player: 'corp', cardInstanceId: best.card.instanceId };
  return run.phase === 'approach_server' ? runStopper(state, importance) : null;
}

// The run-stopper thresholds the gated stoppers keep (registry debt; their retirement, F197/F198, waits on F212's re-price)
const STOP_IMPORTANCE = 6;
const SELF_TRASH_IMPORTANCE = 7;
type StopperUse = { action: GameAction; stopper: StopperFacts };
type StopStep = { cost: StopperCost['kind'] } & ({ priced: true } | { priced: false; fires: (state: GameState, use: StopperUse, importance: number) => boolean });

/**
 * The run-stopper policy, keyed by the card entry's cost (CardAI.stopper; learned round 1 part 2, brief rev 2, the
 * hybrid). Fire or not:
 *  - `priced` (LEO's trashBioroid, Event Horizon's trashSelf): the use fires when its stopGain is above 0 (the stop
 *    against letting the run in, less its cost; the rerun gate inside: S3).
 *  - the others keep today's gate (`fires`): a hosted counter at STOP_IMPORTANCE (counterStopFires), a tag removed to
 *    end the run (B-1001, F111) only for a run that would take an agenda (SELF_TRASH_IMPORTANCE). Their counter worth is
 *    re-priced first (tracker F212), then they join the compare.
 * Which one (Jeff's ruling, "price them, LEO wins ties"): every use that fires is priced by stopGain and the highest
 * fires; LEO wins a tie (the array's order is otherwise the legal-action order). No step for `creditsAndHq` (Anoetic
 * Void, a prompt: prompts.ts runAnswer). No card code: a new stopper is a card entry.
 */
export const STOPPER_POLICY: StopStep[] = [
  { cost: 'trashBioroid', priced: true },
  { cost: 'counter', priced: false, fires: (state, use, importance) => importance >= STOP_IMPORTANCE && counterStopFires(state, use.stopper.effect) },
  { cost: 'removeTag', priced: false, fires: (_state, use, importance) => importance >= SELF_TRASH_IMPORTANCE && use.stopper.effect.kind === 'endRun' },
  { cost: 'trashSelf', priced: true },
  { cost: 'removeSelf', priced: true },
];

/**
 * An agenda in Archives, faceup or facedown (F185's Archives half): every card in Archives
 * is a candidate when it is breached (rules 7.4.1d), the facedown ones turned faceup first (7.3.2), and an accessed agenda
 * is stolen (7.2.3). pools.ts runLoss reads both piles the same way.
 */
const archivesAgenda = (state: GameState): boolean => [...state.corp.archives.faceDown, ...state.corp.archives.faceUp].some(c => type(c) === 'agenda');

/** A hosted counter's stop by its effect: an end always; a redirect to Archives unless Archives holds an agenda
 * (archivesAgenda) or the attacked server (not runDestination: a pending redirect would still apply) is Archives; titles
 * with a target. */
function counterStopFires(state: GameState, effect: StopperEffect): boolean {
  if (effect.kind === 'endRun') return true;
  if (effect.kind === 'protectedTitles') return !!perfectRecallTarget(state);
  return effect.kind === 'redirect' && effect.to === 'archives' && !archivesAgenda(state) && state.activeRun?.server !== 'archives';
}

/** The legal uses of cards with a stopper entry on this board, with their entries. */
function stopperUses(state: GameState): StopperUse[] {
  return getLegalActions(state, 'corp').flatMap((action): StopperUse[] => {
    const stopper = action.type === 'USE_ABILITY' ? CARDS[findCardAnywhere(state, action.cardInstanceId)?.cardCode ?? '']?.stopper : undefined;
    return stopper ? [{ action, stopper }] : [];
  });
}

/**
 * The stop the Corp makes on this board, by STOPPER_POLICY: each use that fires (priced: stopGain above 0; gated: its
 * own gate), the highest stopGain, LEO on a tie. `value` is the stop's branch worth (its after-board less its cost), read
 * by the rez model's end board (stopEnd). null: no use fires.
 */
function chooseStop(state: GameState, importance: number): { action: GameAction; value: number } | null {
  let best: { use: StopperUse; gain: number; value: number } | null = null;
  const fired: StopperUse[] = [];
  const priced = new Map<StopperUse, { gain: number; value: number }>();
  for (const use of stopperUses(state)) {
    const step = STOPPER_POLICY.find(x => x.cost === use.stopper.cost.kind);
    if (!step) continue;
    if (step.priced) {
      const g = stopGain(state, use, true);
      if (!(g.gain > 0)) continue;
      priced.set(use, g);
    } else if (!step.fires(state, use, importance)) continue;
    fired.push(use);
  }
  if (!fired.length) return null;
  for (const use of fired) {
    // A gated use is priced without the rerun gate (its own gate said fire); only to pick among those that fire
    const g = priced.get(use) ?? stopGain(state, use, false);
    const leo = use.stopper.cost.kind === 'trashBioroid';
    if (!best || g.gain > best.gain || (g.gain === best.gain && leo && best.use.stopper.cost.kind !== 'trashBioroid')) best = { use, ...g };
  }
  return { action: best!.use.action, value: best!.value };
}

/**
 * The pins' reading (tests): each legal stopper use on `state` (the Corp's window at the approach to the server), whether
 * its own rule fires it (priced: stopGain above 0; gated: its gate at the breached server's importance) and its stopGain
 * (priced with the rerun gate, gated without, as chooseStop reads them).
 */
export function stopReadings(state: GameState): { action: GameAction; cost: StopperCost['kind']; fires: boolean; gain: number }[] {
  const at = state.activeRun ? stakeServer(state.activeRun) : null;
  const importance = serverImportance(state, at ? state.corp.servers[at] : undefined);
  return stopperUses(state).flatMap(use => {
    const step = STOPPER_POLICY.find(x => x.cost === use.stopper.cost.kind);
    if (!step) return [];
    const gain = stopGain(state, use, step.priced).gain;
    return [{ action: use.action, cost: use.stopper.cost.kind, fires: step.priced ? gain > 0 : step.fires(state, use, importance), gain }];
  });
}

/** A run stopper, when the Runner is about to get into something that matters: the stop chooseStop makes. */
function runStopper(state: GameState, importance: number): GameAction | null {
  return chooseStop(state, importance)?.action ?? null;
}

/**
 * What a stopper use costs beyond the board evaluate reads after it (part 2 rev 1 item 3, S1): a trashed stopper card
 * its future stops (K.stopCardKept, Event Horizon); 0 for a counter (evaluate's counterWorth already charges it), a
 * bioroid trashed and a tag removed (evaluate sees the bioroid gone and the tag removed).
 */
const stopCost = (use: StopperUse): number => (use.stopper.cost.kind === 'trashSelf' ? P(K.stopCardKept) : 0);

/**
 * A stopper use against letting the run in (part 2 rev 1 item 2): the board after the use (played in the engine, the
 * Corp's own prompts answered, at most three) less its cost less the let-in (letInValue). The after-board: an end
 * (`endRun`) is the run over, the turn handed on when the Runner has no click (`next`); a redirect (Proprionegation) or
 * protected titles (Perfect Recall) leave the run going on, valued by the let-in on the after-board (rev 0 item 2; an
 * Archives run read as a breach, M3's stated limit). `gate` (S3, the priced uses): with a Runner click left, the server
 * open for the rest of the turn (serverHold restOfTurn) and no other stopper use left for this server this turn, the
 * use only delays a breach that still comes: gain 0 (F195's gate, LEO's since corp-cp-fix). `value`: the after-board
 * less the cost. A run that breaches nothing (Burner) takes nothing to stop: gain 0.
 */
function stopGain(state: GameState, use: StopperUse, gate: boolean): { gain: number; value: number } {
  let after = simulate(state, use.action);
  for (let i = 0; after && i < 3 && activePrompt(after)?.side === 'corp'; i++) after = simulate(after, answerPrompt(after, 'corp'));
  if (!after) return { gain: -Infinity, value: -Infinity };
  const at = stakeServer(state.activeRun!);
  if (!at || !state.corp.servers[at]) return { gain: 0, value: -Infinity };
  if (gate && use.stopper.effect.kind === 'endRun' && after.runner.clicks > 0 && !serverHold(after, at, { when: 'restOfTurn' }).holds && !otherStopLeft(after, at)) return { gain: 0, value: -Infinity };
  const letIn = letInValue(state)!;
  const going = use.stopper.effect.kind !== 'endRun' ? letInValue(after) : undefined;
  const value = (going ?? evaluate(next(after), 'corp')) - stopCost(use);
  return { gain: value - letIn, value };
}

/**
 * S3 (part 2 rev 1, the red team's option 2): another stopper use left for this run's server this turn on the
 * after-board, the run over: an end the stopper gather reads (walk/stoppers.ts serverStoppers: the once-per-turn flags,
 * the counters, LEO's targets), or a rezzed card or scored agenda with a redirect or titles counter still hosted.
 */
function otherStopLeft(after: GameState, server: string): boolean {
  const board: GameState = { ...after, activeRun: null };
  const facts = (c: CardInstance) => CARDS[c.cardCode]?.stopper;
  if (serverStoppers(board, server, false, facts, () => 0, () => 0).length > 0) return true;
  const hosted = [...Object.values(board.corp.servers).flatMap(v => v.root.filter(c => c.isRezzed)), ...board.corp.scoreArea];
  return hosted.some(c => {
    const f = facts(c);
    return !!f && f.cost.kind === 'counter' && f.effect.kind !== 'endRun' && (c.tokens?.[f.cost.counter] ?? 0) >= f.cost.n;
  });
}

/** Out of clicks, the Runner can't come back this turn: the Corp moves next (protects or scores the agenda). */
const next = (st: GameState): GameState => (st.runner.clicks > 0 ? st : { ...st, activePlayer: 'corp' });

/**
 * The let-in owner (learned round 1 part 2, RULE-ONE-OWNER): the Corp's value of letting the run under way on `state` in,
 * at the server it breaches (stakeServer, F169). Root agendas stolen (the turn handed on by `next`); a winning root set
 * the Runner may not be able to steal priced on the clock (stealPrice, F173); else the board with the run over and the
 * turn handed on (F184) less the run's loss (runLoss, the centrals by the odds). Read by every stopper use (stopGain). undefined: the run breaches nothing (Burner).
 * The rez model's `gotIn` (rezModel.ts) is its own reader still (part 2 step 0: 93.8% agreement, not folded).
 */
export function letInValue(state: GameState): number | undefined {
  const run = state.activeRun;
  const at = run ? stakeServer(run) : null;
  const server = at ? state.corp.servers[at] : undefined;
  if (!run || !server) return undefined;
  // The access still happens with nothing stolen or trashed for the rest of this run (the engine's
  // RunFlag.cannotStealOrTrash: Trebuchet's trace): no agenda leaves and runLoss takes nothing
  const blocked = runFlagOf(run, RunFlag.cannotStealOrTrash) > 0;
  // Perfect Recall's revealed titles: their copies can't be stolen this run (rules text; the engine's run flag)
  const titles = new Set(run.protectedTitles ?? []);
  const agendas = blocked ? [] : server.root.filter(c => type(c) === 'agenda' && !titles.has(cardDef(c).title));
  const rootPoints = agendas.reduce((n, a) => n + stolenPointsOf(a.cardCode, server.id), 0);
  if (agendas.length > 0 && stealWins(state, rootPoints) && !certainWin(state, server.id, 1)) {
    // F173 (S2): a winning root set the Runner may not be able to steal: its price on the clock (stealPrice), off the
    // board with the agendas gone and the score unchanged
    const gone = copyBoard(state);
    const root = gone.corp.servers[server.id].root;
    for (const a of agendas) root.splice(root.findIndex(c => c.instanceId === a.instanceId), 1);
    gone.activeRun = null;
    return evaluate(next(gone), 'corp') - stealPrice(state, rootPoints);
  }
  if (agendas.length > 0) {
    const stolen = copyBoard(state);
    const root = stolen.corp.servers[server.id].root;
    for (const a of agendas) {
      const i = root.findIndex(c => c.instanceId === a.instanceId);
      stolen.runner.scoreArea.push(...root.splice(i, 1));
      stolen.runner.score += stolenPointsOf(a.cardCode, server.id);
    }
    stolen.activeRun = null;
    // F173: a certain winning root set ends the game (10.3.1c): evaluate's sentinel
    if (stealWins(state, rootPoints)) stolen.winner = 'runner';
    return evaluate(next(stolen), 'corp');
  }
  // runLoss reads the breached server itself (stakeServer, F169), with the protected copies out of its pool (shielded).
  // F184: the board is valued with the run over and the turn handed on as a stop's after-board is (`next`), so both sides
  // of a stop's compare hand over the turn the same way
  return evaluate(next({ ...state, activeRun: null }), 'corp') - (blocked ? 0 : runLoss(shielded(state, titles)));
}

/** A non-agenda card (Hedge Fund, an operation) in place of a protected copy, so runLoss's pool keeps its size (part 2 rev 1 M4). */
const NOT_AN_AGENDA = '30075';

/**
 * The board runLoss reads for a run with protected titles (Perfect Recall): every copy of a protected agenda, in HQ, R&D,
 * Archives or a root, swapped for NOT_AN_AGENDA on a clone (pools.ts, runLoss's owner, stays as it is). `state` itself
 * when no title is protected.
 */
function shielded(state: GameState, titles: Set<string>): GameState {
  if (!titles.size) return state;
  const board = copyBoard(state);
  const swap = (cards: CardInstance[]) => {
    for (const c of cards) if (type(c) === 'agenda' && titles.has(cardDef(c).title)) c.cardCode = NOT_AN_AGENDA;
  };
  const corp = board.corp;
  for (const pile of [corp.hq, corp.rd, corp.archives.faceUp, corp.archives.faceDown, ...Object.values(corp.servers).map(v => v.root)]) swap(pile);
  return board;
}

/**
 * F195, part 2 item 6: the Corp's own stop on the rez model's end board (rezModel.ts branch, a line that breaches the
 * attacked server), the board at the approach to the server (6.9.4g): the stop chooseStop makes there (the window's own
 * policy), the branch worth its after-board less its cost; undefined when none fires or no stopper card is out.
 * Read by the rez model through rezEndPorts (registered below: rezModel.ts can't import corp/, the import-cycle rule).
 */
function stopEnd(board: GameState): number | undefined {
  const corp = board.corp;
  const has = (c: CardInstance) => !!CARDS[c.cardCode]?.stopper;
  if (!has(corp.identity) && !corp.scoreArea.some(has) && !Object.values(corp.servers).some(v => [...v.root, ...v.ice].some(has))) return undefined;
  const at = board.activeRun ? stakeServer(board.activeRun) : null;
  return chooseStop(board, serverImportance(board, at ? corp.servers[at] : undefined))?.value;
}
rezEndPorts.stopEnd = stopEnd;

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
function serverImportance(state: GameState, server: ServerState | undefined): number {
  if (!server) return 0;
  const agenda = server.root.find(c => type(c) === 'agenda');
  if (agenda) return 7 + 1.5 * agendaStakes(state, agenda);
  if (server.id === 'hq') {
    const inHq = state.corp.hq.filter(c => type(c) === 'agenda');
    return 3 + inHq.reduce((n, a) => n + agendaStakes(state, a), 0);
  }
  if (server.id === 'rd') return 4;
  if (server.id === 'archives') return archivesAgenda(state) ? 6 : 0.5;
  if (server.root.some(c => c.advancementCounters > 0)) return 1; // a trap: let them in
  if (server.root.some(c => c.isRezzed && isEconAsset(c.cardCode))) return 3;
  return server.root.length > 0 ? 2 : 0.5;
}

// ------------------------------------------------------------- A root card's rez on the Corp's own turn
// For corp/candidates.ts (rezTimingBlocked, idleUpgrade, rezToUse, clickOnly, turnStartOnly): the candidate's play value
// (evaluate after the rez, less before) orders the rez.

/**
 * plan.clearinghouseRez: only access traps skip the rez on the Corp's turn; a Hostile asset that fires on
 * the Corp's own turn is inactive until rezzed (rule 8.5.2) and is rezzed in the window before the turn begins (5.6.1b-d).
 */
const springsOnAccess = (code: string): boolean => (plan().clearinghouseRez ? accessTrap(code) : isTrap(code));

/** A Corp asset that pays when the Corp's turn begins, with nothing at the end of the turn before it. */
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
  // it pays at once, and the Runner gets no turn to trash it full
  if (CARD_PROFILES[card.cardCode]?.every === 'turn' && !start) return true;
  // The same for any asset whose payoff is "when your turn begins"
  if (turnStartOnly(card) && !start) return true;
  // A root card that places a counter as the turn begins (La Costa Grid) is rezzed in that same window, just before it places
  if (plan().rezPlacement.rootReads && turnStartPlacesOf(card.cardCode) && !start) return true;
  // Spin Doctor (Jeff's rule): left unrezzed it may draw a run; rezzed in the action phase only when the cards are needed now
  if (onRezOnly(card) && !start && corp.hq.length > 1 && digValue(state, 'corp') <= 0) return true;
  // A click-only asset is rezzed in the paid ability window just
  // before the action that uses it (rule 5.6.2a)
  if (clickOnly(card) && corp.clicks < clickOnly(card)) return true;
  // Jeff's rule: money taken with a click is rezzed when a click is left to take it, or in the
  // window just before the turn begins
  if (CARD_PROFILES[card.cardCode]?.every === 'click' && corp.clicks < 1 && !start) return true;
  return false;
}

/**
 * Whether a root card may be rezzed now on the Corp's own turn (its worth is the candidate's play value): not outside
 * its window (rezTimingBlocked); a click-only asset only when its use is legal right after the rez with the clicks it
 * needs (rezToUse: the planner's line then uses it, rezzedUse); never an agenda or an access trap (it waits for the access), a card
 * timed to a run (runTimed: rezzed when the Runner comes, decideRez; a card that fires on an ice approach is not, and is
 * rezzed here); an upgrade in a remote with no agenda only while
 * the rez leaves keep (Jeff's rule: set up in advance, never out of the ice's rez money); never a second copy of an
 * active unique card, whose rez trashes the first (rule 10.1.1).
 */
export function rezAllowed(state: GameState, card: CardInstance, keep: number): boolean {
  if (sameNameUniques(state, card).length) return false;
  if (rezTimingBlocked(state, card)) return false;
  if (clickOnly(card)) return rezToUse(state, card);
  if (isEconAsset(card.cardCode)) return true;
  if (type(card) === 'agenda' || springsOnAccess(card.cardCode) || runTimed(card)) return false;
  if (type(card) === 'upgrade') {
    const server = Object.values(state.corp.servers).find(s => s.root.some(c => c.instanceId === card.instanceId));
    if (server?.isRemote && !server.root.some(c => type(c) === 'agenda') && state.corp.credits - rezCost(state, card) < keep) return false;
  }
  // Worth once rezzed, less the rez cost, above zero;
  // Clearinghouse with no counters has nothing to fire
  return rezzedWorth(state, card, rezCost(state, card)) > 0;
}

/**
 * Rezzing a click-only asset: only when its use is legal right after the rez (its clicks are left: rezTimingBlocked).
 * The rez is worth its use, so the planner's line that rezzes it uses it next (rezzedUse); not in the window before
 * the turn begins, where no click can follow.
 */
function rezToUse(state: GameState, card: CardInstance): boolean {
  if (state.turnStep?.kind === 'corp_turn_start') return false;
  const after = simulate(state, { type: 'REZ_CARD', player: 'corp', cardInstanceId: card.instanceId });
  return !!after && !!useOf(after, card.instanceId);
}

/** A legal use of the installed card `id` on the Corp's turn (its click ability). */
const useOf = (state: GameState, id: string): GameAction | undefined =>
  getLegalActions(state, 'corp').find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === id);

/**
 * For the Corp's planner line (corp/core.ts playoutLine): the step after one that rezzed `id`. A click-only asset is
 * rezzed only to be used (rezToUse), so its use, when legal in `state`, is the line's next step. Undefined for any
 * other card, or when the use is not legal: the line goes on as ranked.
 */
export function rezzedUse(state: GameState, id: string): GameAction | undefined {
  const card = Object.values(state.corp.servers).flatMap(v => v.root).find(c => c.instanceId === id);
  return card?.isRezzed && clickOnly(card) ? useOf(state, id) : undefined;
}
