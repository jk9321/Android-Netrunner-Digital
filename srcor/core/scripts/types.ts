import { CardInstance, SideCode } from '../types/card';
import { EffectSource, PromptChoice } from '../types/prompts';
import { CardInstance as Card } from '../types/card';
import { EncounterState, GameState, RunState } from '../types/state';

export interface EffectContext {
  state: GameState;
  /** The card whose ability is resolving. */
  card: CardInstance;
  side: SideCode;
  /** For operations and events: played from HQ or the grip (Petty Cash cares). */
  playedFromHand?: boolean;
}

export type EffectAnswer = Extract<PromptChoice, { kind: 'effect_choice' | 'effect_cards' }>;

/**
 * Scripted behavior for one card, keyed by card code in the registry.
 * Hooks mutate the state directly and may queue prompts; when a prompt is
 * answered, onPromptAnswer is called with the step name the script chose.
 */
export interface CardScript {
  /** Extra play restrictions. Return a reason to forbid playing. */
  canPlay?(ctx: EffectContext): string | null;
  /** Resolves an operation or event after its costs are paid. */
  onPlay?(ctx: EffectContext): void;
  /** Continues a multi-step effect after a prompt this script queued is answered. */
  onPromptAnswer?(ctx: EffectContext, source: EffectSource, answer: EffectAnswer): void;
  /**
   * The steps onPromptAnswer handles, when it was made by prompts() (steps.ts): a prompt this card
   * asks under any other step is a bug, which the engine fuzzer checks after every action.
   */
  promptSteps?: readonly string[];
  /**
   * Change to this agenda's own advancement requirement (Ontological Dependence, Freedom of Information): active even
   * while the card is inactive (rules 9.1.8e). Read through advancementRequirement() (engine/cardEffects.ts).
   */
  advancementRequirement?(state: GameState, self: Card): number;
  /**
   * Its triggered ability resolves without asking, but what it does reads what another ability triggered with it can
   * change (Chisel reads the ice's strength, which Devil Charm lowers). When a later ability that asks triggers with it,
   * the player orders them before either resolves (rules 9.2.8d, triggers.ts unaskedFirst). Opt-in: an order question
   * for every non-asking ability would mostly ask about orders that change nothing.
   */
  ordersWithAskers?: true;
  /** A stub the set scaffold wrote (scripts/new-set.ts): tests/cardCoverage.test.ts fails while any remain. */
  unfinished?: true;
  /**
   * The current candidates of an effect_cards prompt this script queued, worked out again when the
   * prompt comes to the front: abilities triggered together resolve one at a time, each fully
   * before the next (rules 9.2.8d), so an earlier one can change what a later one may choose
   * (Send a Message rezzing a card Hermes would have returned). Undefined: that step's list stands.
   */
  liveCandidates?(state: GameState, source: EffectSource): string[] | undefined;
  /** Ice behavior: subroutines, strength modifiers, encounter/rez triggers. */
  ice?: IceScript;
  /** Icebreaker behavior: what it breaks, costs, and strength abilities. */
  breaker?: BreakerScript;
  /** Install cost change for Runner cards (e.g. Carmen). Negative = cheaper. */
  installCostModifier?(state: GameState, card: Card): number;
  /**
   * The current value of a counted effect ("for each...", "X is..."), shown
   * when the card is hovered. Uses the same formula the effect resolves with.
   */
  liveValue?(state: GameState, card: Card): string | null;

  /** Reactions to game events while this card is active (see engine/triggers.ts). */
  triggers?: TriggerHandlers;
  /**
   * "The first time each turn X" (rules 9.3.2b: an ordinal trigger condition): which occurrences are X. The engine
   * counts them all turn whether or not this card is active, so a card that becomes active after the turn's first X
   * does not take a later X for the first one (rules 9.6.5b; the Virtuoso example under rules 10.11.5). Its handlers
   * ask firstThisTurn (engine/triggers.ts).
   */
  firstEachTurn?: TriggerMatchers;
  /** How many "once per turn" abilities this permanent marks used under onceKey(card, 0..n-1) (cardEffects.ts useOncePerTurn). */
  oncePerTurnSlots?: number;
  /**
   * For first-each-turn permanents or identities that read a count of their own, outside `firstEachTurn`,
   * `oncePerTurnSlots` and `abilities[].oncePerTurn` (DZMZ Optimizer, Docklands Pass, Synchrocyclotron, Tsakhia,
   * Az McCaffrey, flipped Nebula): true once spent this turn, false while armed, or null if not capped on this face.
   */
  turnLimitSpent?(state: GameState, card: Card): boolean | null;
  /** Abilities the controller can trigger on this active card (USE_ABILITY). */
  abilities?: CardAbility[];
  /** Constant effects while this card is active. */
  modifiers?: CardModifiers;
  /** "When the Runner accesses this card": active even while the card is inactive (Urtica Cipher). */
  onAccessed?(ctx: EffectContext, where: AccessZone): void;
  /** "While the Runner is accessing this card in R&D, they must reveal it" (Byte!): the Corp sees the access. */
  revealedOnRdAccess?: boolean;
  /** A mid-access ability this active card offers on each access (Carnivore). */
  accessAbility?: AccessAbility;
  /** A run started by this card is successful (Red Team, Jailbreak, Conduit). */
  onRunSuccessful?(ctx: EffectContext): void;
  /**
   * A run started by this card would approach the server (Baker, with
   * RunState.bakerRedirect): may ask a question and, once answered, must call
   * approachServer() itself. Returns true if it paused the approach.
   */
  onWouldApproachServer?(ctx: EffectContext): boolean;
  /** Why this agenda's own additional cost to score can't be paid now (Azef Protocol: no other installed card), or null. */
  scoreCostBlocker?(state: GameState, self: Card): string | null;
  /** Pays this agenda's own additional cost to score, maybe after a prompt, then calls completeScore (engine/actions/corp.ts). */
  payOwnScoreCost?(ctx: EffectContext): void;
  /** An additional cost the Corp pays to score `agenda` while this card is active (Word on the Street). */
  payScoreCost?(ctx: EffectContext, agenda: Card): void;
  /** A run started by this card ends (Charm Offensive). */
  onRunEnds?(ctx: EffectContext, run: RunState): void;
  /** "As an additional cost to play this event/operation, spend [click]" (Double cards). */
  extraClicks?: number;
  /** Terminal: "After you resolve this operation, your action phase ends" (rules 5.4.3). */
  terminal?: boolean;
  /** Identity: "Limit N remote servers" (A Teia). */
  maxRemotes?: number;
  /**
   * "As an additional cost to trash this card, the Runner must add N cards
   * from the grip at random to the bottom of the stack" (Daniela Jorge Inácio).
   */
  trashGripCost?: number;
  /** "When this card is trashed from your grip or stack" (Strike Fund): runs from the heap once it is there. */
  onTrashedFromHand?(ctx: EffectContext): void;
  /** Runs on the card itself as the Corp installs it, even while inactive (Stoke the Embers). */
  onCorpInstalled?(ctx: EffectContext, fromHQ: boolean): void;
  /**
   * An installed Runner card that can prevent damage as it is dealt (AirbladeX):
   * returns the most of `amount` points it could prevent. The Runner is then
   * asked how many (step 'prevent_damage', data damageType/amount/byCorp/then),
   * and the card's onPromptAnswer pays and deals the rest with preventionAsked.
   */
  canPreventDamage?(state: GameState, self: Card, type: 'net' | 'meat' | 'core', amount: number): number;
  /** Ice: during runs against its server, it can be rezzed any time a non-ice card could be (Rime). */
  rezzesLikeNonIce?: boolean;
  /** Extra rez requirement, checked instead of "enough credits" (Plutus, Biawak). Return a reason to forbid. */
  rezBlocker?(state: GameState, card: Card, cost: number): string | null;
  /** Pays a rez cost with extras or alternatives, then calls completeRez (maybe after a prompt). */
  payRez?(ctx: EffectContext, cost: number): void;
  /** Hosted credits on this card can pay for this (recurring credits: Azimat, Mahkota Langit Grid; Open Market). */
  paysFor?(state: GameState, self: Card, purpose: PaymentPurpose): boolean;
  /** Recurring credits: refilled to this many when installed or rezzed and before its controller's turn begins. */
  recurringCredits?: number;
  /** Cards hosted faceup on this card can be played or installed as if they were in the grip (Bling). */
  hostedPlayable?: boolean;
  /** Ice subtypes a program hosted on ice gives its host (Chromatophores). */
  grantsIceSubtypes?: IceSubtype[];
  /** The Runner cannot trash this card while it is rezzed (Kessleroid). */
  runnerCannotTrash?: boolean;
  /** Identity: the Corp may install agendas faceup (BANGUN). */
  agendasFaceUp?: boolean;
  /** Trash this card when its last hosted credit is taken ("When it is empty, trash it"). */
  trashWhenEmpty?: boolean;
  /** Extra effect when emptied, after it is trashed (Nico Campaign: draw 1 card). */
  onEmptied?(ctx: EffectContext): void;
  /**
   * After this card is charged (rules 10.10): re-checks a hosted-counter threshold ("When there are 4 or more hosted
   * power counters", Environmental Testing; a static condition, rules 9.6.7). Charge is the only way another card adds
   * power counters to a Runner card; a card's own placements check in its own script.
   */
  onCharged?(ctx: EffectContext): void;
  /** Reactions while this card is in the heap (Jeitinho: "install this hardware from your heap"). */
  heapTriggers?: TriggerHandlers;
  /** Abilities still apply for the rest of the run if this is trashed while accessed (AMAZE Amusements). */
  persistent?: boolean;
  /** Hosted on ice, the host cannot gain abilities and loses all but its printed subroutines (Hush; engine/lostAbilities.ts). */
  hostLosesAbilities?: boolean;
  /** "When this program is uninstalled, remove it from the game" (Nanuq): uninstallRunnerCard sends it out of the game. */
  removedWhenUninstalled?: boolean;
  /**
   * Triggers that are a delayed conditional ability this card created for a run it began (Alarm Clock: "The first
   * time you encounter a piece of ice during that run ..."): they fire during that run while the card is a run
   * effect source, even if the card has left play (rules 9.6.13, 9.10.1: a lingering effect exists independently of
   * its source).
   */
  delayedRunTriggers?: (keyof TriggerHandlers)[];
  /** "[interrupt] → [trash]: Reduce the base trace strength of a trace to 0" during the Runner's turn (Flip Switch): offered as each trace begins (effects.ts playTrace). */
  reducesTraceBase?: boolean;
  /** Runner program that must be installed on a piece of ice (Botulus, Tranquilizer). */
  installsOnIce?: boolean;
  /** Extra play restriction checked before a Runner card is installed. Return a reason to forbid. */
  canInstall?(ctx: EffectContext): string | null;
  /** Change to this operation's or event's play cost (Tailgate). Negative = cheaper. */
  playCostModifier?(state: GameState, card: Card): number;
  /** Change to this card's own rez cost, active while it is unrezzed (Reverb, Hype Machine; rules 9.1.8d). */
  ownRezCostModifier?(state: GameState, card: Card): number;
  /** Where this upgrade may be installed: 'central' (The Red Room), 'hq-rd' (Flagship) or 'remote' (Tucana). */
  installOnly?: 'central' | 'hq-rd' | 'remote';
  /** "Install only faceup" agenda: installed faceup and active while installed (Sacrifice Zone Expansion, rules 3.2.3a). */
  installFaceUpOnly?: boolean;
  /**
   * An additional cost to steal `agenda`: its own (Méliès City Luxury Line,
   * active even while inactive, rules 9.1.8e; `self` is the agenda) or one
   * an active card adds to every agenda (Magistrate Revontulet).
   */
  stealCost?(state: GameState, self: Card, agenda: Card): StealCost | null;
  /** Subroutines this card can give a piece of ice (Stick and Poke), referred to by index from EncounterState.grantedSubs. */
  grantedSubroutines?: Subroutine[];
  /** This card can host installed Runner cards (Hackerspace): installing one onto it is allowed when this returns true. */
  hostsInstalled?(state: GameState, self: Card, card: Card): boolean;
  /** Credits off the install cost of a card installed onto this one (Hackerspace: 1). */
  hostedInstallDiscount?: number;
  /** Cards in hostedCards are facedown: the Corp can't see them (Read-Write Share). */
  hostedFaceDown?: boolean;
  /** Hosted credits on this card can be spent during runs, on anything (Methuselah, Touchstone). */
  paysDuringRuns?: boolean;
  /** With paysDuringRuns: only once the run is successful, for the rest of it (Fencer Fueno). */
  paysAfterSuccessOnly?: boolean;
  /** With paysDuringRuns: only during runs on central servers (Cezve). */
  paysDuringCentralRunsOnly?: boolean;
  /** "When this card would be uninstalled": runs before an installed Corp card leaves play (Luana Campos). */
  onUninstall?(ctx: EffectContext): void;
  /** An interrupt that can prevent a Corp card ability from ending the run now (Lucky Charm): the engine asks under PREVENT_END_RUN_STEP (engine/runEnd.ts), and the card's script answers it. */
  preventsEndRun?(state: GameState, self: Card): boolean;
  /** [interrupt] As this agenda is added to the Runner's score area by a steal (Project Vacheron): may set its points and counters first. */
  onStolenInterrupt?(state: GameState, self: Card, fromArchives: boolean): void;
  /** This agenda is active in the Runner's score area while this holds (Project Vacheron's gained ability). */
  activeInRunnerScoreArea?(state: GameState, self: Card): boolean;
  /** While this card is rezzed, runs against its server cannot be declared successful (Flagship, rules 6.8.4a). */
  blocksSuccess?: boolean;
  /** While rezzed (and persistent once trashed), the Runner cannot access more than 1 card other than this one during runs on its server (Flagship, rules 7.4.2b). */
  limitsAccessToOne?: boolean;
}

/** Additional costs to steal an agenda (rules 1.16.3a). */
interface StealCost {
  clicks?: number;
  credits?: number;
  /** Cards from the grip, at random, to the bottom of the stack (Daniela Jorge Inácio). */
  gripToBottom?: number;
  /** Installed programs the Runner chooses and trashes (SDS Drone Deployment). */
  programs?: number;
}

/**
 * Game events that card abilities react to. Handlers receive the context of
 * the reacting card (its controller as `side`), not the card that caused the
 * event, which is in the event itself.
 */
export type TriggerEvent =
  | { type: 'turn_begins'; side: SideCode }
  | { type: 'action_phase_ends'; side: SideCode }
  | { type: 'discard_phase_ends'; side: SideCode }
  /** Cards a player discarded at the end of their turn to reach their maximum hand size. */
  | { type: 'discarded_to_hand_size'; side: SideCode; cards: Card[] }
  /** `paid` is the credits spent on the install (Bling: "without spending credits"). */
  | { type: 'installed'; card: Card; paid?: number; /** Corp cards: installed from HQ (Stoke the Embers cares). */ fromHQ?: boolean }
  | { type: 'rezzed'; card: Card }
  | { type: 'advanced'; card: Card; hadCounters: boolean }
  | { type: 'agenda_scored'; card: Card; serverId: string; /** Last known count before scoring (rules 1.17.8); the counters themselves are gone (1.17.5). */ advancementCounters: number }
  /** `serverId`: the server attacked when it was stolen (Perfect Recall's "stolen from this server"). */
  | { type: 'agenda_stolen'; card: Card; serverId?: string }
  | { type: 'successful_run'; server: string }
  | { type: 'approach_server'; server: string }
  | { type: 'run_ends'; server: string; successful: boolean; accessedCount: number; stoleAgenda: boolean; breachedServer: boolean }
  | { type: 'tags_taken'; count: number }
  | { type: 'tags_removed'; count: number }
  | { type: 'trashed_on_access'; card: Card }
  | { type: 'run_begins'; server: string }
  | { type: 'approach_ice'; ice: Card; server: string }
  | { type: 'encounter_ice'; ice: Card }
  | { type: 'breach_server'; server: string }
  | { type: 'card_accessed'; card: Card; where: AccessZone }
  /**
   * A player trashed an installed Corp card, not as part of an install (Yakov Erikovich Avdakov): where it was, and
   * whether it was rezzed. The card itself also reacts (rules 9.1.8g).
   */
  | { type: 'corp_card_trashed'; card: Card; serverId: string; wasRezzed: boolean; /** The Runner trashed it (on access or by a card ability); else the Corp did (Ob Superheavy Logistics). */ byRunner?: true }
  /** The Runner trashed a Corp card (on access or by a card ability). */
  /** A Corp card ability made the Runner spend or lose credits during a run (GameNET). */
  | { type: 'runner_credits_taken_by_corp'; amount: number }
  | { type: 'runner_trashed_corp_card'; card: Card; wasInstalled: boolean; wasRezzed: boolean; /** The server it was installed in (Vaporframe Fabricator). */ serverId?: string }
  | { type: 'operation_played'; card: Card }
  | { type: 'damage_dealt'; damage: 'net' | 'meat' | 'core'; amount: number; byCorp: boolean }
  /** The Corp trashed cards from HQ (Hansei Review, sabotage, ...). */
  | { type: 'hq_trashed'; count: number }
  /** The Corp trashed cards from R&D (Cultivate, sabotage, ...). */
  | { type: 'rd_trashed'; count: number }
  /** A player gained credits through an ability on `source` (The Zwicky Group). */
  | { type: 'credits_gained'; side: SideCode; amount: number; source: Card }
  /** A player spent hosted credits from one of their installed cards (The Twinning). */
  /** Credits paid from hosted credits on an installed card (The Twinning); not fired for other hosts (Trick Shot). */
  | { type: 'credits_spent_from_card'; side: SideCode; card: Card }
  | { type: 'agenda_forfeited'; card: Card }
  | { type: 'bad_publicity_taken'; count: number }
  /** The Runner broke subroutines on `ice` with `breaker` (null: an ability on the ice, like a bioroid's). */
  | { type: 'subroutines_broken'; ice: Card; breaker: Card | null; count: number; /** Which subroutines (Gold Farmer counts printed ones). */ indices: number[] }
  /** The Runner passed a piece of ice; `fullyBroken` only when passed after an encounter in which they fully broke it (rules 6.1.3f). */
  | { type: 'ice_passed'; ice: Card; server: string; fullyBroken: boolean; outermost: boolean }
  /** The Runner fully broke the encountered ice (rules 6.5.7a). */
  | { type: 'ice_fully_broken'; ice: Card }
  | { type: 'event_played'; card: Card }
  /** Facedown cards in Archives were turned faceup (Nurse Hạnh). */
  | { type: 'archives_turned_faceup'; count: number }
  /** A Runner card was trashed from the grip by damage or from play; `byCorp`: the Corp trashed it (Storgotic Resonator). */
  | { type: 'runner_card_trashed'; card: Card; byCorp: boolean; /** Trashed from the grip by damage, not uninstalled (Buffer Drive). */ fromGrip?: true }
  /** A piece of hardware was trashed, from any location (Hiram "0mission" Svensson). */
  | { type: 'hardware_trashed'; card: Card }
  /** The Runner spent credits from outside their credit pool during a run (Shackleton Grid). */
  | { type: 'credits_spent_outside_pool'; amount: number }
  /** The Runner bypassed the encountered ice (Capybara, Jeitinho). */
  | { type: 'ice_bypassed'; ice: Card }
  /** A Corp card was derezzed (Saci). */
  | { type: 'derezzed'; card: Card }
  /** The Corp purged virus counters (Heliamphora, Physarum Entangler). */
  | { type: 'virus_purged' }
  /** The breach's candidates are set out, Archives turned faceup (Heliamphora). */
  | { type: 'breach_begins'; server: string }
  /** A player used an ability on `card` (Juli Moreira Lee: an action on an installed resource). */
  | { type: 'ability_used'; card: Card; clicks: number }
  /** The Corp finished resolving an operation (Nuvem SA), once its decisions are made. */
  | { type: 'operation_finished'; card: Card }
  /** A played event was trashed as it finished resolving (rules 8.6.7g), not one that left the heap first (8.6.6: Aniccam). */
  | { type: 'event_trashed'; card: Card }
  /** The Corp finished resolving an ability on an expendable card (Nuvem SA). */
  | { type: 'expendable_action_finished'; card: Card }
  /** A player finished an action they have now taken `count` times this turn (Wage Workers). */
  | { type: 'action_finished'; side: SideCode; count: number; /** Which action (MirrorMorph): a basic action type or ability:<card>:<index>. */ key?: string; /** Its place among the actions finished this turn, from 1. */ index?: number }
  /** A player drew cards with the basic action or a card effect (The Class Act): their instance ids, in the order drawn. */
  | { type: 'cards_drawn'; side: SideCode; ids: string[] }
  /** A player revealed cards (Hyoubu Institute): `side` revealed them. */
  | { type: 'cards_revealed'; side: SideCode; count: number };

/** Where a card was accessed from. */
export type AccessZone = 'installed' | 'hq' | 'rd' | 'archives';

type TriggerType = TriggerEvent['type'];

/** Which occurrences of each event a "first time each turn" condition counts (CardScript.firstEachTurn). */
export type TriggerMatchers = {
  /** true: an occurrence; a string: an occurrence counted in that bucket alone (firstThisTurn's `bucket`); false: none. */
  [K in TriggerType]?: (state: GameState, event: Extract<TriggerEvent, { type: K }>) => boolean | string;
};

export type TriggerHandlers = {
  [K in TriggerType]?: (ctx: EffectContext, event: Extract<TriggerEvent, { type: K }>) => void;
};

/**
 * An ability on an active card. Costs are checked and paid in this order:
 * clicks, credits, hosted counters; then `resolve` runs; then the card is
 * trashed or removed from the game if that is part of the cost (so the
 * effect can still read the card's counters, as with Fermenter).
 */
export interface CardAbility {
  label: string;
  /** Usable only while this card is in Archives (Petty Cash). */
  fromArchives?: boolean;
  /** The Corp can use this while the agenda is in the Runner's score area (Next Big Thing). */
  fromRunnerScoreArea?: boolean;
  /**
   * With fromRunnerScoreArea: usable ONLY from the Runner's score area, not
   * the Corp's (Oracle Thinktank: "only if this agenda is in the Runner's
   * score area"; rules 3.2.3, 4.5.4 make Corp-scored agendas active otherwise).
   */
  runnerScoreAreaOnly?: boolean;
  /** Either player can use this ability (Detente); the user pays its costs. */
  anyPlayer?: boolean;
  /** Click abilities can only be used in the controller's action phase. */
  clicks?: number;
  credits?: number;
  /** Hosted counters spent from this card (Botulus, Leech: 'virus'). */
  counters?: { type: CounterType; count: number };
  trashSelf?: boolean;
  removeSelfFromGame?: boolean;
  oncePerTurn?: boolean;
  /** Usable only while this card is in HQ (Tocsin: "reveal and trash this ice from HQ"). */
  fromHQ?: boolean;
  /** Usable while this event's run is in progress, from the heap (Spree). */
  fromRun?: boolean;
  /** The credits can only come from stealth cards (Corsair). */
  stealthOnly?: boolean;
  /** Extra condition. Return a reason to forbid using the ability now. */
  canUse?(ctx: EffectContext): string | null;
  /** A warning shown on the ability before it is used, when using it commits the player to a cost they may not expect. */
  warning?(ctx: EffectContext): string | null;
  resolve(ctx: EffectContext): void;
}

export type CounterType = 'credit' | 'virus' | 'power' | 'agenda';

/** What a payment is for, so cards with restricted credits know whether they can help. */
export type PaymentPurpose =
  /** Only credits from stealth cards ("Spend credits only from stealth cards": Corsair, Lampades, Baker). */
  | { kind: 'stealth'; /** What the credits pay for, so restricted stealth credits can help (Mantle: hardware and programs). */ for?: PaymentPurpose }
  | { kind: 'rez'; card: Card }
  | { kind: 'install'; card: Card }
  | { kind: 'trash'; card: Card }
  /** The play cost of an operation or event (Mystic Maemi pays for events). */
  | { kind: 'play'; card: Card }
  /** A paid ability of installed hardware (Mantle). */
  | { kind: 'hardware'; card: Card }
  /** A paid ability of an installed program: a break or strength ability, or a card ability (Trickster Taka). */
  | { kind: 'program'; card: Card }
  | { kind: 'other' };

export interface CardModifiers {
  /** Identity: change to the score its side needs to win (Issuaq Adaptics: -1 per hosted power counter; rules 1.17.2). */
  pointsToWin?(state: GameState, self: Card): number;
  /** +allotted clicks for each of the controller's turns while active (Basilar Synthgland 2KVJ; rules 1.11.2). */
  allottedClicks?: number;
  /** Change to the Runner's maximum hand size while active, from a Corp card (Dr. Vientiane Keeling). */
  runnerHandSize?(state: GameState, self: Card): number;
  /** +link while active (Cybertrooper Talut; rules 10.7.1). */
  link?: number;
  /** +memory units while active (Runner hardware). */
  memory?: number;
  /** +maximum hand size for the controller while active (a function when it depends on the game: Hackerspace). */
  handSize?: number | ((state: GameState, self: Card) => number);
  /** Change to the play cost of an operation or event while active (Ghosttongue: -1 for each event). Negative = cheaper. */
  playCost?(state: GameState, self: Card, playing: Card): number;
  /** Change to the install cost of a Runner card (DZMZ Optimizer). Negative = cheaper. */
  runnerInstallCost?(state: GameState, self: Card, installing: Card): number;
  /** Cards drawn by the first basic draw action each turn, instead of 1 (Verbal Plasticity). */
  firstBasicDraw?: number;
  /** Extra cards to access when breaching `serverId` on a run on `runServer` (Docklands Pass; Eru Ayase-Pessoa's R&D breach on an Archives run). */
  breachAccesses?(state: GameState, self: Card, serverId: string, runServer: string): number;
  /**
   * Extra cards the Runner MAY access, once the others are counted (`count`: how many it may access so far), asked by the
   * card's own prompt as the breach begins ("Pretty" Mary da Silva). Never added by the engine itself.
   */
  breachAccessOffer?(state: GameState, self: Card, serverId: string, count: number): number;
  /** Strength for the icebreaker hosting this card (GAMEDRAGON™ Pro). */
  hostStrength?: number;
  /** Strength increases on the hosting icebreaker last for the rest of the run (GAMEDRAGON™ Pro). */
  boostsLastForRun?: boolean;
  /** Change to the rez cost of a Corp card (Fransofia Ward: +1 for ice). */
  rezCost?(state: GameState, self: Card, rezzing: Card): number;
  /** Change to the trash cost of a Corp card (Mahkota Langit Grid; Demolisher, from the Runner's side). */
  trashCost?(state: GameState, self: Card, trashing: Card, serverId: string | undefined): number;
  /** Change to the strength of each piece of ice (The Tungsten Tailor: -1). */
  iceStrength?(state: GameState, self: Card, ice: Card): number;
  /** Clicks off the play action for this operation (Synchrocyclotron: the first double each turn). */
  playClickDiscount?(state: GameState, self: Card, playing: Card): number;
  /** Change to the strength of each installed icebreaker (Stegodon MK IV: -2 once ice was derezzed this run). */
  breakerStrength?(state: GameState, self: Card, breaker: Card): number;
  /** Runner card abilities cannot break subroutines on `ice` while this card is active (Trieste Model Bioroids). */
  unbreakableByRunnerCards?(state: GameState, self: Card, ice: Card): boolean;
  /** While active, the Runner cannot use non-icebreaker cards to break subroutines (NEXT Activation Command). */
  onlyIcebreakersBreak?: boolean;
  /** An additional cost to run `serverId` while active (Cold Site Server, Reduced Service; rules 6.9.1a), or null. */
  runCost?(state: GameState, self: Card, serverId: string): { clicks?: number; credits?: number } | null;
  /** Why the Runner can't run this server now (Front Company), or null. */
  runBlocker?(state: GameState, self: Card, serverId: string): string | null;
  /**
   * Cards the Corp must trash from HQ as an additional cost to trash this
   * resource with the basic action (Sebastião Souza Pessoa, Manuel Lattes de Moura).
   */
  resourceTrashHqCost?(state: GameState, self: Card, resource: Card): number;
}

/**
 * A mid-access ability offered while the Runner accesses a card (Carnivore).
 * `use` pays the cost (possibly via a prompt) and then trashes the accessed
 * card with trashAccessedCard().
 */
interface AccessAbility {
  label: string;
  canUse(ctx: EffectContext, accessed: Card): boolean;
  use(ctx: EffectContext, accessed: Card): void;
}

export interface Subroutine {
  /** Short text shown in the UI. */
  label: string;
  /** Resolves the subroutine. May queue prompts; resolution resumes after they are answered. */
  resolve(ctx: EffectContext): void;
}

/** Counters an ice places on itself as it is rezzed (IceScript.countersOnRez). */
export interface RezCounters {
  kind: 'advancement' | 'power';
  count: number;
}

export interface IceScript {
  subroutines: Subroutine[];
  /**
   * Subroutines this ice gains from its own constant ability, by its current state (Echo, Envelopment: "End the run."
   * for each hosted power counter): `count` copies of `subroutine`, before its printed ones or after them (rules 9.8.3).
   * Lost with its other abilities (Hush).
   */
  ownGains?(state: GameState, ice: Card): { subroutine: Subroutine; count: number; before: boolean } | null;
  /** Change to printed strength (e.g. Palisade on remotes). */
  strengthModifier?(state: GameState, ice: Card): number;
  /**
   * The counters this ice places on itself as it is rezzed, their kind and number by the state now (Logjam: advancement, 1
   * plus 1 for each card type among faceup cards in Archives; Envelopment: 4 power; Echo: 1 power, its own harmonic rez,
   * rule 8.1.2e). The one count: its rez trigger places it, and the AI reads the ice once rezzed with it
   * (src/ai/subroutineCosts.ts asRezzed).
   */
  countersOnRez?(state: GameState, ice: Card): RezCounters;
  /** "When the Runner encounters this ice" (Funhouse). */
  onEncounter?(ctx: EffectContext): void;
  /** "When you rez this ice during a run against this server" (Ping). */
  onRezDuringRunOnServer?(ctx: EffectContext): void;
  /** The printed subroutines can only be broken with a fracter (Semak-samun). */
  fracterOnly?: boolean;
  /** "X[credit]: Break 1 subroutine on this ice. Only the Runner can use this ability." (N-Pot) */
  runnerBreakCost?: number;
  /** A bioroid's own click break ability, instead of "[Lose click]: Break 1 subroutine" (Ansel 2.0: lose 2 clicks, up to 2). */
  clickBreak?: { clicks: number; max: number };
  /** Why the ice's own break ability (runnerBreakCost or the bioroid click break) can't be used now (F2P: only while untagged). */
  ownBreakBlocked?(state: GameState, ice: Card): string | null;
  /** After the Runner used the ice's own break ability (Týr: the Corp gets +1 allotted click next turn). */
  onOwnBreak?(state: GameState, ice: Card): void;
  /** "When the Runner passes this ice" (Vertigo). */
  onPass?(ctx: EffectContext, encounter: EncounterState | null): void;
  /** "Whenever the Runner bypasses this ice" (Lethe). */
  onBypassed?(ctx: EffectContext): void;
  /** "Whenever an encounter with this ice ends" (Knowledge Seeker). */
  onEncounterEnds?(ctx: EffectContext): void;
  /**
   * Why these subroutines can't be broken this way now (Hammer: only 1 printed
   * subroutine except with killers). `breaker` null: a card ability, not an icebreaker.
   */
  breakRestriction?(state: GameState, ice: Card, breaker: Card | null, indices: number[]): string | null;
  /** Credits the Runner loses for each printed subroutine they break (Gold Farmer; its trigger takes them). */
  breakLoses?: number;
}

export type IceSubtype = 'barrier' | 'code gate' | 'sentry';

export interface BreakerScript {
  /** Ice subtype this breaker's interface ability works on; 'any' for AI breakers. */
  breaks: IceSubtype | 'any';
  /** A second ice subtype a break ability interfaces with now (Penrose: barriers, only the turn it was installed), or null. */
  alsoBreaks?(state: GameState, breaker: Card): IceSubtype | null;
  /** Most subroutines one use of the break ability can break. */
  breakMax: number;
  breakCost(state: GameState, breaker: Card): number;
  boostCost: number | ((state: GameState, breaker: Card) => number);
  boostAmount(state: GameState, breaker: Card): number;
  /** Constant change to printed strength (e.g. Echelon). */
  strengthModifier?(state: GameState, breaker: Card): number;
  /** Called after the break ability is used (e.g. Mayfly's trash-at-run-end). */
  onBreakUsed?(state: GameState, breaker: Card): void;
  /** Why the break ability can't interface with this ice now (Umbrella, Living Mural, Slap Vandal), or null. */
  canInterface?(state: GameState, breaker: Card, ice: Card): string | null;
  /** The break ability costs 1 hosted counter of this type instead of credits (Audrey v2). */
  breakCounter?: CounterType;
  /** With breakCounter: the break ability may be paid by trashing this program instead (Revolver: "[trash] or hosted power counter"); used once no counter is left. */
  breakOrTrashSelf?: boolean;
  /** How many times the break ability can be used in one encounter (Slap Vandal: 1); canInterface refuses the use after that. */
  breakUsesPerEncounter?: number;
  /** The strength ability costs 1 hosted counter of this type instead of credits (Propeller). */
  boostCounter?: CounterType;
  /** The strength ability's credits can only come from stealth cards (Afterimage, Penrose). */
  boostStealthOnly?: boolean;
  /**
   * A second, cheaper break ability usable now (Euler: 0[credit] for 1 subroutine if installed this turn; Odore with 3
   * virtual resources), or null: a use breaking at most `max` subroutines pays `cost` instead of breakCost.
   */
  altBreak?(state: GameState, breaker: Card): { cost: number; max: number } | null;
  /** The strength ability costs trashing 1 card from the grip instead of credits (Audrey v2): the Runner picks it in a prompt. */
  boostDiscard?: boolean;
}

/** The step of a question asked only so the wait looks the same (askEvenIfNone in effects.ts): its one answer does nothing. */
export const NOTHING_QUALIFIES_STEP = 'nothing-qualifies';
