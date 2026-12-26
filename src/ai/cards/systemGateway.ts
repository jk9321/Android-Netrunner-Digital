import { cardDef, CardInstance, GameState } from '../../core';
import { counters, rezCost, TurnFlag, turnFlag } from '../../core/engine/cardEffects';
import { findInstalledCorpCard } from '../../core/engine/helpers';
import { boostCostOf, breakerScript, isIcebreaker } from '../../core/engine/ice';
import { assetRisk, inIcedServer, turnsLeft } from '../cardProfiles';
import { turnStartDamage } from './answers';

import { counterWorth, paidOutRate, paidOneATurn, trojanHostWorth } from '../counterValues';
import { cardRate, memo, payoutClick, payoutSlide } from '../valueModel';
import { archivedAgendaLoss, hiddenCardOdds, tagsWorth } from '../evaluate';
import { bestBreakPlan, planCost } from '../breakPlans';
import { RunnerMemory } from '../runs';
import { runFire } from '../accessPrices';
import { runnerTurnToBegin, runTargetNow, subroutinesDearestFirst } from '../subroutineCosts';
import { accessWorth, anySuccess, centralSuccess, conduitCounterWorth, counterWorthOf, lock, PACE, perTurn, runSuccess, virusWait } from '../effectValues';
import { damageAfterClock, damageWorth, slotsWonBack } from '../damageClock';
import type { RunOptions } from '../runs';
import { CardAI, TagUse } from './types';
import { allottedClicks } from '../nextTurnMoney';
import { emptied, laterTurns } from '../iceValues';
import { pricing } from '../pricing';
import { runnerPorts } from '../runnerPorts';
import { corpKnowsRd } from '../oracle';
import { archivesAgendaShare, corpRd } from '../hiddenPool';
import { P } from '../pricing';
import { K } from '../params';

/**
 * What the AI knows about each System Gateway card's worth, one entry per card
 * (see ./types.ts). Adding a set: a file like this one, joined in ./index.ts.
 */

/** Red Team: 3 credits per successful click-run, the click shared with the access it also gets. */
function redTeamCredit(state: GameState): number {
  // A successful central run takes 3; a failed one waits for the next (as open as HQ and R&D are)
  const success = Math.max(runSuccess(state, 'hq'), runSuccess(state, 'rd'));
  return success * (1 - P(K.click) / 3 / 2) + (1 - success) * P(K.payoutClickWait) * (1 - P(K.click) / 6);
}

/** Pennyshaver: all taken with a click that adds 1 more, about every few turns. */
function pennyshaverCredit(card: CardInstance): number {
  const batch = Math.max(2, counters(card, 'credit'));
  return P(K.payoutClickWait) * (1 - Math.max(0, P(K.click) - 1) / batch);
}

/** Botulus: "when your turn begins, place 1 virus counter on this program" (its holdFacts and its counters' worth). */
const BOTULUS_TURN_START = 1;

/**
 * One of `n` Botulus counters on its host, on average. The counters break the
 * host's dearest subroutines to let resolve first (subroutineCosts.ts subroutinesDearestFirst, the order plainIcePrice breaks them
 * in), one each, then those of a later encounter in the same order; each is worth the lesser of letting it resolve and
 * breaking it otherwise (3 if nothing breaks it, or only a breaker's own counters: iceValues.ts emptied). `fresh`: counters the Runner's next turn places first (runnerTurnToBegin;
 * rule 5.7.1d), which the entry's own per-turn worth already counts, so on the Corp's turn the counters held now break the
 * subroutines after those. A host whose server is no run target now (a remote with nothing in its root; subroutineCosts.ts
 * runTargetNow) is met at most once a turn, and the fresh counter covers it: only the first counter there counts.
 * So on Sleipnir the first counter is its end-the-run, the next two its optional draw and shuffle. A standing price, so the
 * subroutines are priced on the Runner's next turn (iceValues.ts laterTurns): the same at every click count.
 */
/** One Botulus counter's worth on each of `host`'s subroutines, dearest first: once per board and host, for every count. */
function botulusSubroutines(state: GameState, host: CardInstance): number[] {
  return memo(state, `botulusSubroutines:${host.instanceId}:${host.cardCode}`, () => {
    const plan = bestBreakPlan(emptied(state), host, 1);
    const broken = Math.min(3, plan ? planCost(plan) : 3);
    return subroutinesDearestFirst(laterTurns(state), host).map(s => Math.max(0, Math.min(broken, s.cost)));
  });
}

function botulusCounters(state: GameState, card: CardInstance, n: number, fresh = 0): number {
  const at = card.hostedOnId ? findInstalledCorpCard(state, card.hostedOnId)?.server : undefined;
  const target = !at || runTargetNow(at);
  // Off a run target only the first counter counts, and the fresh one is it: the rest break nothing
  if (!target && fresh > 0) return 0;
  return trojanHostWorth(state, card, host => {
    const subs = botulusSubroutines(state, host);
    let sum = 0;
    for (let k = fresh; k < fresh + n && subs.length; k++) if (target || k === 0) sum += subs[k % subs.length];
    return sum / n;
  }, `${n}:${fresh}:${target}`);
}

/** Leech: -1 strength on an encounter, what boosting a breaker by 1 costs (cheapest in the rig). */
function leechVirus(state: GameState): number {
  const perStrength = state.runner.rig.programs
    .filter(isIcebreaker)
    .map(b => {
      const amount = breakerScript(b)?.boostAmount(state, b) ?? 0;
      return amount > 0 ? boostCostOf(state, b) / amount : Infinity;
    })
    .filter(Number.isFinite);
  return P(K.payoutClickWait) * (perStrength.length ? Math.min(2, Math.min(...perStrength)) : 0.5);
}

// The cards the deciding Corp cannot know: those in R&D at the decision's root; the rest it knows.
const rootRd = new WeakMap<GameState, Set<string>>();
const rdIdsAt = (root: GameState) => rootRd.get(root) ?? rootRd.set(root, new Set(root.corp.rd.map(c => c.instanceId))).get(root)!;
/**
 * Tāo Salonga: the swap of 2 installed ice (on two servers) that most raises what the Runner's runs on those two servers
 * are worth, read from reader 1's line (runnerPorts.runWorth, the walk: the server's reach and its breach together),
 * asked as a run on a fresh turn (the Runner's clicks for a turn, no run under way: the swap is for later runs). Each
 * server's worth is at least 0 (the Runner need not run it), so a trap server made harder is no gain and a
 * server the walk cannot get into counts 0 until a swap opens it. None if no swap gains at least 2. Rare (Tāo's own
 * trigger), so no bound.
 */
export function taoSwap(state: GameState, memory?: RunnerMemory): string[] {
  runFire('tao'); // the lockstep's fire: a decision that read the swap
  const servers = Object.values(state.corp.servers).filter(s => s.ice.length > 0);
  const placed = servers.flatMap(s => s.ice.map(ice => ({ ice, server: s.id })));
  const board: GameState = { ...state, activeRun: null, pendingPrompts: [], runner: { ...state.runner, clicks: Math.max(state.runner.clicks, allottedClicks(state, 'runner')) } };
  const options = { memory };
  const worth = (s: GameState, id: string) => Math.max(0, runnerPorts.runWorth(s, id, options));
  const before = new Map(servers.map(s => [s.id, worth(board, s.id)]));
  let best: { ids: string[]; gain: number } | null = null;
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i];
      const b = placed[j];
      if (a.server === b.server) continue; // reordering one server rarely matters
      const swap = (ice: CardInstance[]) => ice.map(c => (c === a.ice ? b.ice : c === b.ice ? a.ice : c));
      const sv = board.corp.servers;
      const swapped: GameState = { ...board, corp: { ...board.corp, servers: { ...sv, [a.server]: { ...sv[a.server], ice: swap(sv[a.server].ice) }, [b.server]: { ...sv[b.server], ice: swap(sv[b.server].ice) } } } };
      let gain = 0;
      for (const id of [a.server, b.server]) gain += worth(swapped, id) - before.get(id)!;
      if (!best || gain > best.gain) best = { ids: [a.ice.instanceId, b.ice.instanceId], gain };
    }
  }
  return best && best.gain >= 2 ? best.ids : [];
}

/** Orbital Superiority's tag use: "When you score this agenda, if the Runner is tagged, do 4 meat damage; otherwise,
 * give the Runner 1 tag." (untagged it gives a tag: not a use) */
const ORBITAL_USE: TagUse = { from: 'onScore', needs: 1, spends: () => 0, does: () => ({ damage: 4 }) };

export const SYSTEM_GATEWAY: Record<string, CardAI> = {
  // Loup
  // René "Loup" Arcemont: the first time each turn it trashes a card it is accessing, 1 credit and 1 card
  '30001': {
    takesFromRd: true,
    mulliganKeep: true,
    synergy: { gives: { draw: 1, econ: 0.5 }, wants: { trash: 2 } },
    runFacts: { trashReward: { on: 'access', firstEachTurn: true, credits: 1, draws: 1 } },
  },
  // Wildcat Strike
  '30002': { takesFromRd: true, mulliganKeep: true, synergy: { gives: { econ: 1, draw: 1 } } },
  // Carnivore
  '30003': {
    synergy: { gives: { trash: 2, discard: 1 }, wants: { draw: 1 } },
    value: { rig: 3 },
    // +1 MU; trash an accessed card for 2 cards from the grip (its trash cost and the Corp's loss, about 4)
    runner: state => perTurn(state, 0.25 * Math.max(0, 4 + 2 - 2 * cardRate(state, 'runner', 'now')), 'runner'),
  },
  // Botulus
  '30004': {
    installLoads: { n: 1, counter: 'virus' },
    synergy: { gives: { virus: 1, breakers: 0.5 } },
    // "When your turn begins, place 1 virus counter on this program" (rule 5.7.1); "Hosted virus counter: Break 1 subroutine on host ice."
    // breaksHostSubroutine is read by both sides: the walk, and the Runner's botulusBreaks (subroutineCosts.ts, its ice prices)
    holdFacts: { runnerTurnStart: { counters: { kind: 'virus', n: BOTULUS_TURN_START } }, breaksHostSubroutine: { counter: 'virus' } },
    // A second Botulus on the same host adds its own counters (counterValues.ts trojanHostWorth: worth while the host's subroutines take them)
    runFacts: { trojan: { second: 'adds' } },
    value: { rig: 2 },
    // A virus counter a turn, each breaking its host's dearest subroutine in that turn's encounter; useful for about 3 turns
    runner: (state, _code, card) => perTurn(state, card ? botulusCounters(state, card, 1) : 1, 'runner', 0, 3, virusWait()),
    // The counters on it, each worth the subroutine it breaks (botulusCounters)
    counters: { virus: (state, card) => botulusCounters(state, card, Math.max(1, counters(card, 'virus')), runnerTurnToBegin(state) ? BOTULUS_TURN_START : 0) },
  },
  // Buzzsaw
  '30005': { synergy: { gives: { breakers: 1 } } },
  // Cleaver
  '30006': { synergy: { gives: { breakers: 1 } } },
  // Fermenter
  '30007': {
    installLoads: { n: 1, counter: 'virus' },
    mulliganKeep: true,
    clickMoney: { clicks: 1, credits: 0, perVirus: { credits: 2, turnStart: 1 }, once: true }, // [click], trash: 2 per virus counter; +1 counter as the turn begins,
    synergy: { gives: { virus: 1, econ: 1 } },
    value: { rig: 1 },
    // A virus counter a turn (2 credits each when cashed), banked until cashed within about 4 turns, and lost to a purge.
    // A purge takes the whole bank, so each turn held risks 8% of it against the 1 counter it adds;
    // past 12 counters holding on gains nothing
    runner: (state, code, card) =>
      perTurn(state, counterWorthOf(state, code, 'virus'), 'runner', 0, 4, virusWait()) *
      (card ? Math.max(0, 1 - 0.08 * counters(card, 'virus')) : 1),
    // 2 credits each, for a click and the card (cashed at about 4). The credits as the Runner's
    // credit slide prices them (flat, a bank of 10 outweighed 20 credits to a broke Runner), the whole bank on one
    // stretch of the slide (each Fermenter priced as the first credits counted every bank at the broke end), the
    // click shared by the counters on this card, and 2% off each for every counter banked: a purge takes the lot,
    // and the bigger the bank the likelier the Corp spends its turn on one
    counters: {
      virus: (state, card) => {
        const n = Math.max(1, counters(card, 'virus'));
        const bank = state.runner.rig.programs.reduce((t, p) => t + (p.cardCode === '30007' ? counters(p, 'virus') : 0), 0);
        return 2 * payoutSlide(state, 'runner', 2 * Math.max(n, bank)) * Math.max(0.4, 1 - 0.02 * bank) - payoutClick() / n;
      },
    },
  },
  // Leech
  '30008': {
    synergy: { gives: { virus: 1 }, wants: { runs: 1 }, when: ['successfulRun'] },
    value: { rig: 2.5 },
    // A virus counter for each successful central run, spent on an encounter soon after: each waits about a turn, not from now
    runner: (state, code) => {
      return virusWait() * perTurn(state, PACE.runs * centralSuccess(state) * counterWorthOf(state, code, 'virus'), 'runner', 0, Infinity, 1, lock());
    },
    counters: { virus: () => 0.9 }, // -1 strength on an encounter, about a credit of boosting
    runFacts: { lowerPerCounter: { kind: 'virus', strength: 1 } },
    counterFormulas: { virus: leechVirus },
  },
  // Cookbook
  '30009': {
    synergy: { wants: { virus: 2 } },
    value: { rig: 0.5 },
    // A virus counter on each virus program installed later
    runner: state => {
      const viruses = [...state.runner.grip, ...state.runner.stack].filter(c => /virus/i.test(cardDef(c).keywords ?? '')).length;
      return viruses * P(K.virusCounter);
    },
  },
  // Zahya
  '30010': {
    takesFromRd: true,
    mulliganKeep: true,
    synergy: { gives: { econ: 0.5 }, wants: { hq: 1.5, rd: 1.5 } },
    // The gain is the prompt chain's (prompts.ts scoredAnswer)
  },
  // Mutual Favor
  '30011': { synergy: { gives: { breakers: 1 }, wants: { runs: 0.5 }, when: ['successfulRun'] } },
  // Tread Lightly
  '30012': {
    synergy: { gives: { runs: 1 } },
    // Tread Lightly: "the rez cost of each piece of ice is increased by 3 credits" (the amount the walk's readers add: runner/walkView.ts, walkWorth.ts corpCanRez)
    run: (): RunOptions => {
      return { rezTax: 3 };
    },
  },
  // Docklands Pass
  '30013': {
    synergy: { wants: { hq: 2 } },
    value: { rig: 2.5 },
    // One more HQ access the first time each turn, on a successful HQ run
    runner: state => {
      return perTurn(state, PACE.runs * PACE.hqShare * runSuccess(state, 'hq') * accessWorth(state, 'hq'), 'runner', 0, Infinity, 1, lock());
    },
  },
  // Pennyshaver
  '30014': {
    clickMoney: { clicks: 1, credits: 1, hosted: 'add', once: true }, // [click]: place 1, then take all (a second use pays 1, as a click for a credit),
    synergy: { gives: { econ: 1 }, wants: { runs: 2 }, when: ['successfulRun'] },
    value: { rig: 3.5 },
    // +1 MU; a credit on it for each successful run
    runner: (state, code) => {
      return perTurn(state, PACE.runs * anySuccess(state) * counterWorthOf(state, code, 'credit'), 'runner', 0, Infinity, 1, lock());
    },
    counters: { credit: () => paidOutRate() }, // All taken with a click, which adds 1 more
    counterFormulas: { credit: (_s, card) => pennyshaverCredit(card) },
  },
  // Carmen
  '30015': { synergy: { gives: { breakers: 1 }, wants: { runs: 0.5 }, when: ['successfulRun'] } },
  // Marjanah
  '30016': { synergy: { gives: { breakers: 1 }, wants: { runs: 0.5 }, when: ['successfulRun'] } },
  // Tranquilizer
  '30017': {
    installLoads: { n: 1, counter: 'virus' },
    synergy: { gives: { virus: 1 } },
    // "When your turn begins, place 1 virus counter ... Then, if there are 3 or more hosted virus counters, derez host ice"
    // Corp-only (the walk): the Runner's price holds no copy of the derez
    holdFacts: { runnerTurnStart: { counters: { kind: 'virus', n: 1 }, derezHostAt: 3 } },
    // A second Tranquilizer on the same host does nothing the first doesn't: each derezzes at its own 3 counters (trojanHostWorth: worth 0)
    runFacts: { trojan: { second: 'idle' } },
    value: { rig: 2.5 },
    // A virus counter a turn; 3 derez its host
    runner: (state, _code, card) => perTurn(state, card ? counterWorth(state, card, 'virus') : 1, 'runner', 0, 3, virusWait()),
    // 3 counters derez its host, a third of the rez cost each
    counters: { virus: (state, card) => trojanHostWorth(state, card, host => (host.isRezzed ? rezCost(state, host) / 3 : 0.3)) },
  },
  // Red Team
  '30018': {
    installLoads: { n: 12, counter: 'credit' },
    mulliganKeep: true,
    synergy: { gives: { runs: 1, econ: 1, hq: 0.5, rd: 0.5, archives: 0.5 } },
    value: { rig: 1 },
    // All its worth is the 12 credits on it (counterValues.ts)
    runner: () => 0,
    counters: { credit: () => 0.7 }, // 3 per successful click-run on a central not yet run this turn
    counterFormulas: { credit: redTeamCredit },
    run: (state?: GameState): RunOptions => {
      // Red Team: if successful, take 3 credits from it. They leave its hosted credits (successFrom), which
      // the walk prices at the card's counterWorth and the success end board takes off the card
      const team = state?.runner.rig.resources.find(c => c.cardCode === '30018');
      const take = team ? Math.min(3, team.tokens.credit ?? 0) : 3;
      return state ? { successCredits: take, ...(team ? { successFrom: team.instanceId } : {}) } : { successBonus: 1 };
    },
  },
  // Tāo Salonga
  '30019': {
    synergy: { when: ['onScore'] },
    // Deck-aware AI: moves the hardest ice off the servers worth attacking (taoSwap)
    promptAnswer: ({ state, side, prompt, memory }) => (side === 'runner' && prompt.kind === 'effect_cards' ? { kind: 'effect_cards', cardInstanceIds: taoSwap(state, memory) } : undefined),
  },
  // Creative Commission
  '30020': { gainOnly: true, printedGain: 5, mulliganKeep: true, synergy: { gives: { econ: 1 } } },
  // VRcation
  '30021': { gainOnly: true, takesFromRd: true, synergy: { gives: { draw: 1.5 } } },
  // DZMZ Optimizer
  '30022': {
    synergy: { gives: { install: 1 }, wants: { breakers: 0.5 } },
    value: { rig: 2.5 },
    // +1 MU; first program each turn 1 credit cheaper: a credit for each program still to install, over the turns left (Jeff's rule: early it saves a ton)
    runner: state => {
      const programs = [...state.runner.grip, ...state.runner.stack].filter(c => cardDef(c).type_code === 'program').length;
      return 0.6 * perTurn(state, 1, 'runner', 0, programs);
    },
  },
  // Pantograph
  '30023': {
    mulliganKeep: true,
    synergy: { gives: { install: 0.5, econ: 0.5 }, wants: { runs: 0.5 }, when: ['onScore'] },
    value: { rig: 2.5 },
    // +1 MU; 1 credit and a free install (when there is one to make, about half the time) each time an agenda is scored or stolen
    runner: state => perTurn(state, PACE.agendaEvents * (1 + 0.5 * P(K.click)), 'runner'),
  },
  // Conduit
  '30024': {
    takesFromRd: true,
    synergy: { gives: { rd: 2, runs: 1, virus: 1 }, wants: { rd: 1 }, when: ['successfulRun'] },
    value: { rig: 4 },
    runner: state => {
      // A counter for each successful R&D run, each one more card on every Conduit run after it; counters gained later have fewer runs left
      const success = (t: number) => PACE.runs * PACE.rdShare * runSuccess(state, 'rd') * lock() ** (t - 1);
      let value = 0;
      for (let t = 1; t < turnsLeft(state); t++) {
        let later = 0;
        for (let u = t + 1; u <= turnsLeft(state); u++) later += success(u);
        value += success(t) * accessWorth(state, 'rd') * Math.min(4, later) * virusWait() ** t;
      }
      return value;
    },
    counters: { virus: state => conduitCounterWorth(state) }, // 1 more card accessed on each Conduit run still to come
    run: (state?: GameState): RunOptions => {
      // Conduit: if successful, X more R&D cards accessed, X its virus counters
      const conduit = state?.runner.rig.programs.find(c => c.cardCode === '30024');
      return { extraAccesses: conduit?.tokens.virus ?? 0 };
    },
  },
  // Echelon
  '30025': { synergy: { gives: { breakers: 1 }, wants: { breakers: 1 } } },
  // Unity
  '30026': { synergy: { gives: { breakers: 1 }, wants: { breakers: 1 } } },
  // Telework Contract
  '30027': {
    installLoads: { n: 9, counter: 'credit' },
    mulliganKeep: true,
    clickMoney: { clicks: 1, credits: 3, hosted: 'cap', once: true }, // once per turn, [click]: take 3 of the 9 loaded,
    synergy: { gives: { econ: 1.5 } },
    profile: { load: 9, pay: 3, every: 'click', perTurn: 1 }, // Once per turn; priced by its payouts (runnerCardValue)
  },
  // Jailbreak
  '30028': {
    takesFromRd: true,
    synergy: { gives: { runs: 1, hq: 1, rd: 1, draw: 0.5 } },
    // Jailbreak: "If successful, draw 1 card and ... access 1 additional card" (the draw a success rider: walkWorth.ts successRiders)
    run: (): RunOptions => {
      return { extraAccesses: 1, successDraws: 1 };
    },
  },
  // Overclock
  '30029': {
    synergy: { gives: { runs: 1 } },
    // Overclock
    run: (): RunOptions => {
      return { bonusCredits: 5 };
    },
  },
  // Sure Gamble
  '30030': { gainOnly: true, printedGain: 9, mulliganKeep: true, synergy: { gives: { econ: 1.5 } } },
  // T400 Memory Diamond
  '30031': {
    synergy: { wants: { draw: 1 } },
    value: { rig: 2 },
    // +1 MU and one more card in hand (and one more point of life against damage)
    runner: state => cardRate(state, 'runner', 'now') * 0.6 + slotsWonBack(state, 1),
  },
  // Mayfly
  // "When this run ends, trash this program." (breakPlans.ts breakPlans prices the trash)
  '30032': { oneUse: true, synergy: { gives: { breakers: 0.5 } }, runFacts: { breaker: { trashedWhenRunEnds: true } } },
  // Smartware Distributor
  '30033': {
    turnIncome: { credits: 1, hosted: true }, // when your turn begins, take 1 from it,
    synergy: { gives: { econ: 1 } },
    value: { rig: 2.5 },
    // A spare click turns into 3 credits paid out over 3 turns, about every other turn
    runner: state => perTurn(state, 0.5 * Math.max(0, 3 * 0.9 - P(K.click)), 'runner'),
    // 1 a turn, so the k-th hosted credit waits k turns (stacking more is worth less and less)
    counters: { credit: (_state, card) => paidOneATurn(counters(card, 'credit')) },
  },
  // Verbal Plasticity
  '30034': {
    takesFromRd: true,
    synergy: { gives: { draw: 1 }, wants: { draw: 1 } },
    value: { rig: 3.5, draws: 1 },
    // One more card the first time each turn it clicks to draw
    runner: state => perTurn(state, PACE.drawTurns * cardRate(state, 'runner', 'later'), 'runner'),
  },
  // HB: Precision Design
  '30035': { usableFrom: ['Archives'], returnsOnScore: true, synergy: { gives: { draw: 0.5 }, wants: { discard: 0.5 }, when: ['onScore'] } },
  // Luminal Transubstantiation
  '30036': { synergy: { gives: { advance: 0.5 }, when: ['onScore'] } },
  // Nico Campaign
  '30037': {
    takesFromRd: true,
    turnIncome: { credits: 3, hosted: true }, // When your turn begins, take 3 credits from this asset
    synergy: { gives: { econ: 2 } },
    value: { keep: 5, econ: 3.5, draws: 1 },
    profile: { load: 9, pay: 3, every: 'turn', perTurn: 1, drawAtEnd: 1 }, // Nico Campaign
    counters: { credit: () => paidOutRate() }, // 3 a turn, no click
  },
  // Ansel 1.0
  '30038': { usableFrom: ['HQ'], synergy: { gives: { bioroid: 1, ice: 1 } } },
  // Brân 1.0
  '30039': { usableFrom: ['HQ'], synergy: { gives: { bioroid: 1, ice: 1 } } },
  // Seamless Launch
  // Seamless Launch: 2 on a card not installed this turn (the engine's target list keeps that limit)
  '30040': { placesOn: 'any', synergy: { gives: { advance: 2 }, when: ['notInstalledThisTurn'] }, placesCounters: () => 2 },
  // Sprint
  '30041': { usableFrom: ['HQ'], takesFromRd: true, synergy: { gives: { draw: 1.5 } } },
  // Manegarm Skunkworks
  '30042': {
    runTimed: true,
    synergy: { gives: { denial: 1, ice: 0.5 } },
    value: { keep: 4, upgrade: [2.5, 2] },
    // Each run here costs the Runner 2 clicks or 5 credits: on the runs its server draws (slot.share), else a remote's
    // and R&D's
    corp: (state, _code, { cost, slot, risk }) => {
      const tax = Math.min(2 * P(K.click), 5);
      const at = (share: number) => perTurn(state, PACE.runs * share * tax, risk) - cost;
      const remote = at(slot?.share ?? PACE.remoteShare);
      const central = at(slot?.share ?? PACE.rdShare);
      return { keep: remote, upgrade: [remote, central] };
    },
    // "Whenever the Runner approaches this server, end the run unless they either spend [click][click] or pay 5[credit]."
    // (6.9.4g): the toll the walk and the Runner's toll readers read
    holdFacts: { approach: { toll: { endRun: true }, unless: { clicks: 2, credits: 5 } } },
  },
  // Jinteki: Restoring Humanity
  '30043': { synergy: { gives: { econ: 0.5 }, wants: { discard: 1.5 } } },
  // Longevity Serum
  '30044': { usableFrom: ['HQ', 'Archives'], takesFromRd: true, synergy: { gives: { discard: 1 }, when: ['onScore'] } },
  // Urtica Cipher
  '30045': {
    accessHit: { where: 'installed', damage: 2, perCounter: 'damage' },
    runTimed: true,
    damageAtOnce: 4,
    // Its damage lands on access, in the Runner's runs only (rules 7.1.3, 7.2.1)
    corpTurnDamage: 0,
    synergy: { gives: { damage: 1.5 }, wants: { advance: 1 } },
    value: { keep: 2 }, // A trap, worth keeping for trap decks
    // 2 net damage plus 1 per advancement, accessed about half the time
    corp: state => ({ keep: 0.5 * damageWorth(state, 3) }),
    // A placed counter: 1 more net damage, accessed about half the time
    placedCounter: (state, card, bluff) => bluff + 0.5 * (damageWorth(state, 3 + card.advancementCounters) - damageWorth(state, 2 + card.advancementCounters)),
  },
  // Diviner
  '30046': { damageAtOnce: 1, synergy: { gives: { ice: 1, damage: 0.5 } } },
  // Karunā
  '30047': { damageAtOnce: 2, synergy: { gives: { ice: 1, damage: 1 } } },
  // Hansei Review
  '30048': { printedGain: 10, synergy: { gives: { econ: 2, discard: 1 } } },
  // Neurospike
  '30049': {
    synergy: { gives: { damage: 1.5 }, wants: { advance: 0.5 }, when: ['scoredThisTurn'] },
    // "Do X net damage, where X is equal to the sum of the printed agenda points on agendas you scored this turn." The text's
    // X read as 0: the points scored this turn so far
    corpTurnDamage: state => turnFlag(state, TurnFlag.agendaPointsScored),
  },
  // Anoetic Void
  '30050': {
    runTimed: true,
    usableFrom: ['HQ'],
    synergy: { gives: { discard: 1, ice: 0.5 } },
    value: { keep: 3, upgrade: [1.5, 0.8] },
    // Pay 2 and 2 cards from HQ to end a run; worth it on a server holding an agenda. Its use is optional and it
    // costs nothing to keep (rez 0), so it is never worth less than 0 to the Corp (a negative worth read the Runner's
    // trash as a loss); its worth as an option on later runs is not priced
    // Installed (slot): each run its server draws that it stops is an access there kept (slot.access), less the use, when
    // the access is worth the use; not installed, the old guesses (half an agenda in a remote, two accesses on a central)
    corp: (state, _code, { agenda, card, slot, risk }) => {
      const use = 2 + 2 * card;
      if (slot) {
        const stops = perTurn(state, PACE.runs * slot.share * Math.max(0, slot.access - use), risk);
        return { keep: stops, upgrade: [stops, stops] };
      }
      return { keep: Math.max(0, 0.5 * agenda - use), upgrade: [Math.max(0, 0.5 * agenda - use), Math.max(0.3, 2 * accessWorth(state, 'any', 'corp') - use)] };
    },
    // "Whenever the Runner approaches this server, you may pay 2 credits and trash 2 cards from HQ. If you do, end the run."
    // A prompt, not a paid ability: its decision stays in promptChain.ts runAnswer; the cost is for the compare of paid uses
    stopper: { cost: { kind: 'creditsAndHq', credits: 2, hqCards: 2 }, effect: { kind: 'endRun' }, where: 'thisServer' },
  },
  // NBN: Reality Plus
  '30051': {
    takesFromRd: true,
    synergy: { wants: { tags: 2 }, when: ['ifTagged'] },
    // "The first time each turn the Runner takes a tag, gain 2 credits or draw 2 cards." (a tag being given, used by
    // none; the credits mode stated)
    tagUse: { from: 'tagGiven', needs: 0, spends: () => 0, does: () => ({ corpCredits: 2 }) },
  },
  // Tomorrowʼs Headline
  '30052': { synergy: { gives: { tags: 1 }, when: ['onScore'] } },
  // Spin Doctor
  '30053': {
    usableFrom: ['Archives'],
    takesFromRd: true,
    synergy: { gives: { draw: 1 } },
    value: { keep: 2, econ: 1.5, draws: 2 },
    // "Remove this asset from the game: Shuffle up to 2 cards from Archives into R&D": a paid ability, so usable in the
    // approach window before an Archives breach (6.9.4e); fired there by corp/rez.ts STOPPER_POLICY, priced by stopGain
    stopper: { cost: { kind: 'removeSelf' }, effect: { kind: 'shuffleArchives', n: 2 }, where: 'any' },
    // Draw 2 when rezzed; later 2 cards back from Archives
    corp: (_state, _code, { cost, card }) => {
      const keep = 2 * card + 0.5 - cost;
      return { keep, econ: keep };
    },
    // Rezzed, its 2 cards are drawn (in HQ, priced there); all it
    // can still do is shuffle up to 2 Archives cards back into R&D: a faceup card a slightly better R&D, a facedown one
    // maybe an agenda the Runner would steal from Archives. With Archives empty it is worth next to nothing. The Corp
    // knows its own Archives cards (an agenda by its points), except one drawn and discarded in a look-ahead: by the odds;
    // a faceup card is open, so both sides read its type; the Runner reads a facedown Archives card at its Archives agenda
    // share (hiddenPool.ts archivesAgendaShare, the owner its Archives breach reads); and, as every asset, the option at
    // one turn's measured risk where it sits (assetRisk)
    spent: (state, viewer, spin) => {
      // The Corp by its own R&D (where a look-ahead discard came from: hiddenPool.ts corpRd, an R&D card's agenda chance); the
      // agendas' points by the viewer's pool
      const agenda = viewer === 'runner' ? archivesAgendaShare(state) : corpRd(state).odds, agendaPoints = hiddenCardOdds(state, viewer).agendaPoints;
      const { faceUp, faceDown } = state.corp.archives;
      const root = pricing().anchor?.root, unseen = root && !corpKnowsRd() ? rdIdsAt(root) : undefined;
      const odds = () => agenda * archivedAgendaLoss(state, agendaPoints) + (1 - agenda) * 0.3 * cardRate(state, 'corp', 'later');
      const known = (c: CardInstance) => (cardDef(c).type_code === 'agenda' ? archivedAgendaLoss(state, cardDef(c).agenda_points ?? 1) : 0.3 * cardRate(state, 'corp', 'later'));
      const worth = [
        ...faceUp.map(known),
        ...faceDown.map(c => (viewer === 'runner' || unseen?.has(c.instanceId) ? odds() : known(c))),
      ].sort((a, b) => b - a);
      if (viewer === 'runner') return 0.3 + (worth[0] ?? 0) + (worth[1] ?? 0);
      return 0.3 + (1 - assetRisk(state, inIcedServer(state, spin))) * ((worth[0] ?? 0) + (worth[1] ?? 0));
    },
  },
  // Funhouse
  '30054': {
    synergy: { gives: { ice: 1, tags: 1, denial: 0.5 } },
    // "When the Runner encounters this ice, end the run unless the Runner takes 1 tag" (6.9.3a)
    // Read by both sides: the walk, and the Runner's plainIcePrice (it takes the tag)
    holdFacts: { encounter: { toll: { endRun: true }, unless: { tags: 1 } } },
  },
  // Ping
  // "When you rez this ice during a run against this server, give the Runner 1 tag"
  '30055': { synergy: { gives: { ice: 1, tags: 1 } }, rezEffect: true, holdFacts: { rezDuringRun: { tags: 1 } } },
  // Predictive Planogram
  '30056': {
    takesFromRd: true,
    synergy: { gives: { econ: 1, draw: 1 }, wants: { tags: 1 }, when: ['ifTagged'] },
    tagUse: {
      // "Resolve 1 of the following. If the Runner is tagged, you may resolve both instead. Gain 3 credits. / Draw 3 cards."
      from: 'hq',
      needs: 1,
      spends: () => 0,
      does: () => ({ corpCredits: 3, corpCards: 3 }),
      without: () => [{ corpCredits: 3 }, { corpCards: 3 }],
    },
  },
  // Public Trail
  '30057': { synergy: { gives: { tags: 1, denial: 0.5 }, when: ['successfulRun'] } },
  // AMAZE Amusements
  '30058': {
    runTimed: true,
    synergy: { gives: { tags: 1 } },
    value: { keep: 2, upgrade: [1.5, 0] },
    // 2 tags whenever the Runner steals from this server
    corp: (state, _code, { cost }) => {
      const tags = tagsWorth(state, 'corp', 2);
      return { keep: 0.3 * tags - cost, upgrade: [0.3 * tags - cost, 0.15 * tags - cost] };
    },
  },
  // Weyland: Built to Last
  '30059': { synergy: { wants: { advance: 2 } } },
  // Above the Law
  '30060': { synergy: { gives: { denial: 0.5 }, when: ['onScore'] } },
  // Clearinghouse
  '30061': {
    damageAtOnce: 1,
    synergy: { gives: { damage: 1 }, wants: { advance: 1 } },
    advancePayload: true,
    // "When your turn begins, you may trash this asset to do 1 meat damage for each hosted advancement counter" (5.6.1d)
    boardDamage: (_state, card) => [{ damage: card.advancementCounters ?? 0, clicks: 0 }],
    corpTurnDamage: turnStartDamage(1),
    // A placed counter: its step in damage
    placedCounter: (state, _card, bluff) => bluff + 0.6 * damageWorth(state, 1),
    value: { keep: 2 }, // Meat damage once advanced
    // About 2 advances (a click and a credit each) for 2 meat damage, if it survives a turn
    corp: (state, _code, { risk, clockReads }) => {
      const advance = 2 * (P(K.click) + 1);
      return { keep: Math.max(0.5, (clockReads ? damageAfterClock(state, 2, 0.6, risk, true) : 0.6 * damageWorth(state, 2)) - 0.5 * advance) };
    },
    // 1 meat damage per counter when it fires
    rezzed: (state, card, rezCost) => (card.advancementCounters > 0 ? damageWorth(state, card.advancementCounters) - rezCost : -1),
  },
  // Ballista
  '30062': { synergy: { gives: { ice: 1 } } },
  // Pharos
  '30063': { counterBonus: true, synergy: { gives: { ice: 1, tags: 0.5 }, wants: { advance: 0.5 } } },
  // Government Subsidy
  '30064': { printedGain: 15, synergy: { gives: { econ: 2 } } },
  // Retribution
  '30065': {
    synergy: { wants: { tags: 1.5 }, when: ['ifTagged'] },
    // "Play only if the Runner is tagged. Trash 1 installed program or piece of hardware." (cardPlans.ts reads it)
    tagUse: { from: 'hq', needs: 1, spends: () => 0, does: () => ({ trashRig: 1 }) },
  },
  // Malapert Data Vault
  '30066': {
    takesFromRd: true,
    synergy: { gives: { draw: 0.5 }, when: ['onScore'] },
    value: { keep: 2, upgrade: [1.5, 0] },
    // Fetch a card of choice from R&D on each score here
    corp: (_state, _code, { card, cost }) => {
      const tutor = 1.5 * card;
      return { keep: 1.2 * tutor - cost, upgrade: [1.2 * tutor - cost, -cost] };
    },
  },
  // Offworld Office
  '30067': { synergy: { gives: { econ: 1 }, when: ['onScore'] }, scoreCredits: 7 },
  // Orbital Superiority
  '30068': {
    damageAtOnce: 4,
    // 4 meat only if the Runner is tagged (read from its tag use)
    corpTurnDamage: state => (state.runner.tags >= ORBITAL_USE.needs ? (ORBITAL_USE.does(state, state.runner.tags).damage ?? 0) : 0),
    synergy: { gives: { tags: 1, damage: 1 }, wants: { tags: 1 }, when: ['ifTagged', 'onScore'] },
    tagUse: ORBITAL_USE,
  },
  // Send a Message
  '30069': { synergy: { gives: { ice: 0.5 }, when: ['onScore'] } },
  // Superconducting Hub
  '30070': { takesFromRd: true, synergy: { gives: { draw: 1 }, when: ['onScore'] } },
  // Regolith Mining License
  '30071': {
    synergy: { gives: { econ: 2 } },
    value: { keep: 6, econ: 4 },
    profile: { load: 15, pay: 3, every: 'click', perTurn: 2 }, // Regolith Mining License
    counters: { credit: () => 1 - payoutClick() / 3 }, // 3 credits per click
  },
  // Palisade
  '30072': { synergy: { gives: { ice: 1 } } },
  // Tithe
  '30073': { damageAtOnce: 1, synergy: { gives: { ice: 1, damage: 0.5, econ: 0.5 } } },
  // Whitespace
  '30074': { synergy: { gives: { ice: 1, denial: 1.5 } } },
  // Hedge Fund
  '30075': { printedGain: 9, synergy: { gives: { econ: 1.5 } } },
  // The Catalyst
  '30076': { synergy: {} },
  // The Syndicate
  '30077': { synergy: {} },
};
