import { CardInstance, InstallSource, SideCode } from './card';
import { RngState } from '../rng';
import { Prompt } from './prompts';

/**
 * A card the other side has seen in a hand. The instance id is only
 * used to match that same card when it is seen again; what the viewer is
 * shown is just the card's name, because once any card leaves the hand
 * unseen (installed facedown, shuffled into R&D) they cannot tell which one
 * it was (rules 1.12.3).
 */
export interface KnownHandCard {
  id: string;
  code: string;
  /**
   * Cards that left the zone unseen since this one was seen, by what the place each went to allows it to be. Where a
   * card is installed is open information (rules 4.6.6a, f, 10.2.3a): a card installed protecting a server is ice
   * (4.6.6d), one installed in a remote root an agenda, asset or upgrade, one in a central root an upgrade (4.6.6e). Any
   * other unseen departure (a draw, a facedown discard, a card shuffled or put into R&D) could be any card. Read through
   * certainInHand() / certainInArchives(), by code and count.
   */
  lost?: KnownLosses;
}

/** Unseen departures from a hidden zone since a card was seen there, by the kinds of card each could have been. */
export interface KnownLosses {
  /** Could have been any card. */
  any?: number;
  /** Installed in an ice position: could only have been ice. */
  ice?: number;
  /** Installed in a remote root: could only have been an agenda, asset or upgrade. */
  root?: number;
  /** Installed in a central root: could only have been an upgrade. */
  upgrade?: number;
}

/**
 * A card the Runner has seen in R&D (accessed it, or looked at it). `lo` and
 * `hi` are the positions it may be in now, counted from the top (0 is the
 * top card): equal while the Runner knows exactly where it is, wider once
 * the Corp rearranged cards around it in secret (rules 8.3.3). `left` is set
 * when the card may already have left R&D: 'hq' if every card that could
 * have been it was drawn, 'other' otherwise. When `hi` drops below `lo` the
 * card has certainly left. See engine/rdKnowledge.ts.
 */
export interface RdKnownCard {
  id: string;
  code: string;
  lo: number;
  hi: number;
  left?: 'hq' | 'other';
  /**
   * Set when R&D was shuffled after the card was seen: R&D held `n0` cards then, and the card is in any of them with
   * share 1 / n0 per place (rules 4.2.2, 8.7.3: a shuffle hides where each card is, not which cards are there; 10.2.2a,
   * b: nothing un-learns it). `lo`, `hi` and `left` then follow draws and moves as for any mark. knownInRd() leaves these
   * out; rdSharesKnownToRunner() reads them.
   */
  n0?: number;
  /**
   * While `left` is 'hq' the card may already be in HQ, so each HQ card that leaves unseen could be it (rules 1.12.3,
   * 4.6.6d: a card installed facedown stays hidden). Those departures, counted like KnownHandCard.lost, go with the card
   * into the cards known in HQ once it has certainly been drawn. See updateHandKnowledge().
   */
  lost?: KnownLosses;
}

/** What the Runner saw happen to R&D during one action, beyond what the change itself shows. */
export interface RdNotes {
  /** R&D was shuffled: the Runner no longer knows where any card is. */
  shuffled?: boolean;
  /** The Corp secretly acted on this many cards from the top (looked, picked, arranged). */
  privateTop?: number;
  /** Cards the Runner saw in R&D, by instance id. */
  seen?: string[];
  /** Cards the Corp looked at in R&D this action (since the last shuffle), by instance id. See rdKnownToCorp. */
  corpSeen?: string[];
  /** Cards the Runner arranged in secret this action (rules 8.3.3a): the Corp forgets where they are. */
  corpForgets?: string[];
  /**
   * Cards seen in a hand this action, one group per reveal or access (revealInHand, rules 1.21.3, 7.4.3), by instance
   * id. The hand walk places them by copy (B4c part 1): an entry seen again with nothing lost since changes nothing on
   * the list, so only this record says it was part of a sighting of several cards.
   */
  handSeen?: { owner: SideCode; ids: string[] }[];
  /**
   * Cards drawn into HQ or the grip this action (drawCards), unseen by the other side (1.8.5). One that left the hand
   * again in the same action left it unseen like any hand card (1.12.3): the hand walk counts it a departure (B4c part 3).
   */
  drawn?: { owner: SideCode; id: string; code: string }[];
}

/** An R&D card the Corp knows the place of (index from the top). See engine/rdKnowledge.ts. */
export interface RdCorpKnownCard {
  id: string;
  at: number;
}

export interface ServerState {
  id: string; // 'hq', 'rd', 'archives', or 'remote-1', 'remote-2'
  name: string;
  isRemote: boolean;
  ice: CardInstance[]; // Array of installed ice, index 0 is innermost (closest to server root)
  root: CardInstance[]; // Cards installed in the root of the server (assets, agendas, upgrades)
}

/** The zone a set-aside card came from (rules 4.8.3). */
export type SetAsideOrigin = 'hq' | 'rd' | 'archives' | 'stack' | 'heap' | 'grip';

/** Corp choices hidden from the Runner (CorpState.secrets). Each key's visibility rule: CORP_SECRETS (core/view.ts). */
export interface CorpSecrets {
  /** Méliès U: the central server named on the side of the identity the Corp secretly set (rules 1.5.2b). */
  meliesServer?: 'hq' | 'rd' | 'archives';
}

export interface CorpState {
  credits: number;
  clicks: number;
  maxClicks: number;
  badPublicity: number;
  handSizeLimit: number;
  scoreArea: CardInstance[];
  score: number;
  identity: CardInstance;
  hq: CardInstance[]; // Cards in hand
  rd: CardInstance[]; // Draw deck (top of deck is index 0)
  archives: {
    faceUp: CardInstance[];
    faceDown: CardInstance[];
  };
  servers: Record<string, ServerState>;
  remoteCounter: number;
  /** Extra clicks for the Corp's next turn (Aggressive Trendsetting). */
  bonusClicksNextTurn?: number;
  /** The active lockdown operation, faceup in the play area until the Corp's next turn begins (rules 3.5.1c). Missing: none. */
  lockdown?: CardInstance;
  /**
   * Choices the Corp made in secret (set-prep run/turn flags): one typed key per card, each with its own rule for
   * when the Runner may see it (CORP_SECRETS in core/view.ts). A new secret choice adds a key here and a rule there.
   */
  secrets?: CorpSecrets;
  /**
   * Cards the Runner has seen in HQ: revealed (Peer Review, Malapert Data
   * Vault, rules 1.21.3), accessed and left in HQ, or added from a faceup
   * place. Revealing does not turn them faceup, so they stay hidden in HQ and
   * the Runner only remembers them. See revealInHand(), updateHandKnowledge().
   */
  knownToRunner?: KnownHandCard[];
  /**
   * Cards the Runner saw go facedown into Archives (a card it knew, trashed or discarded facedown), kept by the same
   * count rule as HQ (see KnownHandCard.lost). Facedown Archives cards are hidden from the Runner (rules 4.4.6b, c,
   * 10.2.2a); seeing one go in is not un-learnt (10.2.2b). See updateHandKnowledge(), certainInArchives().
   */
  archKnownToRunner?: KnownHandCard[];
  /**
   * Facedown root cards the Runner knows are upgrades: each sat in a remote root beside an agenda or asset the Runner
   * knew (rules 3.2.1, 3.3.1, 4.6.6e: one agenda or asset in a remote root), and is still installed (4.6.6b; a card that
   * leaves play is a new object, 1.12.3). Ids are read only in the engine. See updateRootKinds(), runnerRootKinds().
   */
  rootUpgradesKnownToRunner?: string[];
  /** Cards the Runner has seen in R&D and where they may be now. See engine/rdKnowledge.ts. */
  rdKnownToRunner?: RdKnownCard[];
  /**
   * The R&D cards the Corp knows the place of, top first: ones it put there or looked at since the last shuffle
   * (rules 4.2.3, 10.2.2b). Read only by the Corp's own guess (AI), never by the rules. See engine/rdKnowledge.ts.
   */
  rdKnownToCorp?: RdCorpKnownCard[];
  /** Notes on R&D for the action being resolved; cleared at the end of every action. */
  rdNotes?: RdNotes;
  /**
   * Open facts on how this Corp has held its agendas (rules 10.2.2a, b: both players saw each one happen), read by the
   * Runner AI's holding estimate. Each list only grows, and the engine assigns a new list on every append, never
   * `push`: board copies spread `corp` shallowly, so a copy's append must not reach the original. See engine/holdRecord.ts.
   */
  holdRecord?: HoldRecord;
}

/** CorpState.holdRecord. Missing (an older save, or no Runner turn yet): every list empty. */
export interface HoldRecord {
  /** One per Runner turn start (rules 5.7.1): the turn number and R&D's size then (4.2.4: the count is open). */
  turns: { turn: number; rdSize: number }[];
  /** One per card the Runner accessed at random from HQ (7.3.4a). Cards the Runner chose (a root card) are not here. */
  samples: HoldSample[];
  /** One per agenda as it reached a score area, by the place it was in. */
  origins: HoldOrigin[];
}

export interface HoldSample {
  turn: number;
  /** Counts breaches with an HQ sample, from 1: the samples of one breach share it. */
  breach: number;
  /** The cards it was picked from at random (HQ, less the ones already accessed in this breach). */
  candidates: number;
  agenda: boolean;
  /** The Runner had seen this card in HQ before (an entry of knownToRunner, sure or not). */
  wasKnown: boolean;
  /** What the Runner could see as it accessed the card. */
  board: HoldBoard;
}

/** Counts the Runner can see at a moment (4.5.2, 4.4.6c, 4.6.2), no hidden card named. */
export interface HoldBoard {
  /** Agendas in either score area. */
  scored: number;
  /** Faceup agendas in Archives. */
  archivesAgendas: number;
  /** Facedown cards in remote roots: in a server with no ice, in one with ice, and with advancement counters (any server). */
  roots: { bare: number; iced: number; advanced: number };
  archivesFaceDown: number;
}

export interface HoldOrigin {
  /** The turn number it was scored or stolen. */
  turn: number;
  place: 'root' | 'hq' | 'rd' | 'archives';
  how: 'scored' | 'stolen';
  /** From a root: the turn number of its last install (4.6.6a: the install is open) and where that install took it from. */
  installTurn?: number;
  from?: InstallSource;
}

export interface RunnerRig {
  programs: CardInstance[];
  hardware: CardInstance[];
  resources: CardInstance[];
}

export interface RunnerState {
  credits: number;
  clicks: number;
  maxClicks: number;
  tags: number;
  coreDamage: number;
  memoryUnitsTotal: number;
  memoryUnitsUsed: number;
  handSizeLimit: number;
  scoreArea: CardInstance[];
  score: number;
  identity: CardInstance;
  grip: CardInstance[]; // Hand
  stack: CardInstance[]; // Draw deck (top of deck is index 0)
  heap: CardInstance[]; // Discard pile (face up)
  rig: RunnerRig;
  /** Cards the Corp has seen in the grip (MuslihaT, Mutual Favor, Touch-ups). See knownToRunner. */
  knownToCorp?: KnownHandCard[];
  /** Change to the Runner's allotted clicks for their next turn (Caveat Emptor: +1 or -1). */
  bonusClicksNextTurn?: number;
}

/**
 * Where a run is (rules 6.9). 'movement' is the Movement Phase after passing
 * ice (or right after initiation when the server has no ice): the Runner may
 * jack out there, and only there. 'approach_server' is the moment before the
 * Runner approaches the server, when the Corp may still rez cards in its root.
 */
export type RunPhase =
  | 'initiation'
  | 'approach_ice'
  | 'encounter_ice'
  | 'movement'
  | 'approach_server'
  | 'access'
  | 'complete';

/** The Runner's current encounter with a piece of ice. */
export interface EncounterState {
  iceId: string;
  /** One entry per subroutine on the ice: has it been broken? */
  broken: boolean[];
  /** Strength added to each icebreaker (by instance id) for this encounter. */
  boosts: Record<string, number>;
  /** Index of the next unbroken subroutine to resolve, once resolution has started. */
  resolvingIndex: number | null;
  /** The ice's own "when encountered" ability still has to resolve (after the Runner's, e.g. Fransofia Ward). */
  onEncounterPending?: boolean;
  /** Strength change to the encountered ice for this encounter only (e.g. Leech). */
  iceStrengthModifier: number;
  /**
   * Subroutines the ice gained for this encounter, before its printed ones
   * (Stick and Poke, rules 9.8.3a): the granting card's code and the index
   * into its script's grantedSubroutines. `broken` covers these first.
   */
  grantedSubs?: { cardCode: string; index: number }[];
  /** The Runner fully broke this ice during this encounter (rules 6.5.7). */
  fullyBroken?: boolean;
  /** Who broke each subroutine, by index: the icebreaker's instance id, or 'other' for a card ability (Hammer, Virtual Service Agent). */
  brokenBy?: Record<number, string>;
  /** Per-encounter counters and switches for card abilities ("once per encounter": Slap Vandal; Sorocaban Blade; Banner: EncounterFlag in engine/flags.ts). */
  flags?: Record<string, number>;
}

/** A card whose "if successful" effect is attached to this run (Red Team, Jailbreak, Conduit). */
export interface RunEffectSource {
  cardCode: string;
  instanceId: string;
}

export interface RunState {
  server: string;
  phase: RunPhase;
  icePosition: number | null; // index into server.ice (outermost down to 0)
  /**
   * The ice in the Runner's position left it (uninstalled): the position stays until the Runner moves on (rules 6.2.4),
   * empty, just outward of server.ice[icePosition - 1]. No ice is approached, encountered or passed there (rules 8.5.10).
   */
  positionEmpty?: boolean;
  isSuccessful: boolean;
  isJackedOut: boolean;
  /** Instance ids still to be accessed during the breach, in order. */
  accessQueue: string[];
  /** The encounter in progress, if the Runner is encountering ice. */
  encounter: EncounterState | null;
  /**
   * Where the run was when an effect made the Runner encounter another piece of ice (Konjin, Ganked!): the interrupted
   * encounter (or none, during access) and the run phase, restored when that encounter ends. Missing: no such encounter.
   */
  encounterStack?: { encounter: EncounterState | null; phase: RunPhase }[];
  /** Number of pieces of ice the Runner has passed (jacking out needs at least 1). */
  icePassed: number;
  /** Programs to trash when the run ends (e.g. Mayfly after using its ability). */
  trashAtRunEnd: string[];
  /** Cards whose run-scoped effects apply (see CardScript.onRunSuccessful). */
  runEffects: RunEffectSource[];
  /** Players passing every paid ability window for the rest of this run ("pass for the rest of this run"). */
  passing?: SideCode[];
  /** Extra cards to access when breaching the attacked server (Jailbreak, Conduit). */
  extraAccesses: number;
  /** Cards accessed so far this run (Zahya). */
  accessedCount: number;
  /** Credits the Runner can spend only during this run, spent before their pool (Overclock). */
  bonusCredits: number;
  /** Persistent cards trashed during this run whose abilities still apply until it ends (AMAZE). */
  persistentIds: string[];
  /** The server each persistent card was in when it was trashed. */
  persistentServers: Record<string, string>;
  /** Instance ids of the cards accessed this run, and where (Charm Offensive). */
  accessed: { id: string; inArchives: boolean }[];
  /** Has the breach begun? (Breach abilities like Devadatta Drone resolve first.) */
  breached: boolean;
  /**
   * The candidates of the breach in progress that the Runner still chooses
   * from (rules 7.3.4): root cards not yet chosen, and the central zone with
   * how many more cards may be chosen from it (-1: no limit, Archives).
   */
  breach?: {
    root: string[];
    zone: 'hq' | 'rd' | 'archives' | null;
    zoneLeft: number;
    /** Cards already chosen from the zone (R&D: the next candidate is the topmost card not chosen). */
    chosen: string[];
  };
  /** The run event that started this run, if any (Sang Kancil). */
  eventCode: string | null;
  /** The played event that initiated this run: it finishes resolving, and is trashed, as the run ends (rules 8.6.5, 8.6.7g). */
  finishesEvent?: string;
  /** Strength added to icebreakers for the rest of the run, by instance id (GAMEDRAGON™ Pro). */
  runBoosts: Record<string, number>;
  /** Not a run: the Runner is only accessing cards (Detente). No run abilities apply. */
  accessOnly: boolean;
  /** The Runner has approached the attacked server (rules 6.9.4g); the run becomes successful next. */
  serverApproached?: boolean;
  /** Credits in the bad publicity fund (rules 10.6.2): the Runner can spend them during this run only. */
  badPublicityCredits?: number;
  /** Inactive cards whose hosted credits the Runner can spend during this run (Aircheck). */
  creditHosts?: string[];
  /** Titles the Runner cannot steal or trash for the rest of this run (Perfect Recall). */
  protectedTitles?: string[];
  /** Counters and switches for this run (encounters so far, Shred, Maintenance Access, Aircheck, ...): keys in RunFlag (engine/flags.ts), read with runFlag()/runFlagOf(). A new card adds a key there, not a field here. */
  runFlags?: Record<string, number>;
  /**
   * Subroutines pieces of ice gained for the rest of this run, after their
   * other subroutines (Starlit Knight, Thunderbolt Armaments), by ice instance
   * id: the granting card's code and the index into its grantedSubroutines.
   */
  iceGains?: Record<string, { cardCode: string; index: number }[]>;
  /** Strength added to particular pieces of ice for the rest of this run, by instance id (Thunderbolt Armaments, Brasília Government Grid). */
  iceRunStrength?: Record<string, number>;
  /**
   * "Instead of breaching the attacked server": breach this server instead
   * (Eru Ayase-Pessoa, Beatriz Friere Gonzalez: 'rd'), or do not breach at all
   * ('none': Privileged Access, Burner, Cataloguer).
   */
  breachInstead?: 'hq' | 'rd' | 'archives' | 'none';
  /** The Runner cannot access cards other than these for the rest of the run (Adrian Seis: the bids differed). */
  accessOnlyIds?: string[];
  /** The Runner cannot access these cards for the rest of the run (Adrian Seis: the bids matched). */
  noAccessIds?: string[];
  /** Inactive cards whose hosted credits the Runner can spend on trash costs during this run (Bahia Bands). */
  trashCreditHosts?: string[];
}

/** An event fired once nothing is pending (GameState.whenSettled). */
export type SettledEvent =
  | { type: 'operation_finished'; cardId: string }
  /** The Runner finished resolving an event; played outside a run, a run active now is one it initiated (rules 8.6.5). */
  | { type: 'event_finished'; cardId: string; outsideRun: boolean }
  | { type: 'expendable_action_finished'; cardId: string }
  /** An agenda whose additional score cost was paid, scored once that payment's reactions resolved (rules 1.16.10c). */
  | { type: 'complete_score'; cardId: string }
  | { type: 'action_finished'; side: SideCode; count: number; /** Which action (MirrorMorph): a basic action type or ability:<card>:<index>. */ key?: string; /** Its place among the actions finished this turn, from 1. */ index?: number }
  /** The inactive player's reactions to an event, waiting while the active player's resolve (rules 9.2.8b, 9.2.8d). */
  | {
      type: 'trigger_rest';
      event: import('../scripts/types').TriggerEvent;
      cardIds: string[];
      forced: string[];
      heap: boolean;
      /** "First time each turn" counts as the event fired, per card code (firstThisTurn reads them, not the live count). */
      firsts?: Record<string, number>;
      /** The timing structure the window belongs to (an encounter, a run's approach): gone, the rest lose pending status (9.2.8f). */
      window?: string;
      /** The card the player chose to resolve next (the order question, 9.2.8d): reached, it is not asked again. */
      picked?: string;
    };

/** The end of a turn or the Corp's draw, paused while players answer prompts (see engine/actions/turn.ts). */
export type TurnStep =
  | { kind: 'end_turn'; side: SideCode; stage: 'action_ended' | 'discarding' | 'discarded' | 'discard_window' | 'handover' }
  /** The paid ability window before the Corp's turn formally begins (rules 5.6.1b): rez, score, use paid abilities. */
  | { kind: 'corp_turn_start' }
  | { kind: 'corp_draw' }
  /** The paid ability window after the Runner gains clicks, before their turn formally begins (rules 5.7.1b). */
  | { kind: 'runner_turn_start' };

type TurnPlayer = SideCode;

/**
 * The paid ability windows of the turn and run structure (rules 5.6, 5.7,
 * 6.9; summary in section 11), named by the step they open in.
 */
export type WindowStep =
  /** 5.6.1b: after the Corp gains clicks, before their turn formally begins. (P) (R) (S) */
  | 'corp_draw'
  /** 5.6.2a: before each Corp action, and once more when the Corp has no clicks left. (P) (R) (S) */
  | 'corp_action'
  /** 5.6.3b: after the Corp discards. (P) (R) */
  | 'corp_discard'
  /** 5.7.1b: after the Runner gains clicks, before their turn formally begins. (P) (R) */
  | 'runner_turn_start'
  /** 5.7.1e: before each Runner action, and once more when the Runner has no clicks left. (P) (R) */
  | 'runner_action'
  /** 5.7.2b: after the Runner discards. (P) (R) */
  | 'runner_discard'
  /** 6.9.1e: once the run has begun, before the Runner approaches anything. (P) (R) */
  | 'run_initiation'
  /** 6.9.2b: the Runner approaches ice; the Corp may also rez that ice. (P) (R) */
  | 'approach_ice'
  /** 6.9.3b: the Runner encounters ice; subroutines can be broken. (P) */
  | 'encounter'
  /** 6.9.4b: the Runner passed ice (or had none to pass); jack out follows (6.9.4c). (P) */
  | 'movement'
  /** 6.9.4e: the Runner moved inward to the next piece of ice. (P) (R) */
  | 'move_inward'
  /** 6.9.4e: the Runner is past all the ice and about to approach the server. (P) (R) */
  | 'approach_server';

/**
 * When a player's game stops to give them priority in a paid ability window:
 * 'auto' stops where people usually act (the Corp's rez windows during runs
 * and before the Runner's turn, the Runner's window at the end of the Corp's
 * turn) and only when the player has something they can do there, 'full' at
 * every window, 'none' at no window of the opponent's (only the player's own
 * moves), 'ai' where the computer players have always been asked, judged
 * only from what both players can see (rules 4.6.3).
 */
export type StopLevel = 'ai' | 'auto' | 'full' | 'none';

/**
 * A paid ability window in progress (rules 9.2.7). Both players get
 * priority, the active player first; they exchange it until a player who
 * received priority from their opponent passes, which closes it.
 *
 * During the action phases and the Runner's decisions in a run the active
 * player holds priority without this being set; it is set once they pass
 * (or for the windows that need a step to come back to).
 */
export interface PriorityWindow {
  step: WindowStep;
  holder: SideCode;
  /** The holder received priority from the opponent's pass and has used nothing since: their pass closes it. */
  received: boolean;
  /** The holder used something (rezzed, scored, used an ability) since they last got priority. */
  acted?: boolean;
  /**
   * What the active player chose to do once the window closes: the action
   * they declared (5.6.2b, 5.7.1f), or jacking out (6.9.4c). Dropped if the
   * opponent uses something first; the active player then chooses again.
   */
  intent?: import('./actions').GameAction;
}

type GamePhase =
  | 'corp_turn'
  | 'runner_turn'
  | 'run'
  | 'game_over';

/** What a log line records, for the UI (sounds, the accessed-cards panel) so it never reads the wording. */
export type LogEvent = 'access' | 'damage' | 'rez' | 'install';

export interface LogEntry {
  id: string;
  turnNumber: number;
  player: SideCode | 'system';
  message: string;
  cardCode?: string;
  event?: LogEvent;
  /** A line one side may not see (the Runner's R&D accesses): that side is shown `publicMessage` (nothing if empty) and no card. */
  secret?: { from: SideCode; publicMessage: string };
}

export interface GameState {
  id: string;
  /** Seeded RNG; all randomness in the engine must go through this. */
  rng: RngState;
  /** Counter for deterministic card instance ids. */
  nextInstanceId: number;
  /** Decisions the game is waiting on; the first one must be resolved next. */
  pendingPrompts: Prompt[];
  /** Counter for deterministic prompt ids. */
  nextPromptId: number;
  /** Runs made during the current turn (reset when the turn passes). */
  runsThisTurn: { server: string; successful: boolean }[];
  /** Runs the Runner made during their most recent turn (Public Trail). */
  runnerLastTurnRuns: { server: string; successful: boolean }[];
  /** The Runner stole or trashed a Corp card during their most recent turn (Oppo Research, Active Policing, Bring Them Home). */
  runnerLastTurnStoleOrTrashed?: boolean;
  /** The Runner stole an agenda during their most recent turn (Distributed Tracing). */
  runnerLastTurnStole?: boolean;
  /**
   * Corp assets left in a remote with no ice over a Runner turn (counted as each Runner turn begins), and how many of
   * them the Runner trashed on access: the AI reads how this Runner treats unprotected assets (bug report #16).
   */
  bareAssets?: { exposed: number; trashed: number };
  /**
   * Events waiting for the action or effect in progress to finish, fired once
   * no decision is pending ("whenever you finish resolving an operation":
   * Nuvem SA; "whenever you finish taking an action": Wage Workers). Cards by instance id.
   */
  whenSettled?: SettledEvent[];
  /**
   * Counters and "once per turn" flags for the current turn, reset when the
   * turn passes. Keys are listed in engine/turnFlags.ts.
   */
  turnFlags: Record<string, number>;
  /** Cards removed from the game (Spin Doctor). */
  removedFromGame: CardInstance[];
  /**
   * The set-aside zone (rules 4.8.1): cards found by a search wait here facedown until the effect that searched acts
   * on them (8.7.2, 4.8.4), so they are in neither the searched deck nor a hand. Missing when empty.
   */
  setAside?: CardInstance[];
  /** Where each set-aside card was before (rules 4.8.3: it counts as moving from there), by instance id. */
  setAsideFrom?: Record<string, SetAsideOrigin>;
  /** A turn transition waiting on prompts or the Corp (end of turn, start of the Corp's turn, mandatory draw). */
  turnStep?: TurnStep | null;
  /** The paid ability window waiting on a player, when it isn't simply the active player's move (see PriorityWindow). */
  priority?: PriorityWindow | null;
  /** Where each player's game stops for paid ability windows. Missing means 'ai'. */
  stops?: Partial<Record<SideCode, StopLevel>>;
  turnNumber: number;
  activePlayer: TurnPlayer;
  phase: GamePhase;
  corp: CorpState;
  runner: RunnerState;
  activeRun: RunState | null;
  winner: SideCode | null;
  winReason: string | null;
  log: LogEntry[];
  /**
   * The latest discrete events (purge, mulligan, damage, breach replacement, removed from game) as typed records, for
   * the UI's animations and sounds: no log lines, no game effect. The last SIGNALS_KEPT only (engine/signals.ts);
   * `seq` counts up, so a client takes those past the last seq it saw. Missing in states saved before they existed.
   */
  signals?: SignalEntry[];
}

/** Where a card removed from the game came from. */
export type RemovedFrom = 'installed' | 'score' | 'hand' | 'deck' | 'discard' | 'access';

/** A discrete event the engine reports for animation (GameState.signals). Card ids are instance ids. */
export type GameSignal =
  /** Virus counters purged; sent even when none were removed (Flyswatter, an empty purge). */
  | { type: 'purge'; removed: number }
  | { type: 'mulligan'; side: SideCode }
  /** Damage dealt to the Runner after prevention; `sourceId`/`sourceCode`, the card whose effect dealt it, when known. */
  | { type: 'damage'; damageType: 'net' | 'meat' | 'core'; amount: number; byCorp: boolean; sourceId?: string; sourceCode?: string }
  /** The Runner breaches another server instead of the attacked one, or none (rules 6.9.5: Eru, Beatriz, Burner). */
  | { type: 'breach_replace'; from: string; to: 'hq' | 'rd' | 'archives' | 'none' }
  /** A card removed from the game; `side` is its owner. */
  | { type: 'rfg'; side: SideCode; cardId: string; from: RemovedFrom }
  /** R&D or the stack was shuffled. */
  | { type: 'shuffle'; side: SideCode }
  /** The run ended by jacking out or by "end the run" (a successful run's end is not signalled). */
  | { type: 'run_end'; server: string; kind: 'jack_out' | 'etr' }
  /** A subroutine resolved (`iceId`: the ice it is on; left out with `label` in a view that can't see the ice). */
  | { type: 'sub_fired'; iceId?: string; label?: string }
  /** A trace started (`base`: its base strength after any reduction), the Corp boosted it (`strength`, spent openly), or it resolved (strengths and result; rules 10.8). The tracing card's code is public; `sourceId` only while the viewer sees it. */
  | { type: 'trace'; stage: 'start' | 'boost' | 'resolve'; sourceCode: string; sourceId?: string; base: number; strength?: number; link?: number; success?: boolean }
  /** A Psi Game started, or resolved with both bids (rules 10.14: bids are secret until revealed together, so only `resolve` carries them). The card's code is public; `sourceId` only while the viewer sees it. */
  | { type: 'psi'; stage: 'start' | 'resolve'; sourceCode: string; sourceId?: string; corpBid?: number; runnerBid?: number; match?: boolean }
  /** Sabotage resolved: how many cards the Corp trashed from HQ and from the top of R&D (both counts are public). The Runner card that sabotaged is faceup, so its code is public; `sourceId` only while the viewer sees it. */
  | { type: 'sabotage'; fromHq: number; fromRd: number; sourceCode?: string; sourceId?: string }
  /** An operation or event was played (revealed: its code is public, 1.12). */
  | { type: 'play'; side: SideCode; cardId?: string; cardCode: string; fromHand: boolean }
  /**
   * Cards revealed (rules 1.21.3: shown to both players), whether they stay where they are (a hand, the top of R&D, an
   * installed card) or move on (a search). `side`: their owner. Each card's code is public; `id` only in a view that
   * sees the card's face.
   */
  | { type: 'reveal'; side: SideCode; cards: { id?: string; code: string }[] }
  /** An identity's ability resolved and did something the log shows both sides (identities are faceup, 1.12). */
  | { type: 'id_fired'; side: SideCode; cardId?: string; cardCode: string };

export type SignalEntry = GameSignal & { seq: number };
