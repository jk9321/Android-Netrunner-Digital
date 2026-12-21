import { CardInstance, GameState, activePrompt, cardDef, findCardAnywhere, getCardDefinition } from '../core';
import { runDestination } from '../core/engine/priority';
import type { PromptChoice } from '../core/types/prompts';
import { RunFlag, runFlagOf } from '../core/engine/flags';
import { STEAL_COST_STEP, stealCost } from '../core/engine/actions/run';
import { certainInArchives, hiddenFromRunner, isAdvanceable } from '../core/engine/helpers';
import { firstsThisTurn } from '../core/engine/triggers';
import { archivesAgendaShare, hqMix, sureHqCodes, zoneAgendaOdds } from './hiddenPool';
import { accessDamage, agendaOdds, damageWorth, placedBeforeAccess, stealDamage } from './effectValues';
import { stealWins } from './valueModel';
import { P, plan } from './pricing';
import { arrangeInsteadOf, stolenPointsOf } from './cards';
import type { AccessToll, RedirectFacts } from './cards/types';
import { K } from './params';
import { BLOCK, type IcePrice, payOrTank, runFactsOf, spendCost, tagCost, total } from './subroutineCosts';
import { bestBreakPlan, runBudget } from './breakPlans';
import { approachCost, bioroidClicks, bypassesAhead, icePrice, unrezzedDamageRisk } from './iceCosts';
import { accessTrap, eachRdPlace, isAgendaCode, isTrap, remoteAgendaOdds, rootDeny, rootTrapShare, sureHqTraps, unseenTraps } from './serverOdds';
import { accessSteal, accessTag, accessTrash, arrangeLineWorth, breachAccesses, breachedServer, type BreachPurse, canPaySteal, fire, freshStealTolls, hurtPrice, knownWins, rdWin, serverDeny, spendOn, spentBoard, type StealAt, stealHit, stealSet, stealTax, stealWorth, tollCards, tollDamage, trapCost, trapHit, trashNet, UNSEEN_AGENDA, unseenAgendas, unseenSteal, useTolls } from './accessPrices';

/**
 * What the Runner AI knows about runs. It only reads public information:
 * rezzed ice, rezzed cards and advancement counters. Unrezzed ice and
 * unrezzed root cards are guesses.
 */

/** Cards the Runner has already accessed (instance id -> card code), so it doesn't keep checking them. */
export type RunnerMemory = Map<string, string>;

/**
 * What one access in HQ or R&D costs the Runner in traps, worked out once per serverWorth call.
 * `unseen`: an access to a place the Runner knows nothing of: each trap still unaccounted for (unseenTraps, the same hidden
 * pool as the agenda odds) that springs in the zone, at its cost (trapCost), over the unseen count agendaOdds divides by,
 * so the agenda share and the trap share of one access come from one pool (a trap that does nothing in the zone, Urtica
 * in a central, still counts in that pool, at 0). Deck-aware (as the remote root's trap share). `known`: a card the Runner knows is there (an R&D mark, a sure HQ trap), at
 * its own cost, as a remembered remote trap is. `hq`: one random HQ access, the sure traps at their share of the hand and the
 * rest at the unseen price, as hqAgendaOdds counts agendas (hqKnown; the sure traps are inside its sure non-agendas, so
 * they are not counted twice). Named approximations: under a breach a trap already accessed is
 * still in the sure part, priced on the whole hand; an R&D share whose card may have left is priced by its mark and is
 * also in the pool; each access is priced on the same Corp credits and grip, so a second Byte! is charged as if the
 * Corp could pay 4 again and as if the first had not cut the grip.
 */
interface CentralTraps {
  unseen: number;
  known: (code: string) => number;
  hq: () => number;
}

function centralTraps(state: GameState, zone: 'hq' | 'rd', grip: number, purse?: BreachPurse): CentralTraps {
  const costs = new Map<string, number>();
  const known = (code: string): number => {
    let c = costs.get(code);
    if (c === undefined) costs.set(code, (c = isTrap(code) ? trapCost(state, code, 0, zone, grip, purse) : 0));
    return c;
  };
  const { unseen: count } = agendaOdds(state);
  const unseen = count > 0 ? unseenTraps(state).traps.reduce((n, c) => n + known(c), 0) / count : 0;
  const hq = (): number => hqMix(state, () => sureHqTraps(state).reduce((n, c) => n + known(c), 0), rest => rest * unseen);
  return { unseen, known, hq };
}

/**
 * Run scoring in the model's units (Jeff's rule): stealing p points is
 * worth what they add to the Runner's score on the point clock, plus a share
 * of what they would have added to the Corp's (an agenda stolen is one the
 * Corp doesn't score). The share is larger in a remote, where the Corp is
 * about to score it. The shares: the entries denyRemote and denyCentral. `taken`: the points the steal adds to the
 * Runner's score now (stolenPointsOf: Project Vacheron's 0), `points` the printed ones the Corp is denied.
 */

/**
 * The R&D accesses priced card by card from what the Runner remembers (rules
 * 7.4.7a: R&D is accessed from the top down): a remembered card counts by
 * the share of its possible places this position is, the rest of each place
 * by the odds for an unseen card. Remembered non-agendas are worth nothing
 * here, so a second run on the same top cards is not worth making; a remembered
 * trap costs what it does there, and an unseen place costs the unseen trap
 * price (`traps`: centralTraps, R-181).
 */
function rdWorth(state: GameState, accesses: number, odds: number, central: number | ((k: number) => number), from = 0, grip = state.runner.grip.length, traps?: CentralTraps, purse?: BreachPurse, noSteal = false, tolled?: ReadonlySet<string>): number {
  let value = 0;
  eachRdPlace(
    state,
    from,
    accesses,
    (e, share, i) => {
      const def = getCardDefinition(e.code);
      // A marked agenda through the steal's owner, its additional cost on the purse (rules 1.16.10a-b); one
      // that wins pays it at no price and takes no 'when stolen' damage (10.3.1a, c)
      // An access after others of this breach reads a steal toll on what they may have spent (prior)
      const agenda = { instanceId: e.id ?? '', cardCode: e.code } as CardInstance;
      if (def.type_code === 'agenda') value += noSteal ? 0 : share * accessSteal(state, 'rd', agenda, stealWorth(state, def.agenda_points ?? 1, P(K.denyCentral), stolenPointsOf(e.code, 'rd')), stealHit(state, 'rd', agenda, grip, purse, { tolled, prior: i - from }), purse, stealWins(state, stolenPointsOf(e.code, 'rd'))).net;
      // A remembered trap at this place costs its share of what it does here (Byte! seen on top)
      else if (traps) value -= share * traps.known(e.code);
    },
    (i, seen) => {
      value += Math.max(0, 1 - seen) * (odds * (typeof central === 'number' ? central : central(i - from)) - (traps?.unseen ?? 0));
    },
  );
  return value;
}

/**
 * A rig card's breach ability used now (CardAI.abilityBreach: Cataloguer's "[click], hosted power counter: Breach R&D"):
 * a breach with no run, so no ice is passed and no run ability applies (rule 6.9.5; the engine's breachOutsideRun), priced
 * by the breach owner (serverValueWin, with the breach-time accesses of breachAccesses) on `paid`, the board with the
 * ability's cost paid. An earlier successful run there this turn is the repeat serverValue reads (the same top card, unless
 * it changed); a top card the Runner has seen is priced as what it is (R&D marks).
 */
export function abilityBreachWorth(paid: GameState, server: string, memory?: RunnerMemory): { value: number; win: number } {
  const extra = breachAccesses(paid, server);
  const priced = serverValueWin(paid, server, extra.accesses, memory);
  return { value: priced.value - extra.cost, win: priced.win };
}

/**
 * What is still to come in a breach under way (rules 7.3.4: candidates are chosen one at a time until none is left),
 * as counts and the cards the Runner has seen, never which unseen card comes next: the root cards not chosen yet, how
 * many more cards the zone gives (7.3.5: the random access limit is set when the breach begins; 7.3.5c: a chosen
 * candidate counts toward it) and, for R&D, how far down the next one is (7.4.1c, 7.4.7: top down).
 */
export interface BreachRest {
  /** The breach under way (breachRest): its root cards not chosen yet, its zone's accesses left, the cards chosen. */
  under?: { root: Set<string>; zoneLeft: number; chosen: Set<string> };
  /** The walk's end board's purse at the access, read in place of accessCredits and accessClicks. */
  purse?: BreachPurse;
  /**
   * The walk's end that cannot steal or trash (its row 19, "the Runner cannot
   * steal or trash"): every steal and trash worth 0, an unseen root card's asset term 0, a known trap priced by what it does
   * (the access still happens), the rezzed cards' hits and BANGUN's kept (runner/walkWorth.ts endParts: min(0, that)).
   */
  noSteal?: boolean;
  /** The first-each-turn tolls (by card code) this breach has already used: none charged again. */
  tolled?: ReadonlySet<string>;
}

function breachRest(state: GameState): BreachRest | undefined {
  const run = state.activeRun;
  if (!run?.breached || !run.breach) return undefined;
  // The card a prompt is about is being accessed now: not still to come
  const prompt = activePrompt(state);
  const current = prompt && 'cardInstanceId' in prompt ? prompt.cardInstanceId : undefined;
  return {
    under: {
      root: new Set(run.breach.root.filter(id => id !== current)),
      zoneLeft: run.breach.zoneLeft,
      chosen: new Set([...run.breach.chosen, ...(current ? [current] : [])]),
    },
  };
}

/**
 * One random HQ access to an agenda, in the steal's worth: the agendas the Runner surely knows are there each at its own
 * points and steal damage (as rdWorth prices a marked R&D agenda), the cards it doesn't know at the
 * unseen odds times `central` (hqKnown's counts, 10.2.2b, 1.12.3).
 */
function hqAgendaWorth(state: GameState, odds: number, central: number, grip: number, purse?: BreachPurse, at: StealAt = {}): number {
  // Each sure agenda through the steal's owner, its additional cost on the purse (rules 1.16.10a-b)
  const sure = (k: { agendas: number }) =>
    sureHqCodes(state).filter(isAgendaCode).slice(0, k.agendas).reduce((n, c) => {
      const agenda = { instanceId: '', cardCode: c } as CardInstance;
      return n + accessSteal(state, 'hq', agenda, stealWorth(state, getCardDefinition(c).agenda_points ?? 1, P(K.denyCentral), stolenPointsOf(c, 'hq')), stealHit(state, 'hq', agenda, grip, purse, at), purse, stealWins(state, stolenPointsOf(c, 'hq'))).net;
    }, 0);
  return hqMix(state, sure, unseen => unseen * odds * central);
}

/**
 * The trashes of one breach on one purse, spent once. The best net trash first (each priced
 * on the board its purse leaves), then the best of the rest on what that one leaves, until none is worth a credit or none
 * can be paid. The steal taxes were spent before (serverWorth: a steal is forced, rule 1.17.3d). The credits only a trash
 * of one card can use are read for each card as the engine has them (purseCredits), not spent from the purse.
 */
function purseTrashes(state: GameState, cards: CardInstance[], purse: BreachPurse, grip: number, tolled0?: ReadonlySet<string>): number {
  let value = 0;
  let left = cards;
  let board = spentBoard(state, purse);
  let at = purse;
  // A first-each-turn toll (Hostile Architecture) is charged on the first trash taken, not on every one after
  let tolled = tolled0;
  while (left.length) {
    let best: { card: CardInstance; net: number; after: BreachPurse; used: string[] } | undefined;
    for (const card of left) {
      const t = accessTrash(board, card, at, grip, tolled);
      if (t && t.net > 0 && (!best || t.net > best.net)) best = { card, ...t };
    }
    if (!best) break;
    value += best.net;
    if (best.used.length) tolled = new Set([...(tolled ?? []), ...best.used]);
    at = best.after;
    board = spentBoard(state, at);
    left = left.filter(c => c !== best.card);
  }
  return value;
}

/** The share of the Runner's unseen agendas (its pool, whole points: 1.17.1) whose steal wins; the mean's when the pool is empty. */
const winFrac = (state: GameState, points: number): number => {
  const { each } = unseenAgendas(state);
  if (!each.length) return stealWins(state, points) ? 1 : 0;
  return each.filter(p => stealWins(state, p)).length / each.length;
};
/** Where serverWorth writes the chance its breach steals the game (10.3.1c), for serverValueWin. */
interface BreachWin {
  win: number;
}
function serverWorth(state: GameState, serverId: string, extraAccesses: number, memory: RunnerMemory | undefined, repeat: number, rest?: BreachRest, grip = state.runner.grip.length, out?: BreachWin): number {
  const server = state.corp.servers[serverId];
  const odds = serverId === 'hq' ? zoneAgendaOdds(state).hq : serverId === 'rd' ? zoneAgendaOdds(state).rd : agendaOdds(state).odds; // by zone (hiddenPool.ts zoneAgendaOdds); facedown Archives the pool's
  const { points } = unseenAgendas(state);
  const under = rest?.under;
  const purse = rest?.purse;
  const tolled = rest?.tolled;
  const noSteal = !!rest?.noSteal;
  if (noSteal) fire('noSteal');
  // The chance the breach steals the game, 1 less the chance no steal does; `fw` the share of
  // the unseen agendas whose steal wins where the stand-in's additional cost can be paid (none on an end that cannot steal)
  const fw = noSteal || !canPaySteal(state, serverId, UNSEEN_AGENDA, purse) ? 0 : winFrac(state, points);
  let miss = 1;
  const central = noSteal ? 0 : unseenSteal(state, serverId, P(K.denyCentral), purse, grip, { tolled });
  // With a steal toll on the board, a central's k-th access reads it after k earlier steals (StealAt.prior)
  const tolls = !noSteal && freshStealTolls(state, tolled).length > 0;
  const centralAt = (k: number) => (k === 0 ? central : unseenSteal(state, serverId, P(K.denyCentral), purse, grip, { tolled, prior: k }));
  let value = 0;
  if (serverId === 'rd') {
    // In a breach: the cards left to the random access limit, from below the ones already chosen (a count only)
    const traps = centralTraps(state, 'rd', grip, purse);
    const c = tolls ? centralAt : central;
    value = under ? rdWorth(state, under.zoneLeft, odds, c, state.corp.rd.filter(c => under.chosen.has(c.instanceId)).length, grip, traps, purse, noSteal, tolled) : rdWorth(state, 1 + extraAccesses, odds, c, 0, grip, traps, purse, noSteal, tolled);
    if (!noSteal) miss = 1 - rdWin(state, under ? under.zoneLeft : 1 + extraAccesses, odds * fw, under ? state.corp.rd.filter(c => under.chosen.has(c.instanceId)).length : 0, purse);
  }
  else if (serverId === 'hq') {
    const unchosen = under ? state.corp.hq.filter(c => !under.chosen.has(c.instanceId)).length : state.corp.hq.length;
    const accesses = under ? under.zoneLeft : 1 + extraAccesses;
    // Each access less what a trap there would do (centralTraps), outside the hqRepeat debt's factor
    const traps = unchosen === 0 ? 0 : centralTraps(state, 'hq', grip, purse).hq();
    const repeatFactor = plan().runnerDebts.hqRepeat ? 0.5 ** repeat : 1;
    if (tolls && unchosen > 0) {
      // Each access priced after the ones before it (StealAt.prior)
      value = 0;
      for (let k = 0; k < Math.min(accesses, unchosen); k++) value += hqAgendaWorth(state, odds, centralAt(k), grip, purse, { tolled, prior: k }) * repeatFactor - traps;
    } else {
      const steals = noSteal ? 0 : hqAgendaWorth(state, odds, central, grip, purse, { tolled });
      value = unchosen === 0 ? 0 : Math.min(accesses, unchosen) * (steals * repeatFactor - traps);
    }
    if (unchosen > 0 && !noSteal) {
      const win = hqMix(state, k => sureHqCodes(state).filter(isAgendaCode).slice(0, k.agendas).filter(c => knownWins(state, 'hq', c, purse)).length, rest => rest * odds * fw);
      miss = (1 - Math.min(1, win)) ** Math.min(accesses, unchosen);
    }
  }
  else if (serverId === 'archives') {
    if (repeat > 0 || noSteal) return 0;
    const faceUp = state.corp.archives.faceUp.filter(c => cardDef(c).type_code === 'agenda' && !under?.chosen.has(c.instanceId));
    // Facedown cards are ones the Corp chose to put there (discards,
    // Hansei Review); a Corp rarely chooses an agenda, with or without ice there
    const share = archivesAgendaShare(state);
    // A facedown card the Runner surely knows is what it is (a known agenda a sure steal), the rest unseen
    const known = certainInArchives(state).map(([code, n]) => ({ n, def: getCardDefinition(code), c: { instanceId: '', cardCode: code } as CardInstance }));
    const unseen = state.corp.archives.faceDown.length - known.reduce((n, k) => n + k.n, 0);
    // The agendas it surely steals here are one set (Archives is accessed whole, 7.3.2), priced by the
    // set's owner (stealSet): each step on the purse and grip the steps before it left; where some order reaches 7
    // (10.3.1c) the unseen ones add nothing, else they add their odds
    const knownAgendas = known.filter(k => k.def.type_code === 'agenda');
    // M4: the order stealSet tries first: the cheapest additional costs first, then the most points (an unpayable one last)
    const sureCards = [...faceUp, ...knownAgendas.flatMap(k => Array<CardInstance>(k.n).fill(k.c))]
      .map(c => ({ c, tax: stealTax(state, serverId, c, purse) ?? Infinity }))
      .sort((x, y) => x.tax - y.tax || (cardDef(y.c).agenda_points ?? 1) - (cardDef(x.c).agenda_points ?? 1))
      .map(x => x.c);
    const set = stealSet(state, serverId, sureCards, purse, grip, 0, tolled);
    miss = set.won ? 0 : (1 - Math.min(1, share * fw)) ** Math.min(P(K.archivesUnseenCap), unseen);
    value = set.value + (set.won ? 0 : Math.min(P(K.archivesUnseenCap), unseen) * share * unseenSteal(state, serverId, 0, purse, grip, { tolled }));
  }
  if (repeat > 0 && server.isRemote) return 0;
  // Counters the Corp may still place on an advanceable root card before the access (Pravdivost, Vasilisa, Syailendra,
  // Akhet); a placing subroutine is broken where the Runner has a plan for one subroutine of that ice
  const placed = placedBeforeAccess(state, serverId, ice => bestBreakPlan(state, ice, 1) !== null);
  const placedOn = (card: CardInstance) => card.advancementCounters + (placed > 0 && isAdvanceable(card) ? placed : 0);
  // On the walk's purse, one purse spent once over the root. A known steal's additional cost is paid
  // first, because the steal is forced unless the Runner declines that cost (rules 1.17.3d, 1.16.10a); the trashes are
  // priced after the loop on what the steals leave (purseTrashes). `at` and `board`: the purse left and its board.
  // The purse is spent only by a steal the Runner takes (accessSteal: a declined one leaves it)
  let at = purse;
  let board = state;
  const trashes: CardInstance[] = [];
  // A steal that wins (10.3.1c) is the game: its cost paid at no price where payable, no damage (accessSteal's
  // `wins`), and the breach's win chance is 1 where it is taken
  // The root's steals read the tolls this breach has not used (red team F3)
  let rootTolled = tolled;
  const steal = (card: CardInstance, worth: number): { net: number } => {
    if (noSteal) return { net: 0 };
    const wins = stealWins(state, stolenPointsOf(card.cardCode, serverId));
    const hit = stealHit(state, serverId, card, grip, at, { tolled: rootTolled });
    const taken = accessSteal(at ? board : state, serverId, card, worth, hit, at, wins);
    if (!wins && hit.used?.length) {
      const cost = stealCost(state, card);
      if (taken.net > 0 || (!cost.clicks && !cost.credits)) rootTolled = useTolls(rootTolled, hit);
    }
    if (wins && taken.net > 0) miss = 0;
    if (at && taken.after && taken.after !== at) {
      at = taken.after;
      board = spentBoard(board, at);
    }
    return taken;
  };
  for (const card of server.root) {
    if (under && !under.root.has(card.instanceId)) continue;
    if (card.faceUp && cardDef(card).type_code === 'agenda') {
      // A faceup agenda: a sure steal, public to both sides. Under BANGUN it costs 2 meat damage and a tag;
      // installed faceup by its own text (Sacrifice Zone Expansion, rules 3.2.3a) it costs nothing extra
      const bangun = runFactsOf(state.corp.identity.cardCode)?.faceupAgendaAccess;
      if (bangun && grip < bangun.meatDamage) return 0; // the grip after the ice's damage, as below (rule 10.4.4)
      const stolen = steal(card, stealWorth(state, cardDef(card).agenda_points ?? 1, P(K.denyRemote), stolenPointsOf(card.cardCode, serverId)));
      // On the purse, BANGUN's tag is priced at the access's clicks and the credits the steal left. BANGUN hits on the access, so whether the steal is taken, declined or can't be paid
      const tag = bangun ? (at ? accessTag(board, at, at.pool) : tagCost(state)) : 0;
      value += stolen.net - (bangun ? damageWorth(state, bangun.meatDamage, false, grip, true) + bangun.tags * tag : 0);
      continue;
    }
    // Seen by the engine's mark too (hiddenFromRunner: runnerKnows, set on access), as the one hidden-card
    // pool counts it, so a reader without the Runner AI's map (a Corp model of the Runner, a test) never prices a known
    // card as unknown while the pool has taken it out
    if (!card.isRezzed && (memory?.has(card.instanceId) || !hiddenFromRunner(card))) {
      // Seen it: only worth coming back to trash it, and never into a known trap. On an end that cannot steal
      // or trash the access is already made, so the trap is priced by what it does
      if (accessTrap(card.cardCode)) {
        if (!noSteal) return 0;
        value -= trapCost(state, card.cardCode, placedOn(card), 'remote', grip, purse);
        continue;
      }
      // An agenda left behind (its additional cost to steal unpaid, Méliès City Luxury Line): back for it when it can pay
      if (cardDef(card).type_code === 'agenda') {
        value += steal(card, stealWorth(state, cardDef(card).agenda_points ?? 1, P(K.denyRemote), stolenPointsOf(card.cardCode, serverId))).net;
        continue;
      }
      if (noSteal) continue;
      if (purse) trashes.push(card);
      else value += trashNet(state, card, serverId, undefined, grip, tolled);
    } else if (!card.isRezzed) {
      const agenda = remoteAgendaOdds(state, server, card);
      // Not an agenda: a trap (Urtica: 2 net damage plus its counters) or an asset to trash; none where the root
      // holds only an upgrade (runnerRootKinds; a trap is an asset, isTrap)
      const trapShare = rootTrapShare(state, card, agenda, 'check');
      if (!noSteal) miss *= 1 - Math.min(1, agenda * fw);
      const steal = noSteal ? 0 : unseenSteal(state, serverId, rootDeny(card), purse, grip, { tolled: rootTolled });
      value += agenda * steal - trapShare * trapHit(state, card.advancementCounters, grip, purse, placed) + (noSteal ? 0 : 1 - agenda - trapShare);
    } else {
      // A rezzed card that hurts on access (Angelique Garza Correa: 2 meat if the Corp pays 2) costs
      // what it does (trapCost; it is public). Its trash is offered only after its damage (7.3.4), so none after a flatline
      // (10.4.4)
      value -= trapCost(state, card.cardCode, placedOn(card), 'rezzed', grip, purse);
      if (accessDamage(state, card.cardCode, placedOn(card), 'rezzed') > grip || noSteal) continue;
      if (purse) trashes.push(card);
      else value += trashNet(state, card, serverId, undefined, grip, tolled);
    }
  }
  if (out) out.win = Math.min(1, Math.max(0, 1 - miss));
  return at ? value + purseTrashes(board, trashes, at, grip, tolled) : value;
}

/** What accessing this server is worth to the Runner right now. */
export function serverValue(state: GameState, serverId: string, extraAccesses = 0, memory?: RunnerMemory, rest?: BreachRest, grip?: number): number {
  return priceServer(state, serverId, extraAccesses, memory, rest, grip);
}

function priceServer(state: GameState, serverId: string, extraAccesses: number, memory: RunnerMemory | undefined, rest: BreachRest | undefined, grip: number | undefined, out?: BreachWin): number {
  const server = state.corp.servers[serverId];
  if (!server) return 0;
  // The run in progress is already listed (as not yet successful): only earlier runs count
  const earlier = state.activeRun ? state.runsThisTurn.slice(0, -1) : state.runsThisTurn;
  // RULE-REPLACE-DONT-STACK: a run that failed here earlier this turn does not zero the server: the walk prices what ended it on the board it left (the ice it rezzed, a stopper
  // spent). A repeat is an earlier successful run only: a failed run accessed nothing
  const repeat = earlier.filter(r => r.server === serverId && r.successful).length;
  if (earlier.some(r => r.server === serverId && !r.successful)) fire('failed');
  // Priced in credits on the point clock
  return serverWorth(state, serverId, extraAccesses, memory, repeat, rest, grip, out);
}

/**
 * serverValue and the chance its breach wins the game (1 less the chance no steal wins, each access and root card taken
 * apart, so in [0, 1]). Read by the walk's end worth (walkWorth.ts endParts), which charges a line's
 * spends only in the share that does not win.
 */
export function serverValueWin(state: GameState, serverId: string, extraAccesses = 0, memory?: RunnerMemory, rest?: BreachRest, grip?: number): { value: number; win: number } {
  const out: BreachWin = { win: 0 };
  const value = priceServer(state, serverId, extraAccesses, memory, rest, grip, out);
  return { value, win: out.win };
}

/**
 * The Runner's answer at an access,
 * from the owners the walk prices the breach with, on the access board's purse (`purseOf`: runner/walkWorth.ts accessPurse,
 * through runnerPorts; asked only at those two prompts). The trash (an access_trash prompt with a trash cost and no
 * alternatives; rules 1.19.2, 7.1.5) or the additional cost to steal (the engine's STEAL_COST_STEP prompt; 1.16.10a-b, 1.17.3d) is taken iff its net plus the
 * rest of the breach on the purse it leaves beats the rest of the breach on the purse as it is: `rest` is breachRest, the
 * card answered already chosen, so a spend that leaves a better card unpaid is declined. Undefined for any
 * other prompt (a trash with alternatives, Carnivore's or Gourmand's, stays on the generic chain).
 */
export function accessAnswer(state: GameState, purseOf: (state: GameState) => BreachPurse, memory?: RunnerMemory): PromptChoice | undefined {
  const prompt = activePrompt(state);
  const run = state.activeRun;
  if (!prompt || !run) return undefined;
  const trash = prompt.kind === 'access_trash' && prompt.trashCost !== null && !prompt.alternatives?.length;
  // A steal toll's own prompt (Thule Subsea: spend [click] and 2[credit], or take 1 core damage), ids pay and no
  const toll = prompt.kind === 'effect_choice' && prompt.source.step !== STEAL_COST_STEP ? runFactsOf(prompt.source.cardCode)?.stealToll : undefined;
  const tollAsk = !!toll?.unless && prompt.kind === 'effect_choice' && TOLL_OPTIONS.every(id => prompt.options.some(o => o.id === id));
  // A rig card's "arrange instead of breaching" ask (CardAI.arrangeInstead), yes or no
  const arrangeAsk = prompt.kind === 'effect_choice' && !!arrangeInsteadOf(prompt.source.cardCode) && prompt.options.some(o => o.id === 'yes') && prompt.options.some(o => o.id === 'no');
  if (!trash && !tollAsk && !arrangeAsk && !(prompt.kind === 'effect_choice' && prompt.source.step === STEAL_COST_STEP)) return undefined;
  const purse = purseOf(state);
  fire('answer');
  const rest = breachRest(state);
  const breached = breachedServer(run);
  if (breached !== run.server) fire('instead');
  const restWorth = (p: BreachPurse, tolled?: ReadonlySet<string>) => serverValue(state, breached, run.extraAccesses, memory, { ...rest, purse: p, ...(tolled?.size ? { tolled } : {}) });
  const takes = (net: number, after: BreachPurse, used?: string[]) => net > 0 && net + restWorth(after, used?.length ? new Set(used) : undefined) > restWorth(purse);
  if (arrangeAsk) {
    // The walk's breach end (walkWorth.ts endParts) against the same line: the breach as it prices it, on this purse
    const extra = breachAccesses(state, breached);
    const breach = serverValueWin(state, breached, run.extraAccesses + extra.accesses, memory, { ...rest, purse }).value - extra.cost;
    const line = arrangeLineWorth(state, breached, purse.clicks);
    return { kind: 'effect_choice', optionId: line !== undefined && line > breach ? 'yes' : 'no' };
  }
  if (prompt.kind === 'access_trash' && prompt.trashCost !== null && !prompt.alternatives?.length) {
    const card = findCardAnywhere(state, prompt.cardInstanceId);
    const trash = card && accessTrash(state, card, purse);
    return { kind: 'access_trash', trash: !!trash && takes(trash.net, trash.after, trash.used) };
  }
  if (prompt.kind === 'effect_choice' && prompt.source.step === STEAL_COST_STEP) {
    const agenda = findCardAnywhere(state, prompt.source.instanceId);
    if (!agenda) return undefined;
    const deny = serverDeny(state, breached);
    const points = cardDef(agenda).agenda_points ?? 1;
    const taken = stolenPointsOf(agenda.cardCode, breached);
    const hit = stealHit(state, run.server, agenda, state.runner.grip.length, purse);
    const steal = accessSteal(state, run.server, agenda, stealWorth(state, points, deny, taken), hit, purse, stealWins(state, taken));
    return { kind: 'effect_choice', optionId: takes(steal.net, steal.after ?? purse, hit.used) ? 'steal' : 'no' };
  }
  if (tollAsk && toll?.unless && prompt.kind === 'effect_choice') {
    const source = findCardAnywhere(state, prompt.source.instanceId);
    if (!source) return undefined;
    return { kind: 'effect_choice', optionId: tollPays(state, run.server, source, toll, purse, (p, g) => (g < 0 ? 0 : serverValue(state, breached, run.extraAccesses, memory, { ...rest, purse: p }, g))) ? 'pay' : 'no' };
  }
  return undefined;
}

/** A steal toll's prompt ids (the engine's Thule Subsea flow, parhelion/corp/identities.ts): pay its `unless`, or take its hit. tests/rd246StealToll.test.ts pins them. */
export const TOLL_OPTIONS = ['pay', 'no'] as const;

/**
 * Pay an `unless` steal toll (Thule) or take it, at its prompt. The prompt comes before the rest of
 * this steal's hit resolves: the engine resolves the identity's ability first, then the installed cards', then the
 * agenda's own "when stolen" (rules 9.2.8d: the Corp's order; the engine's activeCards order), and has already counted
 * this steal for every first-each-turn condition. So both answers are priced on the whole pending hit: the stolen agenda's
 * own damage (the last card the Runner scored) and every other active steal toll, a first-each-turn one pending iff this
 * steal is the turn's first (its count exactly 1). Pay: the click and credits (stealTax on the purse; 1.16.1, the engine
 * asks only when all of it can be paid) and the pending hit; take: the pending hit and the toll's own, each with the rest
 * of the breach at the grip it leaves (`rest`). Pays on a tie.
 */
function tollPays(state: GameState, serverId: string, source: CardInstance, toll: AccessToll, purse: BreachPurse, rest: (p: BreachPurse, grip: number) => number): boolean {
  const unless = toll.unless!;
  const grip = state.runner.grip.length;
  const stolen = state.runner.scoreArea[state.runner.scoreArea.length - 1];
  let n = stolen ? stealDamage(stolen.cardCode, state) : 0;
  let core = 0;
  let tags = 0;
  for (const t of tollCards(state, 'stealToll')) {
    if (t.card.instanceId === source.instanceId || (t.toll.firstEachTurn && firstsThisTurn(state, t.code) !== 1)) continue;
    const d = tollDamage(t);
    n += d;
    if (t.toll.damage?.kind === 'core') core += d;
    tags += t.toll.tags ?? 0;
  }
  const own = tollDamage({ card: source, toll });
  const ownCore = toll.damage?.kind === 'core' ? own : 0;
  const tag = () => tagCost(state);
  fire('toll');
  const take = -hurtPrice(state, n + own, core + ownCore, tags + (toll.tags ?? 0), grip, tag) + rest(purse, grip - n - own);
  const tax = stealTax(state, serverId, UNSEEN_AGENDA, purse, { clicks: unless.clicks, credits: unless.credits, gripToBottom: 0 });
  if (tax === null) return false;
  // Lethal either way at the Corp's most (Phật's counters are its choice): pay, the least damage, so it needs its most
  if (n > grip) return true;
  const pay = -tax - hurtPrice(state, n, core, tags, grip, tag) + rest(spendOn(purse, unless), grip - n);
  return pay >= take;
}

/**
 * What one more access in this server's zone is worth on this board: serverWorth with the access
 * limit one higher, less at the limit (rules 7.3.5b: an additional access applies as the breach begins). In a breach the
 * limit is the breach's own (`zoneLeft`), so an R&D access is the next position down (7.4.7a) and HQ's is capped by the
 * cards not yet chosen; before it, the run's extra accesses. The one price the extra-access answers read (Mary, Rotary),
 * the same the generic breach chain reads through runRestWorth (Mercury, Devadatta Drone, Cupellation).
 */
export function extraAccessWorth(state: GameState, serverId: string, memory?: RunnerMemory): number {
  const extra = state.activeRun?.extraAccesses ?? 0;
  const rest = breachRest(state);
  if (rest?.under) return serverValue(state, serverId, extra, memory, { ...rest, under: { ...rest.under, zoneLeft: rest.under.zoneLeft + 1 } }) - serverValue(state, serverId, extra, memory, rest);
  return serverValue(state, serverId, extra + 1, memory) - serverValue(state, serverId, extra, memory);
}

/** A run's worth at most this over the click's price is no gain (rounding in the walk's sums): reader 1's rule (runner/read.ts), and the run an answer begins (prompts.ts scoreOutcome). */
export const NOTHING = 1e-9;

export interface RunOptions {
  /**
   * The question gathers no Corp run stoppers (runner/walkView.ts gatherRun): the Runner's line with the stoppers left
   * out, as the tests compare it (the old Corp's rez model read it so; its port went with it).
   */
  noStoppers?: boolean;
  bonusCredits?: number;
  extraAccesses?: number;
  /** Tread Lightly: what each unrezzed ice's rez cost is increased by (the card's entry holds the amount, 30012), so it's less likely to be rezzed. */
  rezTax?: number;
  /** Worth (in credits) the run's card adds if the run is successful, beyond the breach. */
  successBonus?: number;
  /** Cards the run's card draws if the run is successful (Jailbreak): a success rider, priced by walkWorth.ts successRiders at cardRate. */
  successDraws?: number;
  /**
   * Credits the Runner gains if the run is successful (Clean Getaway; Red Team's `take`). R-193: the gain is
   * one number, walkWorth.ts successGain (with `successTake`), priced by the walk on the credit owner's slide at the
   * success end's pool (EndParts.payoff) and carried on the success end board by runOutcome and the ranking's row.
   */
  successCredits?: number;
  /**
   * Credits the Runner gains when the run ends, successful or not (Raindrops Cut Stone: "When that run ends ... gain
   * 3"): walkWorth.ts cardGain, on every end of the card's run, after any breach (so not in the access's purse).
   */
  endCredits?: number;
  /** Credits gained per credit the Corp loses on success, up to `upTo`, sized at the end's Corp credits (Transfer of Wealth: 3, 2 each). */
  successTake?: { upTo: number; per: number };
  /** The installed card the success credits leave (Red Team's hosted credits), by instance id. */
  successFrom?: string;
  /** Aircheck: only the run's own credits can be spent, not the pool. */
  poolLocked?: boolean;
  /** Eru, Beatriz: a successful run breaches this server instead (with extraAccesses there). */
  breachAs?: string;
  /** The run card's redirect at the approach (its entry's runFacts.redirect, runEventOptions; the walk's redirect node). */
  redirect?: RedirectFacts;
  /** S-Dobrado: the first ice encountered is bypassed. */
  bypassFirst?: boolean;
  /** Alarm Clock's run under way (bypassesAhead, from the run's effects): the first ice encountered can be bypassed for 2 clicks. Never planned. */
  alarmClock?: boolean;
  /** Shred: the first time the Corp would end the run, it goes on unless the Corp trashes X cards from HQ (X: the server's root); the walk's WalkBoard.firstEnd. */
  firstEndUnless?: 'hqTrashRoot';
  /** Window of Opportunity: a rezzed ice is derezzed as the run begins. */
  derezOne?: boolean;
  /** Privileged Access, Burner: a successful run breaches nothing (its worth is successBonus). */
  noBreach?: boolean;
  memory?: RunnerMemory;
}

/**
 * Each ice's way past on one run, with the tanks together survived (rules 9.8.7b, 10.4.4): icePrice, and while the
 * rezzed ice's tank damage adds up to more than the grip, the tank whose break costs least more per card saved is
 * broken instead (its `noDamage` price). Null when no choice leaves the damage within the grip.
 */
export function runPrices(state: GameState, ices: CardInstance[]): Map<string, IcePrice> | null {
  const prices = new Map(ices.map(ice => [ice.instanceId, icePrice(state, ice)] as const));
  const damageOf = () => ices.reduce((n, ice) => n + (ice.isRezzed ? prices.get(ice.instanceId)!.damage ?? 0 : 0), 0);
  for (let damage = damageOf(); damage > state.runner.grip.length; damage = damageOf()) {
    const options = ices
      .filter(ice => ice.isRezzed && prices.get(ice.instanceId)!.noDamage)
      .map(ice => {
        const p = prices.get(ice.instanceId)!;
        return { ice, alt: p.noDamage!, extra: (total(p.noDamage!) - total(p)) / (p.damage ?? 1) };
      })
      .sort((a, b) => a.extra - b.extra);
    if (options.length === 0) return null;
    prices.set(options[0].ice.instanceId, options[0].alt);
  }
  return prices;
}

/**
 * What the rest of a run in progress is still worth to the Runner: the breach, less what the ice still ahead will cost to get past
 * (none if some of it can't be). A choice made during a run (pay or end the run, gain credits, derez or skip
 * an ice further in) changes this; the board alone never saw it, only that the run was still going.
 */
export function runRestWorth(state: GameState, memory?: RunnerMemory): number {
  const run = state.activeRun;
  if (!run || run.isJackedOut) return 0;
  // Nothing stolen or trashed for the rest of this run (the engine's RunFlag.cannotStealOrTrash: Trebuchet's trace): the
  // breach is worth nothing (row 19's noSteal, the walk's end board)
  if (runFlagOf(run, RunFlag.cannotStealOrTrash) > 0) return 0;
  if (run.breachInstead === 'none') return 0; // R-207's 'none' case: no breach follows, so no server worth
  const server = state.corp.servers[run.server];
  if (!server) return 0;
  const pos = run.icePosition;
  // Ice not yet passed: further in, and the one being approached (an encounter in progress is priced by its own answer).
  // With the Runner's position empty, server.ice[pos] is the ice just outward of it, already passed (rules 6.2.4, 6.2.6b)
  const ahead = server.ice.filter((_, i) => pos === null || i < pos || (i === pos && run.phase === 'approach_ice' && !run.positionEmpty));
  let credits = 0;
  let lost = 0;
  let damage = 0;
  const prices = runPrices(state, ahead);
  if (!prices) return 0; // a flatline on the way in whatever is broken (10.4.4)
  for (const ice of ahead) {
    const price = prices.get(ice.instanceId)!;
    if (total(price) === BLOCK) return 0;
    credits += price.credits;
    lost += price.value + (ice.isRezzed ? 0 : unrezzedDamageRisk(state, ice));
    if (ice.isRezzed) damage += price.damage ?? 0;
  }
  // Once the breach has begun, only what is still to come (the cards already accessed, and the one a prompt is about, are
  // priced by their own answers: counted here too they were a double count, the 0.8 in scoreOutcome partly hiding it)
  if (damage > state.runner.grip.length) return 0; // a flatline on the way in (10.4.4)
  // No way in past the bank (1.16.1: a cost that can't be paid in full can't be paid): the rezzed ice ahead, outermost
  // first, is paid from runBudget; an ice whose priced break the money left can't pay is let through instead where its
  // subroutines allow (payOrTank: tankPrice, its damage within the grip), else the run ends short of the breach; then the server's
  // approach toll from what is left (approachCost, the clicks after the bioroids' click breaks). The ice the run bypasses
  // (bypassesAhead, as iceCreditsAhead reads it) takes nothing. So the rest of a run is priced on money the Runner has, and
  // never falls as the bank grows
  const skip = ahead.some(ice => ice.isRezzed) ? bypassesAhead({ ...state, activeRun: { ...run, encounter: null } }, ahead, !!run.encounter) : new Set<string>();
  const rezzed = ahead.filter(ice => ice.isRezzed && !skip.has(ice.instanceId));
  let left = runBudget(state);
  for (const ice of [...rezzed].reverse()) {
    const price = prices.get(ice.instanceId)!;
    const way = payOrTank(state, ice, price, left, damage);
    if (!way) return 0;
    left -= way.credits;
    credits += way.credits - price.credits;
    lost += way.value - price.value;
    damage += (way.damage ?? 0) - (price.damage ?? 0);
  }
  if (!approachCost(state, runDestination(run), state.runner.clicks - bioroidClicks(state, rezzed), left, true)) return 0;
  // The server the run breaches (breachedServer), not the attacked one
  return Math.max(0, serverValue(state, breachedServer(run), run.extraAccesses, memory, breachRest(state), state.runner.grip.length - damage) - spendCost(state, credits) - lost);
}

