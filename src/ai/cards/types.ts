import type { CardInstance, GameState, Prompt, PromptChoice, SideCode } from '../../core';
import type { Subroutine } from '../../core/scripts/types';
import type { CardProfile } from '../cardProfiles';
import type { CardValue } from '../cardValues';
import type { CorpEffect } from '../effectValues';
import type { CardSynergy } from '../synergyTags';
import type { RunOptions, RunnerMemory } from '../runs';
import type { SubEffect } from '../subroutineCosts';

export type CounterType = 'credit' | 'virus' | 'power' | 'agenda';

/** What a card's own prompt answer reads (prompts.ts todayAnswer, `promptAnswer`). */
export interface PromptAsk {
  state: GameState;
  /** The side answering (the prompt's owner). */
  side: SideCode;
  prompt: Prompt;
  /** The cards the answering Runner has accessed. */
  memory?: RunnerMemory;
}
/**
 * One counter's worth on `card`. `clockReads`: the card is priced on a board whose damage clock reads its damage
 * (CorpEffectContext.clockReads, the keep's gate); a damage counter then prices only what the clock leaves out. False
 * everywhere else, the Runner's trash price (`left`) among them: there the counter keeps its whole damage.
 */
export type CounterWorth = (state: GameState, card: CardInstance, clockReads?: boolean) => number;

/** What corpEffect works out once for every Corp card, before its own formula. */
export interface CorpEffectContext {
  /** Its rez cost, or 0 once rezzed. */
  cost: number;
  /** Priced as an installed card that is rezzed, or about to be (rezzedWorth's rez gate); false in HQ, R&D or the pool. */
  rezzed?: boolean;
  /** Worth to the Corp of scoring a typical agenda from its deck. */
  agenda: number;
  /** Worth of a card in HQ. */
  card: number;
  /** Worth of a tag on the Runner. */
  tag: number;
  /** Risk a Runner turn of losing it, for perTurn: an asset's measured (assetRisk, bare), else 0.06. */
  risk: number;
  /**
   * Where it sits, for a card installed in a root and priced there (effectValues.ts rootSlot); undefined for a card not
   * installed, or one that moves itself. A formula whose worth comes from runs on
   * its own server reads the share and the access here, never a guess of its own; without a slot it keeps its slot guesses.
   */
  slot?: RootSlot;
  /**
   * An installed card the damage clock reads (evaluate.ts corpCardWorth: open, priced on a board, not as `left`): its
   * damage on the Corp's next turn is the clock's (damageClock.ts certainHit), so a formula prices only what the clock
   * does not (damageAfterClock). False for a card not installed, the rez gate (rezzedWorth) and the Runner's trash prices.
   */
  clockReads?: boolean;
}

/**
 * An installed root card's server as its worth reads it (effectValues.ts rootSlot): the server, whether it is HQ, R&D or
 * Archives, the share of the Runner's runs made there (effectValues.ts runShare), and what one access there takes from the
 * Corp in the Runner's points, as the Corp knows it (effectValues.ts slotAccess).
 */
export interface RootSlot {
  server: string;
  central: boolean;
  share: number;
  readonly access: number;
}

/**
 * What a card does at the points of a Runner's turn the hold count walks, as its text says:
 * facts the walk applies to the state it carries (counters, rez flags, tags, credits), never a worth. Read by the hold
 * count (corp/hold.ts). The Runner's run prices (subroutineCosts.ts, iceCosts.ts) read four of them too, so both
 * sides read one place: `breaksHostSubroutine` (botulusBreaks), `runnerTurnStart.counters` (runnerTurnStartCountersOf:
 * botulusBreaks on a Corp-turn board), `hostBypass` (physarumCost)
 * and `encounter` in Funhouse's shape only (a toll that ends the run unless N tags, no threat line: plainIcePrice). The
 * rest stay Corp-only: the Runner's price holds no copy of them (Tranquilizer's `runnerTurnStart.derezHostAt`,
 * Jaguarundi's, Seraph's and Paywall's `encounter`), so reading them would be a new reading.
 */
export interface HoldFacts {
  /**
   * The server whose first encounter with its ice this turn has every subroutine resolve as "Do 1 net damage"
   * (Tsakhia "Bankhar" Gantulga's chosen server, its first encounter there not yet come), or null: corp/hold.ts walkStart.
   */
  firstEncounterSwap?: (state: GameState, card: CardInstance) => string | null;
  /** When the Runner's turn begins (rule 5.7.1): counters it places on itself, then a derez of its host ice once it holds this many (Tranquilizer). */
  runnerTurnStart?: { counters: { kind: CounterType; n: number }; derezHostAt?: number };
  /**
   * When the Runner's turn begins (5.7.1d), it may run this server, at no click and before any
   * action (5.7.1f; Alarm Clock: "When your turn begins, you may run HQ"). The run's first-ice uses are the card's
   * `runFacts.firstIce`. Read by the Corp's next-turn walk only (corp/hold.ts turnStartOf).
   */
  turnStartRun?: { server: string };
  /** When a turn ends: this ice derezzes itself (Lycian Multi-Munition). */
  turnEndDerezSelf?: true;
  /**
   * When the Corp rezzes this ice it chooses the subtypes the ice gains while it stays rezzed, one of these sets
   * (Lycian Multi-Munition: "choose 1 or more subtypes among barrier, code gate, and sentry"). The walk takes the
   * choice that keeps the Runner out (ruling 6).
   */
  rezChoosesSubtypes?: string[][];
  /**
   * An additional cost to rez this ice: the Corp takes 1 bad publicity or removes 1 tag, its choice (Valentão, Piranhas;
   * 1.14.3a). The walk takes the choice worse for the Runner (ruling 6); bad publicity taken during a run fills the fund
   * from the next run on (6.9.1b, 10.6.3a, 10.6.3c).
   */
  rezBadPublicityOrTag?: true;
  /**
   * When the Corp rezzes this ice during a run against its server (Flyswatter, Ping, Bumi 1.0), or, on an identity, any
   * ice of these subtypes during a run (Thunderbolt Armaments): what follows. A choice the Corp makes ("you may trash 1
   * installed trojan") is the Corp's: the walk takes the answer that keeps the Runner out (ruling 6).
   */
  rezDuringRun?: {
    purgeVirus?: true;
    tags?: number;
    corpMayTrashInstalled?: 'trojan';
    /** Net damage the Corp may do as it rezzes the ice (Anemone: for a card trashed from HQ; the walk takes it, ruling 6). */
    netDamage?: number;
    /** Identity: the rezzed ice of these printed subtypes gains this subroutine after its others, for the run (9.8.3e; its +1 strength is not modelled). */
    anyIce?: { subtypes: string[]; gains: string };
  };
  /**
   * When the Runner encounters this ice (6.9.3a). `loses`: credits it loses. `toll`: what happens unless the Runner
   * pays any ONE of `unless`, its choice (Funhouse: the run ends unless it takes 1 tag; Seraph: it loses 3 unless it
   * suffers 2 net damage or takes 1 tag; Jaguarundi: a tag unless it spends a click), active from `threatAtLeast`.
   */
  encounter?: TollFacts;
  /**
   * When the Runner passes this ice (6.9.4a; a bypassed ice is passed too, 6.5.8a), while `if` holds: `does`, in the
   * subroutine vocabulary (Vertigo: with no click remaining, "they cannot steal or trash Corp cards for the remainder of
   * this run"). corp/hold.ts walkIce (WalkIce.passFacts); lost with the ice's abilities (Hush).
   */
  pass?: PassFacts;
  /**
   * The Corp's choice as the Runner encounters this ice (6.9.3a), its own text: `unbreakable` (Anvil: "you may
   * trash 1 of your other installed cards. If you do, the Runner cannot break this ice's printed subroutines for the
   * remainder of this encounter"). corp/hold.ts walkIce (WalkIce.encounterChoice); lost with the ice's abilities (Hush).
   */
  encounterChoice?: { unbreakable?: true };
  /**
   * What each ice protecting this card's server gains while this card is rezzed (a root card's): `resolve` (ZATO
   * City Grid: "When the Runner encounters this ice, choose 1 subroutine on it. You may trash this ice to resolve that
   * subroutine"). A gained ability, so a hushed ice has none (Hush: it cannot gain abilities). corp/hold.ts walkIce.
   */
  serverIceEncounter?: { resolve?: true };
  /**
   * As the Runner approaches this card's server (6.9.4g), the Corp may turn 1 facedown ice in Archives faceup and
   * resolve 1 of its subroutines (Nanisivik Grid). Which facedown cards are ice is hidden from the Runner (RULE-HIDDEN-INFO):
   * each reader prices its own view (WalkBoard.archivesSub: the Runner's walkView from the public count and its pool).
   */
  approachArchivesSub?: true;
  /**
   * When the Runner approaches this card's server (6.9.4g; also with no ice, 6.9.1 "the run moves
   * directly to the Movement Phase"), on a rezzed root card: the same shape as `encounter` (Manegarm Skunkworks: the run
   * ends unless the Runner spends 2 clicks or pays 5 credits). The Runner's readers (iceCosts.ts approachTolls) read only an
   * entry with a `toll`, in the one shape tests/approachFacts.test.ts pins. Room is left for a `corpMay` (a Corp choice
   * at the approach, Anoetic Void), not a member yet.
   */
  approach?: TollFacts;
  /**
   * A Runner card hosted on ice: whenever its host is encountered, if the host is not of `unlessSubtype`, the Runner may
   * pay `creditsPerSubroutine` for each subroutine the host has to bypass it (Physarum Entangler; 6.5.8a).
   */
  hostBypass?: { creditsPerSubroutine: number; unlessSubtype: 'barrier' | 'code gate' | 'sentry' };
  /**
   * "Threat N -> The Runner cannot spend credits while subroutines on this ice are resolving" (Attini,
   * threat 3; 1.17.1a, 9.3.6f: active only at threat N or more). Its nested costs ("unless the Runner pays 2") then cannot
   * be paid (1.16.11, 1.2.2: "cannot" wins), from the pool, the fund or a card's credits alike.
   */
  resolvingNoSpend?: { threatAtLeast: number };
  /**
   * Ice: credits the Runner loses for each printed subroutine on it that it breaks (Gold Farmer: "Whenever the Runner
   * breaks a printed subroutine on this ice, they lose 1 [credit]"): breakPlans.ts breakPlans adds them to each plan's credits.
   */
  breakLoses?: number;
  /** Trashed when the Corp purges virus counters (Physarum Entangler). */
  trashedOnPurge?: true;
  /** A program hosted on ice: a hosted counter of this kind breaks 1 subroutine on its host (Botulus). */
  breaksHostSubroutine?: { counter: 'virus' };
  /**
   * An agenda in the Corp's score area: "When this turn ends, derez `count` pieces of ice protecting that server", the
   * server it was used on this turn kept by the engine in the turn flag `${flag}:${instance id}` (its position in the
   * server list, plus 1) (Lightning Laboratory). With `count` or fewer rezzed there, all of them are derezzed; with
   * more, the Corp picks `count`, and the walk asks each pick (a server holds only if it holds for every pick).
   */
  turnEndDerez?: { count: number; flag: string };
  /** A Runner card: each hosted counter of this kind pays `credits`, no click, during the Runner's turn (Coalescence; 9.5.1). */
  counterCredits?: { counter: 'power'; credits: number };
  /**
   * A Runner card: whenever a run begins (6.9.1c) it places `place` credits on itself; when it holds `takeAllAt` or more,
   * the Runner takes all of them (1.10.4a), trashes it and draws `draw` (Side Hustle).
   */
  runBeginCredits?: { place: number; takeAllAt: number; draw: number };
  /**
   * A Runner card: the first time each turn a run begins (6.9.1c), the Runner may trash 1 of its other installed cards
   * to gain credits equal to that card's printed install cost and draw `draw` ("Knickknack" O'Brian). The walk counts it
   * as a bound (follow-up 4, design answer): the largest printed install cost among the other installed cards, gained
   * with the card kept.
   */
  firstRunTrashForCost?: { draw: number };
  /**
   * A Runner card hosted on ice: whenever its host is rezzed, the Runner gains this many credits (Saci: "Whenever host
   * ice is rezzed or derezzed, gain 3 credits."). The walk reads it where it rezzes a set's ice; a derez is
   * not walked for it.
   */
  hostRezPays?: number;
}

/** HoldFacts.pass: what passing an ice does, while the condition holds (each field one condition, all of them). */
export interface PassFacts {
  if?: { clicksAtMost?: number };
  does: SubEffect[];
}

/**
 * A toll a card charges as the Runner meets it (HoldFacts.encounter, HoldFacts.approach). `unless`'s keys are
 * ALTERNATIVES: the Runner pays any ONE of them, its choice, to avoid the toll (1.16.11b, a nested cost; "unless they
 * either spend [click][click] or pay 5[credit]"), never all of them (tests/approachFacts.test.ts pins it).
 */
export interface TollFacts {
  loses?: number;
  toll?: { endRun?: true; loses?: number; tags?: number };
  unless?: { tags?: number; netDamage?: number; clicks?: number; credits?: number };
  threatAtLeast?: number;
  /** Only while the ice hosts an advancement counter (Mestnichestvo: "you may remove 1 hosted advancement counter. If you do, ..."). */
  whileAdvanced?: true;
}

/**
 * The condition vocabulary of the Runner's run model.
 * Facts only, as the card's text states them: a number, a flag, a named kind; no worth, no function (a credit or click
 * count is what the text charges). Every price stays in the code that reads the field: the run owners (runs.ts and
 * the files peeled from it, docs/code-map.md) and runnerAI.ts, and, through breakPlans, runBypasses, bypassesAhead,
 * iceCost and isTrap, the Corp too.
 */
/** Checked on each ice. `keywordAny`: one of these words, whole and in any case, in the ice's printed keywords;
 * `allSubsEndTheRun`: it has subroutines (plannedSubroutines) and each is exactly "End the run"; `onMark`: it protects the
 * Runner's mark this turn (rules 10.11; Backstitching: "during a run on your mark"). */
export interface IceFits { subtype?: 'barrier' | 'code gate' | 'sentry'; strengthAtMost?: number; keywordAny?: string[]; allSubsEndTheRun?: true; onMark?: true }
/** Checked once on the board: the threat level (the higher agenda score), the Corp's credits. */
export interface BoardWhen { threatAtLeast?: number; corpCreditsAtLeast?: number }
/** What one use spends or what limits its uses: `n` hosted counters a use (usable while it holds `n`); once a run or a
 * turn, by the engine's flag name with `<instance>` for the card's instance id (A-log L10); trashed or removed on use. */
export interface UseCost { counter?: { kind: 'virus' | 'power'; n: number }; once?: { per: 'run' | 'turn'; flag: string }; trashed?: true; removed?: true }
/** One way a card bypasses an ice it encounters (rules 6.5.8a). */
export interface Bypass { when?: BoardWhen; fits?: IceFits; cost: UseCost }
/** An icebreaker's ways of breaking or boosting that the generic plan (boost and break by its script) does not price. */
export interface BreakerFacts {
  trashedWhenRunEnds?: true; // Mayfly
  breaksPerEncounter?: number; // Slap Vandal: 1
  worksOnIceHosting?: string; // Umbrella: only ice that hosts a program with this keyword (trojan)
  boostPerCounter?: { kind: 'virus' | 'power'; strength: number }; // Hantu: a hosted virus counter, +2; Propeller: a power counter, +2
  boostByOwnAbility?: { credits: number; strength: number }; // Hyperbaric: 2 credits place a power counter, +1 strength that stays
  boostPerGripCard?: { strength: number }; // Audrey v2: a grip card trashed, +3
  /** A hosted counter breaks: its script's breakMax a counter (Audrey v2), or, with `creditsPerSubroutine`, any number on
   * an ice that `fits` for that many credits each (Lobisomem on a barrier). */
  breakByCounter?: { kind: 'virus' | 'power'; fits?: IceFits; creditsPerSubroutine?: number };
  boostOnce?: { strength: number; credits: number; when: BoardWhen; once: { per: 'run'; flag: string } }; // Pressure Spike: +9 for 2 at threat 4
  lowerPerStealthCredit?: { strength: number }; // Corsair: -3 a stealth credit
  noEndRun?: { credits: number; fits: IceFits }; // Banner: the subroutines of an ice that fits cannot end the run
  /**
   * A hosted faceup copy of this card, turned facedown, breaks any number of subroutines (the Runner's choice of
   * which, rules 1.15.1) for `creditsPerSubroutine` each, by the card ability at `abilityIndex` (Matryoshka: "Interface ->
   * X credits, turn 1 hosted copy of Matryoshka facedown: Break X subroutines"); the copies turn faceup as the Runner's
   * turn begins. The walk carries the faceup copies in the card's `power` slot (the card holds no power counters).
   */
  breakByHostedCopy?: { creditsPerSubroutine: number; abilityIndex: number };
}
/** A run whose first encountered ice is bypassed for `clicks` (S-Dobrado's run, Alarm Clock's), `option` the RunOptions
 * flag that turns it on (one entry each); `next`: while `when` holds, the second ice for `clicks` more (S-Dobrado). */
export interface FirstIceBypass { option: 'bypassFirst' | 'alarmClock'; clicks: number; next?: { when: BoardWhen; clicks: number } }
/**
 * What another Corp card does to the Runner when it steals an agenda or trashes a Corp card, as printed. Active
 * while the card is the Corp's identity, or installed (and, with `rezzed`, rezzed) and the board meets `when`.
 *  - `damage`: `n`, plus up to `max` of the card's hosted counters of `kind` (Phật: "1 net damage plus 1 for each power
 *    counter removed", up to 2; the Corp's choice, so the most).
 *  - `unless`: "unless they spend [click] and 2[credit]" (Thule; rules 1.16.11b), offered only when all of it can be paid
 *    (1.16.1).
 *  - `firstEachTurn`: "the first time each turn": none once the engine has counted the card's condition this turn
 *    (triggers.ts firstsThisTurn).
 */
export interface AccessToll {
  damage?: { kind: 'net' | 'meat' | 'core'; n: number; plusCounters?: { kind: 'power'; max: number } };
  tags?: number;
  unless?: { clicks: number; credits: number };
  firstEachTurn?: true;
  rezzed?: true;
  when?: BoardWhen;
}
/** A Runner card's reward for a trash (RunFacts.trashReward). */
export interface TrashReward {
  on: 'access' | 'corpCard';
  firstEachTurn?: true;
  credits?: number;
  draws?: number;
  counter?: 'power' | 'virus';
}
/** RunFacts.cardBreaks: a non-icebreaker card's subroutine breaks, each spend kind its own branch in the walk. */
export interface CardBreaks {
  per: number;
  pay: 'counter' | 'trash';
  afterFirst?: true;
  chosenIce?: true;
}
/** RunFacts.trashIce: a card trashed to trash the encountered ice, for `credits`, while its strength is `atStrength` or less. */
export interface TrashIce {
  credits: number;
  atStrength: number;
}
/**
 * RunFacts.keptInstall: an installed card trashed to install one program `from` the stack or the heap, for `credits` and
 * `less` off the program's own cost; `trashProgram`: another installed program trashed as well, unless one was this turn.
 * From the grip (Arissana), the card stays and does it once a turn.
 */
export interface KeptInstall {
  from: 'stack' | 'heap' | 'grip';
  credits: number;
  less: number;
  trashProgram?: true;
}
/** Facts the Runner's run model reads. */
export interface RunFacts {
  /** Its ability installs a program and may be used during a run (Self-modifying Code, Simulchip; Arissana only then). Read by runner/runInstall.ts. */
  installsInRun?: true;
  /** The same ability on an installed card, kept until the ice is known (Self-modifying Code, Simulchip), or from the grip during a run (Arissana). Read by keptInstall.ts. */
  keptInstall?: KeptInstall;
  /** Cards drawn the first time each turn the Runner installs a program (LilyPAD). Read by the card's own entry and, for an install planned in a run, by keptInstall.ts. */
  firstInstallDraws?: number;
  breaker?: BreakerFacts;
  bypass?: Bypass[]; // in order: the first whose `when` and cost apply is the card's use (Malandragem's two modes)
  firstIce?: FirstIceBypass;
  /**
   * A hosted counter of `kind` lowers the encountered ice by `strength` for the encounter (Leech: "Hosted
   * virus counter: The ice you are encountering gets -1 strength for the remainder of this encounter"; the trigger cost is
   * the counter, 1.16.9, used in the encounter's paid ability window, 6.9.3b). Read by breakPlans under PlanView.lowers.
   */
  lowerPerCounter?: { kind: 'virus'; strength: number };
  /**
   * Ice: each card of a type the Corp chooses as the encounter begins, trashed by net damage from this ice's subroutines,
   * does 1 more net damage (Saisentan). Read by subroutineCosts.ts plannedSubroutines as each "Do N net damage" doing up to N more
   * while the grip holds cards of its largest type (the worst case, 10.4.4).
   */
  damageByGripType?: true;
  /**
   * A card ability, not an icebreaker's, that breaks up to `per` subroutines a use. `pay`: what a use costs, a hosted
   * power counter ('counter': Poison Vial, "When it is empty, trash it") or the card itself ('trash': Boomerang, one use).
   * `afterFirst`: only once a subroutine was broken this encounter (Poison Vial). `chosenIce`: only during encounters with
   * the ice the card chose as it was installed (CardInstance.chosenCardId: Boomerang). Read by the walk as a break source
   * (hold.ts breakCardsOf, WalkBoard.breakCards) and by the ice's credit need (iceCosts.ts cardBreaksOn).
   */
  cardBreaks?: CardBreaks;
  /**
   * "[trash]: Trash the ice you are encountering if its strength is 0 or less" (Arruaceiras Crew). Read by the walk as a
   * way past the ice (hold.ts iceTrashersOf, WalkBoard.iceTrashers) and by the credit readers (iceCosts.ts iceTrashOn).
   */
  trashIce?: TrashIce;
  /**
   * What lowers the encountered ice toward `trashIce`: `strength`, for a tag once a turn (Arruaceiras Crew's own) or for the
   * card itself removed from the game as the encounter begins (Devil Charm). Read with `trashIce` only: no break plan is
   * offered the lowered ice (it opens almost nothing the trash doesn't).
   */
  lowerForTrash?: { strength: number; pay: 'tag' | 'removed' };
  /** "Whenever this program fully breaks a piece of ice, place 1 power counter on this program" (Curupira; Lobisomem's
   * code gates: `fits`). Fully broken by this card alone, every subroutine of the encounter (the engine's brokeAllWith,
   * rules 6.5.7a). Read by the walk as a counter its later bypasses and breaks spend (WalkBoard.fullBreakGains). */
  fullBreakGains?: { fits?: Pick<IceFits, 'subtype'> };
  trojan?: { second: 'adds' | 'idle' }; // a trojan: what a second copy on its host does (counterValues.ts trojanHostWorth, input 2)
  faceupAgendaAccess?: { meatDamage: number; tags: number }; // identity: accessing a faceup installed agenda (BANGUN)
  /** What the Runner suffers when it steals an agenda while this Corp card is active (Thule Subsea, Phật Gioan
   * Baotixita). Read by the steal's owner (accessPrices.ts stealHit). */
  stealToll?: AccessToll;
  /** What the Runner suffers when it trashes a Corp card while this one is active: `self`, this card only (Public
   * Access Plaza); `anyInstalled`, any installed Corp card, this one included (Hostile Architecture). Read by the trash's
   * owner (accessPrices.ts trashHit). */
  trashToll?: AccessToll & { of: 'self' | 'anyInstalled' };
  /**
   * What trashing a Corp card gives the Runner while this card is active (the identity, or installed): `on` 'access', a
   * card it is accessing (Loup, Audrey v2); 'corpCard', any Corp card (Demolisher, Solidarity Badge, Cacophony);
   * `firstEachTurn`, the turn's first such trash only; credits gained, cards drawn, one counter placed on this card. Read
   * by the trash's owner (accessPrices.ts trashGain).
   */
  trashReward?: TrashReward;
  hostileNotTrap?: true; // an ambush/hostile asset that does nothing accessed or left (Idiosyncresis; isTrap)
  playsAfterSuccessfulRuns?: string[]; // an event playable only after successful runs on these this turn (Chain Reaction)
  /** The run this card makes is redirected at the approach (RedirectFacts). */
  redirect?: RedirectFacts;
  /**
   * The server this card's run ability attacks, where its `run` entry's `breachAs` breaches another one instead
   * (Eru: Archives, Beatriz: HQ; rules 6.7.4b, 6.9.2-6.9.4: the attacked server's ice is passed, the breach is the other
   * server's). Read off a run by the Corp's stake owner (corp/pools.ts breachRoutes); tests/f252BreachRoutes.test.ts
   * checks it against the engine script.
   */
  attacks?: string;
}

/**
 * "When you would approach `at` (after passing all ice), instead change the attacked server to one of `to`
 * and approach that server" (rules 6.1.2b and d: the attacked server changes directly, the timing step does not; 6.9.4g:
 * the new server's approach conditions are met; 9.9, a replacement). `forced`: no choice (Maintenance Access); else the
 * Runner may stay or pay `stealth` credits from stealth cards for one of `to` (Baker). The Corp has no choice in either. Its
 * reader is the walk's redirect node (walk/traversal.ts arrive), through RunOptions.redirect (runEventOptions).
 */
export interface RedirectFacts {
  at: string;
  to: string[];
  forced: boolean;
  stealth?: number;
  /** Not written in an entry: runEventOptions sets it when the card is a program (its stealth cost is its own ability's). */
  program?: true;
}

/**
 * Everything the AI knows about one card's worth, in one place. What a card does stays in its engine
 * script; this is only how the AI prices it. Every part is optional.
 */
/** One additional rez cost (CardAI.rezPayment): forfeit 1 agenda, trash N cards from HQ, derez another rezzed harmonic ice. */
export type RezExtra = { forfeit: 1 } | { hqTrash: number } | { derezHarmonic: 1 };

export interface CardAI {
  /** Deck-aware synergy tags: what it gives and wants, and when its effect applies (synergyTags.ts). Every card has one. */
  synergy?: CardSynergy;
  /** Hand-set numbers: the fallback when effect values are off or a value loop is cut short (cardValues.ts). */
  value?: CardValue;
  /** Money cards: what they pay out and when (cardProfiles.ts). */
  profile?: CardProfile;
  /** Corp asset or upgrade: its worth from what it does, in credits (effectValues.ts corpEffect). */
  corp?: (state: GameState, code: string, ctx: CorpEffectContext) => CorpEffect;
  /** Runner rig card that isn't an icebreaker: its worth installed, in credits (effectValues.ts runnerEffect). */
  runner?: (state: GameState, code: string, card?: CardInstance) => number;
  /** Corp root card: its worth once rezzed, less the rez cost, where corp() doesn't say (effectValues.ts rezzedWorth). */
  rezzed?: (state: GameState, card: CardInstance, rezCost: number) => number;
  /**
   * A run it starts (run event, run ability): what the card adds to that run (prompts.ts runEventOptions; runs.ts RunOptions).
   * `serverId`: the server run, where the caller knows it (Pinhole Threading reads the other servers' roots).
   */
  run?: (state?: GameState, serverId?: string) => RunOptions;
  /**
   * A run event whose play asks its own questions before the server (Window of Opportunity: its free install, then "choose
   * a server"): the ranking answers those first, a few steps, and prices the run on the board after them, with the play's
   * clicks (runnerAI.ts scoreMain).
   */
  runAfterOwnPrompts?: true;
  /**
   * A Runner card that hosts cards up to `hosts` (Read-Write Share: 4) and whose ability trashes it to shuffle them back.
   * Full, it can host no more and only takes up memory, so the Runner uses that ability (runnerAI.ts readWriteFullShuffle,
   * plan.runnerDebts.fullShareShuffle).
   */
  shuffleWhenFull?: { hosts: number };
  /** One counter on it, by type (counterValues.ts COUNTER_WORTH). */
  counters?: Partial<Record<CounterType, CounterWorth>>;
  /**
   * The first counter of a type on it, in credits, where it is worth more than the later ones (`counters`): it turns an
   * empty breaker back into one that breaks. Read by the step (counterValues.ts counterSteps). Each side pays for it once:
   * the Runner on the card (its ice prices don't move with the count), the Corp in its ice, which reads the real count (its
   * board takes no price for these counters; iceValues.ts stocked, evaluate.ts addRigCard).
   */
  firstCounter?: Partial<Record<CounterType, number>>;
  /** One counter on it worked out from what it turns into. */
  counterFormulas?: Partial<Record<CounterType, CounterWorth>>;
  /** Corp card faceup in Archives that plays again from there: its worth waiting there (read by archivedWorth). */
  archived?: (state: GameState) => number;
  /** Rezzed ice that gains subroutines when the Runner encounters it, by the state now (Starlit Knight): the ones it
   * would gain on the next encounter this run, after its other subroutines, or none if it already has them. Run
   * planning reads them through subroutineCosts.ts plannedSubroutines, so a run is priced against the ice as it will be met. */
  gainsOnEncounter?: (state: GameState, ice: CardInstance) => Subroutine[];
  /**
   * Ice whose printed subroutines say more at a count of hosted advancement counters (Colossus: "If there are 3 or more
   * hosted advancement counters, instead ..."): at `atLeast` or more, the printed subroutines in order read as `labels`,
   * the card's text at that count. Read in one place, subroutineCosts.ts plannedSubroutines, so the walk and the subroutine prices see
   * the ice at its counters (counters are open information, rules 10.2.3a).
   */
  subroutinesAtCounters?: { atLeast: number; labels: string[] };
  /**
   * Advanceable ice that prints a bonus once it hosts this many advancement counters (Pharos: "+5 strength while it has 3
   * or more hosted advancement counters"), read through iceValues.ts counterThreshold. Ice that grows a counter at a time
   * (Tree Line, Logjam) has none.
   */
  counterBonus?: number;
  /** Corp card whose damage can't all land on the Corp's own turn (damageClock.ts damageThreat):
   * the most it can deal there, by the state now. Unset: what its text says (on access, during a run, if tagged: 0). */
  corpTurnDamage?: number | ((state: GameState, card?: CardInstance) => number);
  /** That own-turn damage is core damage (Djupstad Grid, Hypoxia): each lowers the Runner's maximum hand size for the
   * rest of the game (rule 10.4.2c), so a certain hit can lose the game at the discard step (1.7.2b) whatever the grip
   * (damageClock.ts certainUsesOf, coreLosesGame). */
  corpTurnCore?: true;
  /** Its on-score damage fires only on an agenda scored from the root of its own server (Djupstad Grid: "Whenever you
   * score an agenda from the root of this server"): a certain read of it asks whether that server can score
   * (damageClock.ts agendaScorable with a server), not any server. */
  onScoreOwnServer?: true;
  /** Corp upgrade with no effect in the root of a central: every ability of it needs an agenda or another card in its own
   * server's root, and a central's root holds upgrades only (rule 4.6.6e). Its worth there (value.upgrade, corp's
   * upgrade) is 0 or less. Read by simpleCorp.ts: never installed in HQ (engineAction), never rezzed on a run at a central
   * (runRez). Not on a "Remote server only" card, which the rules keep out (tests/cardMarks.test.ts). */
  noEffectInCentral?: true;
  /** Corp card that, while active, does `n` damage of `type` on each successful run on a server protected by ice (Argus
   * Crackdown, a lockdown): the walk takes it as the run is declared successful (WalkBoard.successDamage, 10.4.4). */
  successRunDamage?: { n: number; type: 'net' | 'meat' | 'core' };
  /** Installed Corp card whose own-turn damage is public and needs no draw (Prāna Condenser's counters, Clearinghouse's
   * advancements, Reaper Function): the uses THIS instance has on the Corp's next turn, each its damage and the clicks
   * it takes (0: a "when your turn begins" ability, 5.6.1d). A certain hit in the flatline odds (damageClock.ts certainHit)
   * while the card is rezzed, or known to the Runner and the Corp can pay its rez cost (5.6.1b). */
  boardDamage?: (state: GameState, card: CardInstance) => { damage: number; clicks: number }[];
  /** Credits the Runner pays to stop this card's own-turn damage ("Do 4 meat damage unless the Runner pays 8 credits",
   * a nested cost the Runner chooses to pay, 1.16.11b): read by damageClock.ts certainHit. */
  unlessPays?: number;
  /** Runner rig card that may spend one of its counters, when the Runner breaches one of `servers`, to access 1 more card
   * (Devadatta Drone on R&D; The Twinning on HQ or R&D): accessPrices.ts breachAccesses counts the access on a run there while a counter is left, and charges the
   * counter at its worth (counterValues.ts counterWorth). `most`: up to that many counters a breach, an access each
   * (WAKE Implant: "remove up to 3 hosted power counters to access that many additional cards"); left out, 1.
   * `stock`: a card that keeps placing such counters (The Twinning, WAKE Implant): the counters placed a turn and the breaches
   * a turn that can spend them. Its counters are then priced as a stock (counterValues.ts stockAccesses), each held one at
   * what one more adds, not at a full access. */
  breachAccess?: { servers: string[]; counter: CounterType; most?: number; stock?: { placed: (state: GameState) => number; breaches: (state: GameState) => number } };
  /** Runner rig card whose click ability at `ability` (its script's abilities index) breaches `server` outside a run, for a
   * hosted counter (Cataloguer: "[click], hosted power counter: Breach R&D", rule 6.9.5 breach with no run): the ranking
   * prices the use by the breach owner on the paid board, never walking the server's ice (runnerAI.ts scoreMain,
   * breachWorth.ts abilityBreachWorth). */
  abilityBreach?: { server: string; ability: number; counter: CounterType };
  /** Runner rig card that, on a successful run on `server`, may spend a hosted counter to look at and arrange the top `seen`
   * cards instead of breaching (Cataloguer, R&D, 4). With its own abilityBreach on that server still payable after (a
   * counter and a click left), the line is the best of the `seen` cards accessed by that breach: accessPrices.ts arrangeLineWorth,
   * read by the walk's breach end and the arrange prompt's answer alike. */
  arrangeInstead?: { server: string; seen: number; counter: CounterType };
  /** Agenda with Dividends N: agenda counters placed for each excess advancement counter when it is scored (the Corp
   * may over-advance it; counted scoring leaves it to the Corp at its requirement: winNow.ts). */
  dividends?: number;
  /** Card whose yes/no "use" prompt opens its own next question that names no card (Gaslight: "trash this asset" then
   * "search R&D for an operation"): promptChain.ts followChain follows it like a Dividends agenda's, so "use" is judged
   * after that answer (its seen arrival priced by the chain's owner) on the same footing as "no". Other entries keep the general
   * yes/no case. */
  chainUse?: true;
  /** Card that pays its owner credits when its turn begins (a rezzed Corp card, an installed Runner card): the credits,
   * and whether they are taken from the credits hosted on it (a campaign, Smartware Distributor: no more than it holds).
   * Counted scoring reads it as the Corp's next-turn income (nextTurnMoney.ts knownIncome) and as the Runner's turn-start
   * money (runnerEarnings). `credits` may be read off public state (hosted counters, the Runner's runs, HQ's size, bad
   * publicity; RULE-HIDDEN-INFO): 0 when its condition fails; `most` is set on a read of the most the owner can have
   * (knownIncome 'most'). `may`: the owner may decline it (rules 9.2.8e, 9.6.9), so only that read counts it. */
  turnIncome?: { credits: number | ((state: GameState, card: CardInstance, most: boolean) => number); hosted?: true; may?: true };
  /**
   * Installed card whose own entry (`runner`, `corp`) prices what it does to the installed ice (its strength, a breaker's
   * strength against it, its rez cost), which the ice's price reads from the engine as well: the board pays the larger of
   * the two, never both (iceValues.ts paidOnIce).
   */
  onIce?: true;
  /**
   * Runner card whose own entry pays for one more access on breaches of a server: the part of it that is one turn's
   * accesses there, by server. Read where the board charges the Corp for the same accesses of the Runner's next turn by
   * what it holds (evaluate.ts hqAccessPaid: HQ), so that turn counts once.
   */
  accessTurn?: Partial<Record<'hq' | 'rd', (state: GameState) => number>>;
  /** What it does at the points of the Runner's turn the hold count walks (HoldFacts). */
  holdFacts?: HoldFacts;
  /** What it does on a run, as the Runner's run model reads it (RunFacts). */
  runFacts?: RunFacts;
  /** Upgrade that moves itself to the root of another server (The Holo Man, Mercia B4LL4RD, Vovô Ozetti, Adrian Seis, Isaac
   * Liberdade): worth its keep wherever it sits now, not its server's slot (effectValues.ts rootSlot). */
  movesItself?: true;
  /** Agenda that gains the Corp credits when it is scored (Offworld Office 7): read through cards/index.ts
   * scoreCreditsOf, which no code calls today. */
  scoreCredits?: number;
  /** Agenda that gains the Corp credits when it is forfeited (Greenmail 4): what a forfeit pays back (rezPayment.ts). */
  forfeitCredits?: number;
  /**
   * Corp card with a rez cost paid some way other than credits alone (rules 1.16; its text), read by rezPayment.ts, the
   * one owner of the ways to pay a rez. `forfeitPays`: an alternative way, forfeit 1 agenda to pay that many credits of
   * the rez cost (Biawak 10). `additional`: an additional cost, one of these at the Corp's choice (Plutus: forfeit 1
   * agenda or trash 3 cards from HQ; Bloop: derez another rezzed harmonic ice). The liability ice's additional cost is
   * `holdFacts.rezBadPublicityOrTag`, read there too.
   */
  rezPayment?: { forfeitPays?: number; additional?: RezExtra[] };
  /** Installed Runner card with a click ability that pays credits, one use on the Runner's next turn (nextTurnMoney.ts
   * runnerEarnings): the clicks it costs and the credits it pays. hosted 'cap': no more than the credits hosted on it
   * (Telework Contract); 'add': plus every credit hosted on it (Pennyshaver). perVirus: credits per hosted virus counter,
   * with turnStart counters added as the Runner's turn begins (Fermenter). once: once per turn, or the card is trashed. */
  clickMoney?: { clicks: number; credits: number; hosted?: 'cap' | 'add'; perVirus?: { credits: number; turnStart: number }; once?: true };
  /** Trap whose advancement counters are its effect when the Corp's turn begins (Clearinghouse: meat damage per counter),
   * not a bluff that draws a run: a Runner who has accessed it still faces them (effectValues.ts knownTrap readers). */
  advancePayload?: true;
  /** Ice with an effect of its own when it is rezzed (its text: "When you rez this ice", Ping's tag). */
  rezEffect?: true;
  /** An operation added to the Corp's score area as an agenda worth `points` (rules 1.17.1; Myōshu, Backroom Machinations):
   * read by winNow.ts's count of what this turn can still score, its play conditions the search's. */
  asAgenda?: { points: number };
  /** An agenda that, as it is scored, may add a facedown agenda from Archives to the score area while no Corp card went
   * to Archives this turn (Regenesis): read by winNow.ts's count of what this turn can still score. */
  scoresArchivedAgenda?: true;
  /** An agenda that, as it is scored, may add an agenda from HQ worth up to this many points to the score area (Kingmaking):
   * read by winNow.ts's count of what this turn can still score. */
  scoresHqAgenda?: number;
  /** An advancement counter the Corp may place on an installed card before the Runner accesses it (Pravdivost: the
   * Runner's first successful run of the turn; Vasilisa: each encounter, for `credits`; Syailendra: each encounter at
   * `minHosted` or more hosted advancement counters, and a `subroutine`; Akhet: a subroutine): read once per server by
   * effectValues.ts placedBeforeAccess, so the Runner's access price (trapHit, trapCost) sees the counter.
   * turnStart (La Costa Grid): 1 on a card in its own root as the Corp's turn begins (placedBeforeAccess skips it; the
   * Corp's rez timing and root worth read it: rezTiming.ts, effectValues.ts turnStartPlacerWorth). Where the counter can land is placesOn. */
  placesAdvancement?:
    | { when: 'firstSuccessfulRun' }
    | { when: 'encounter'; credits: number; minHosted?: number; subroutine?: true }
    | { when: 'subroutine' }
    | { when: 'turnStart' };
  /**
   * Where this card's advancement counters can land (rules 1.18.2, 1.18.3): 'advanceable', only on a card that can be
   * advanced ("a card you can advance"); 'any', on any installed card (Seamless Launch, Mitosis, La Costa Grid's root,
   * Akhet's subroutine), so a facedown card with counters need not be an agenda or an advanceable card; 'ice', on ice only.
   * On every Corp card that places advancement counters (tests/cardMarks.test.ts lists the pool's marks); read by the
   * Runner's belief of what an advanced facedown card is.
   */
  placesOn?: 'advanceable' | 'any' | 'ice';
  /** Clicks one use gives beyond the click it costs (Nanomanagement: gain 2, 1 to play it), the most it can give where
   * conditional (Wage Workers; an identity's: the first operation of a turn while it is flipped, Nebula), read by winNow.ts's count of what this turn can still score. Absent: 0. Only clicks this
   * action phase can spend (Otto Campaign's come as the turn begins; Luminal Transubstantiation's can't score). */
  clicksGiven?: number;
  /** Cards one use installs from HQ for the one click it costs (Top-Down Solutions: 2): each past the first saves a click in
   * winNow.ts's count of what this turn can still score. */
  installsFromHq?: number;
  /** Its payoff counts the remotes with a card in the root and ice (Flood the Market, Fully Operational): 3+ copies in the starting decklist turn on the wide step (simpleCorp deckCountsIcedRoots). */
  countsIcedRoots?: boolean;
  /**
   * An identity that takes a card back from Archives each time the Corp scores ("Whenever you score an agenda, you may add 1
   * card from Archives to HQ": Precision Design). Deck traits count it as 3 copies of the card it brings back, while the deck
   * holds one (the deck trait rule; corp/deckPlan.ts widePlanDeck).
   */
  returnsOnScore?: boolean;
  /**
   * Its ability trades agendas for advancement counters (Moon Pool): it trashes up to `trash` cards from HQ, then reveals
   * facedown Archives cards, one counter on an installed card for each agenda revealed, up to the entry's placesCounters
   * (the one statement of the counter count). Its line needs an
   * installed agenda to take the counters and an agenda in HQ or facedown in Archives to trade (simpleCorp agendaCounters).
   * `steps` names the card's prompt steps for each part.
   */
  agendaCounters?: { trash: number; steps: { trash: string; reveal: string; place: string } };
  /** Its text pays more while its own server has no ice ("if this server is not protected by ice": Federal Fundraising, Warm Reception, Hearts and Minds). */
  bareBonus?: boolean;
  /** The most advancement counters one use can place on a card that can be scored this turn, on this board (Flood the
   * Market: one per remote with a card in its root and ice), read by winNow.ts's count of what this turn can still score
   * (countersOneUsePlaces). Absent: 0 (counters only on ice, as a turn begins, or on a
   * card that can't be scored this turn). tests/cardMarks.test.ts lists the pool's marks. */
  placesCounters?: (state: GameState) => number;
  /** A trap's worth of one counter placed on it by an effect, `bluff` the generic trap's run drawn (placedCounterWorth). */
  placedCounter?: (state: GameState, card: CardInstance, bluff: number) => number;
  /** A rezzed card whose rez effect is done: its worth on the board as `viewer` knows it (Spin Doctor; corpCardValue). */
  spent?: (state: GameState, viewer: SideCode, card: CardInstance) => number;
  /** Advanceable ice: what it is worth to the Corp from its counter threshold on beyond what it costs the Runner to get past
   * (Syailendra's encounter placements), read by the ice counter owner (iceValues.ts counteredCost). */
  thresholdWorth?: (state: GameState, card: CardInstance) => number;
  /** Runner card: the AI's answer to a prompt its own text asks (one home for the Runner's per-card answers).
   * prompts.ts todayAnswer reads it at one point, after the server choice, in the chain's order; undefined leaves the
   * prompt to the rest of the chain (the many-card build, then try each answer). Only Runner cards have one: the Corp's
   * per-card answers and the cases with no card to live in (AirbladeX's prevent_damage step, the server choice, Manegarm
   * answered by the Runner) stay in prompts.ts. */
  promptAnswer?: (ask: PromptAsk) => PromptChoice | undefined;
  /** What this card's prompt shows the Runner besides its face-up cards (runner/prompt.ts): `inPlace`, the
   * key of the prompt's data naming a card it shows by its text, or a list of cards it had the Runner look at,
   * whose places the Runner knows (MuslihaT's top card, Cataloguer's 4);
   * `stackTop`, the card text looks at or reveals the top of the Runner's own stack, so the stack cards its prompt shows
   * face up are the top ones, in stack order (Blueberry!™ Diesel's top 2, The Class Act's next card, Prognostic
   * Q-Loop's revealed card). A search shows its cards but not their places: no fact. */
  promptShows?: { inPlace?: string; stackTop?: true };
  /** Programs hosted on this card install without a click (Madani): runnerRigValue prices them with the click kept. */
  freeInstallHosted?: true;
  /** Its hosted Runner cards are played or installed from it later, as from the grip (Bling, Madani): addRigCard counts each at
   * its held worth; another host's are worth nothing there, its entry prices them (Read-Write Share). */
  playsHosted?: true;
  /** Its hosted copies of itself are worth what each would be in the grip (Matryoshka's, each a later break), and
   * it covers ice (rigCoverage) only while it hosts one: its breaks spend a copy. */
  hostsCopies?: true;
  /** An identity that clears tags: `tags` tags' worth with it, `turnLoss` a Corp turn's loss; tagsWorth takes the lower. */
  tagClear?: (state: GameState, tags: number, turnLoss: number) => number;
  /** What the Corp does with this card against a Runner holding tags (TagUse). Every Corp card that uses, needs or
   * spends the Runner's tags has one; the tag clock (evaluate.ts tagLoss) reads only this, never the ifTagged flag. */
  tagUse?: TagUse;
  /** A Corp identity that lowers its win target as it scores (Issuaq Adaptics: a power counter, 1 point less to win, on
   * a score of an agenda not installed or advanced this turn): the progress a score of the installed `agenda` now adds beyond
   * its points. A fact, never a price (progress, valueModel.ts, prices the counters). Read by winNow.ts's win bound and its
   * search key. */
  scoreProgress?: (state: GameState, agenda: CardInstance) => number;
  /** Runner card whose hosted credits pay programs' costs during runs and no general cost (the engine's paysFor takes purpose
   * 'program' and not an install, play or trash: Trickster Taka, Mantle; rules 1.10.4b). Not "pays programs only, ever": a
   * card may pay other named costs outside runs (Mantle: hardware), which the run sums do not read. The walk counts them in
   * their own sum, `programs` (walk/runCredits.ts runCreditKind, through its callers), spent by a break plan only (breaks,
   * boosts, a stealth part: both cards are Stealth). The engine owns the membership: tests/r284ProgramCredits.test.ts sweeps
   * every Runner script's paysFor on a live run against this flag. */
  programRunCredits?: true;
  /** Agenda that does damage when stolen ("When this agenda is scored or stolen, do 2 net damage": Fujii Asset Retrieval;
   * Sting!: X net damage, X from the score areas): the net or meat damage a steal does now (effectValues.ts stealDamage). */
  stealDamage?: (state: GameState) => number;
  /** What accessing the card does to the Runner, from its "When the Runner accesses this" sentence and the "If" sentences
   * after it (effectValues.ts accessHit). `where`: the sentence's own limit ('notArchives': "anywhere except in Archives",
   * Byte!, Behold!; 'installed': "while it is installed", accessed in a remote; 'rezzed': "while it is rezzed", Angelique).
   * `pay`: the credits the Corp must pay for it. `damage`: net or meat damage, `damageIf` only when the Runner is tagged
   * (Esca) or the card is rezzed (Mavirus). `perCounter`: plus 1 damage (Urtica Cipher) or 1 tag (Chekist Scion) for each
   * hosted advancement counter, or 'coreX' X core damage, X the hosted counters (Cerebral Overwriter, rule 10.4.4).
   * `tags`: tags given; `credits`: credits the Runner loses (from the credit pool). */
  accessHit?: {
    where?: 'notArchives' | 'installed' | 'rezzed';
    pay?: number;
    damage?: number;
    damageIf?: 'tagged' | 'rezzed';
    perCounter?: 'damage' | 'tags' | 'coreX';
    tags?: number;
    credits?: number;
  };
  /** Program trashed when the run it is used in ends (Mayfly: "When this run ends, trash this program"; evaluate.ts isOneUse). */
  oneUse?: true;
  /** Corp card that fires during a run ("Whenever the Runner approaches/passes/encounters/steals/accesses/breaches", "a run
   * on this server", "When the Runner approaches/breaches/accesses"): rezzed in the run's window (effectValues.ts runTimed). */
  runTimed?: true;
  /** Credits the card's text gains outright ("Gain N credits" at the start of a sentence: Hedge Fund 9, Sure Gamble 9): a
   * money card's gross gain (valueModel.ts moneyGain, handValues.ts playedWorth). */
  printedGain?: number;
  /** An event that only gains credits or draws cards, as it is played ("Gain N credits", "Draw N cards" first, no other cost): a set-up
   * play of a steal line (runner/stealLine.ts). */
  gainOnly?: true;
  /** "Draw 1 card for each [click] you have remaining": best on the turn's first click (turnPlanner.ts firstClickDraw). */
  drawsPerClick?: true;
  /** A program best on the turn it is installed (Gauss's +3 strength, Euler's 0-credit break): it waits for a turn that uses it (landingTurn.ts). */
  landingTurn?: true;
  /** "When you install this program, search ... for 1 ... program" and install it (Muse). Counted by effectValues.ts searchDeck. */
  installSearch?: true;
  /** An identity that installs a program or hardware discarded to hand size, with no click (Magdalene Keino-Chemutai). Read by landingTurn.ts. */
  discardInstall?: true;
  /** Counters the card puts on itself when installed ("When you install this resource, load 12 credits onto it": Red Team;
   * Devadatta's 2 power counters): handValues.ts loadedWorth. */
  installLoads?: { n: number; counter: 'credit' | 'virus' | 'power' };
  /** The most net, meat or core damage the card does in one go ("plus 1 damage for each" counts 2 more): effectValues.ts
   * cardDamage. */
  damageAtOnce?: number;
  /** Zones the card has an ability usable from ("from HQ", "from Archives": Petty Cash): winNow.ts usableSources. */
  usableFrom?: ('HQ' | 'Archives')[];
  /** Card whose text draws or reaches into R&D: the no-self-deck guard simulates it (prompts.ts takesFromRd, corp/legal.ts). */
  takesFromRd?: true;
  /** Runner card a mulligan keeps as early econ ("gain N", "load N"): promptCards.ts mulligan. */
  mulliganKeep?: true;
  /** Agenda that cannot be scored the turn it is installed (Vulnerability Audit; the engine's cannotScoreTurn, set as it is
   * installed): winNow.ts leaves an HQ copy out of what this turn can still score. */
  noScoreInstallTurn?: true;
  /** A Corp card that can stop a run at its approach (StopperFacts): its cost and effect, read by corp/rez.ts STOPPER_POLICY. */
  stopper?: StopperFacts;
  /** An agenda worth other than its printed points as the Corp scores it now (Megaprix Qualifier: 1 more with another copy in
   * a score area): cards/index.ts scoredPointsOf, read by winNow.ts's score lines. */
  scoredPoints?: (state: GameState, card: CardInstance) => number;
  /** An agenda worth this many points to the Runner as it is stolen from anywhere but Archives (Project Vacheron: 0 while
   * its 4 counters last, rule 10.3.1 counts the score area as it stands): cards/index.ts stolenPointsOf, read where a
   * steal's points are counted (accessPrices.ts, breachWorth.ts, corp/rez.ts, winNow.ts). */
  stolenPoints?: number;
}

/**
 * A Corp card whose paid ability can stop a run in the approach window (6.9.4e; Anoetic Void's at the
 * approach, 6.9.4g). Facts only, as the card's text states them: no worth, no function, and never a gate (legality is
 * the engine's `canUse`). The Corp's run stoppers (corp/rez.ts stopReadings) read `cost` and `effect` through one policy
 * keyed by the cost (STOPPER_POLICY: trashBioroid and trashSelf priced against the let-in by stopGain;
 * counter and removeTag on today's gates); a new stopper in a new set adds an entry here, not a branch there
 * (RULE-SET-RUN-STOPPERS). The Runner's walk reads the `endRun` ones
 * (walk/stoppers.ts serverStoppers, gathered by runner/walkView.ts) as the Corp's choice at the server.
 */
export interface StopperFacts {
  cost: StopperCost;
  effect: StopperEffect;
  /** Which server the card may be used on, by its text: the attacked server is its own (`thisServer`, Event Horizon,
   * Anoetic Void), another (`anotherServer`, The Red Room, B-1001), or any. A fact for later readers, not a gate. */
  where: 'thisServer' | 'anotherServer' | 'any';
}
/** What one use spends, by the card text. */
export type StopperCost =
  | { kind: 'counter'; counter: 'power' | 'agenda'; n: number } // a hosted counter (The Red Room, Perfect Recall, Proprionegation)
  | { kind: 'trashSelf' } // the card itself (Event Horizon)
  | { kind: 'removeSelf' } // the card itself, removed from the game (Spin Doctor)
  | { kind: 'trashBioroid'; n: number } // rezzed bioroids in the root of or protecting the attacked server (LEO Construction)
  | { kind: 'removeTag'; n: number } // the Runner's tags (B-1001)
  | { kind: 'creditsAndHq'; credits: number; hqCards: number }; // credits paid and cards trashed from HQ (Anoetic Void)
/** What the use does to the run. `protectedTitles` and the redirect's target keep the words of the run flags they set
 * (RunState.protectedTitles; RunState.redirectToHq for a redirect to HQ), so the run/turn flags change maps one to one. */
export type StopperEffect =
  | { kind: 'endRun' }
  | { kind: 'redirect'; to: 'archives' | 'hq' } // the Runner moves to the outermost position of that server (Proprionegation)
  | { kind: 'protectedTitles' } // the Runner cannot steal or trash copies of a revealed card this run (Perfect Recall)
  | { kind: 'shuffleArchives'; n: number }; // up to n Archives cards shuffled into R&D before the breach (Spin Doctor)

/** One effect of a tag use (TagUse.does, TagUse.without). Facts only, never a price: each kind is priced by its
 * owner where it is read. Today's readers (a translation at today's prices): `trashRig` in Retribution's hand
 * plan (cardPlans.ts, trashedCardCost); `damage` in Mindscaping's and Orbital Superiority's corpTurnDamage; `runnerCredits`
 * and `corpCredits` in Bigger Picture's hand plan; `freeRez` in freeRez.ts pendingFreeRezzes. The other kinds are stated
 * for the balance steps and read by nothing yet. */
export interface TagUseEffect {
  trashRig?: 1; // trash 1 installed Runner card (Retribution): trashedCardCost
  damage?: number; // damage dealt, meat or net (damageWorth does not tell them apart)
  coreDamage?: number; // core damage dealt (Jaguarundi, during a run: the run model's)
  endRun?: 1; // the run ends (Lamplighter, during a run: the run model's runnerTagsAtLeast)
  runnerCredits?: number; // credits the Runner loses
  corpCredits?: number; // credits the Corp gains
  corpCards?: number; // net cards the Corp gains in HQ
  runnerPoints?: number; // agenda points taken from the Runner's score area
  corpPoints?: number; // the card added to the Corp's score area as an agenda worth this (Backroom Machinations)
  /** an agenda the Corp installs from the Runner's score area (IP Enforcement): its advancement counters, printed
   * advancement requirement and printed points, all public */
  corpAgenda?: { counters: number; cost: number; points: number };
  freeRez?: number; // installed ice rezzed ignoring all costs (Unleash): freeRez.ts's readers
  advance?: number; // advancement counters placed (Greasing the Palm)
  install?: number; // a card installed from HQ ignoring all costs (Synapse Global)
}

/**
 * What the Corp does with this card against a Runner holding n tags. Facts only; never a price. Every function reads
 * PUBLIC facts only (counts, credits, score areas, counters, tags; never the contents of HQ or R&D or a facedown card's
 * identity), because the Runner's view reads them for cards it cannot see (RULE-HIDDEN-INFO). Every function is closed
 * form in n and finite at n = Infinity (win-now passes Infinity): no loop to n, a min before any product with n.
 */
export interface TagUse {
  /** where the tag is used: on the Corp's own turn from HQ (an operation), the identity, the Runner's score area or as the
   * agenda is scored; or not on the Corp's turn: during a run (ice), on access, or as a tag is given (tagGiven) */
  from: 'hq' | 'identity' | 'runnerScoreArea' | 'onScore' | 'run' | 'access' | 'tagGiven';
  /** tags the use needs (1 for "play only if the Runner is tagged"; 0 for a use on a tag being given) */
  needs: number;
  /** tags it removes (IP Enforcement: X; Bigger Picture: the useful count) */
  spends: (state: GameState, n: number) => number;
  /** what it does with n tags */
  does: (state: GameState, n: number) => TagUseEffect;
  /** the card's best use with no tag, if it has one; several modes: a reader takes the best (Predictive Planogram) */
  without?: (state: GameState) => TagUseEffect | TagUseEffect[];
  /** False records that today's tag clock does not count
   * this card (the ifTagged flag's set did not hold it: Mindscaping, Greasing the Palm, Oracle Thinktank), so play stays
   * identical; the first balance step decides it. Unset: the clock counts the card (a new set's entry counts by default). */
  clock?: false;
}
