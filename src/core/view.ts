/**
 * Per-player views (multiplayer phase 1). viewFor() turns the full GameState
 * into what one side is allowed to see, with card ids the other side cannot
 * decode. It is a pure function: the id map is passed in and a new one is
 * returned, and nothing is kept between calls (no module-level state).
 *
 * Every field is copied by whitelist: the classification tables below name
 * each key of the state types as public, own-side, redacted or dropped, so a
 * new state field fails the build until someone decides who may see it.
 *
 * Rules cited are the Comprehensive Rules v26.03.
 *
 * Ids. The engine numbers instances inst-N in decklist order before the
 * shuffle, so a real id would say which card is where. The view gives each
 * card the viewer can see an id of its own ('c1'... for the Corp, 'r1'...
 * for the Runner), minted the first time the viewer sees it and kept while
 * it stays in sight. A card that leaves the viewer's sight (back into a deck
 * or a hidden hand, facedown into Archives seen from the Runner) is a new
 * object when it comes back (rules 1.12.3) and gets a fresh id. Moving
 * between open positions (1.12.4) or turning facedown in place (1.12.5)
 * keeps it. viewFor must therefore be called on every state the viewer is
 * shown, so that a card's trip through a hidden place is noticed.
 */
import type { CardInstance, SideCode } from './types/card';
import type {
  CorpSecrets,
  CorpState,
  GameState,
  LogEntry,
  SignalEntry,
  PriorityWindow,
  RunState,
  RunnerState,
  StopLevel,
  TurnStep,
  EncounterState,
  ServerState,
  KnownHandCard,
  KnownLosses,
} from './types/state';
import type { GameAction } from './types/actions';
import type { Prompt, PromptChoice, ShuffleIntent } from './types/prompts';
import { IllegalActionError } from './engine/errors';
import { actingSide } from './engine/priority';
import { activeCards, parkedAbilities } from './engine/triggers';
import { knownInRd } from './engine/rdKnowledge';
import { openInstalled } from './engine/helpers';

// --- Types ------------------------------------------------------------------------

/** A viewer's id map. Plain JSON, so the server can store it with the game. */
export interface ViewIds {
  /** The number of the next id to mint. */
  next: number;
  /** Viewer id to real instance id. */
  real: Record<string, string>;
  /** Real instance id to viewer id. */
  view: Record<string, string>;
}

/**
 * A card as one viewer sees it. `cardCode` is missing when the viewer may see
 * where the card is (rules 4.6.2) but not what it is (an unrezzed Corp card
 * seen by the Runner: facedown cards are secret, 4.6.3).
 */
export interface CardView {
  instanceId: string;
  cardCode?: string;
  isRezzed: boolean;
  faceUp?: boolean;
  advancementCounters: number;
  tokens: Record<string, number>;
  /** Hosted installed cards the viewer can see, by viewer id. */
  hostedCardIds: string[];
  /** All hosted installed cards, seen or not. */
  hostedCount: number;
  hostedOnId?: string;
  installedTurn?: string;
  flipped?: boolean;
  runnerKnows?: boolean;
  hostedCards?: CardView[];
  asAgendaPoints?: number;
  scoredTurn?: string;
  chosenSubtypes?: string[];
  chosenCardId?: string;
  chosenServerId?: string;
  cannotScoreTurn?: string;
  holdCredits?: boolean;
  /** Klevetnik: this card has no abilities through the Corp turn of this number (rules 9.1.9; an open choice). */
  losesAbilitiesThroughCorpTurn?: number;
}

/** A card seen in a hand: its code and the departures since (KnownHandCard without its instance id). */
export interface KnownCardView {
  code: string;
  lost?: KnownLosses;
}

/** A hand: the owner gets every card; the opponent gets the count and the names they know (rules 4.3.2, 4.3.4). */
export interface HandView {
  count: number;
  cards: CardView[];
  /**
   * Cards the opponent has seen in this hand, by code only, with the unseen departures since each sighting (see
   * KnownHandCard; the departures are open, rules 4.6.6a, 10.2.3a), so a client reads the same certainty
   * (certainInHand) as the engine.
   */
  known: KnownCardView[];
}

/** R&D or the stack: hidden from both players, only the count is open (rules 4.2.2, 4.2.4). */
export interface DeckView {
  count: number;
  /** The Runner's view of R&D: cards they have seen there and where they may be now (rules 7.4.7a). */
  known?: { code: string; lo: number; hi: number; left?: 'hq' | 'other' }[];
}

export interface ServerView {
  id: string;
  name: string;
  isRemote: boolean;
  ice: CardView[];
  root: CardView[];
}

export interface CorpView {
  credits: number;
  clicks: number;
  maxClicks: number;
  badPublicity: number;
  handSizeLimit: number;
  scoreArea: CardView[];
  score: number;
  identity: CardView;
  hq: HandView;
  rd: DeckView;
  archives: { faceUp: CardView[]; faceDown: { count: number; cards: CardView[] } };
  servers: Record<string, ServerView>;
  /** The active lockdown operation (rules 3.5.1c). */
  lockdown?: CardView;
  remoteCounter: number;
  bonusClicksNextTurn?: number;
  /** The Corp's secret choices this viewer may see, key by key (CORP_SECRETS). */
  secrets?: CorpSecrets;
}

export interface RunnerView {
  credits: number;
  clicks: number;
  maxClicks: number;
  tags: number;
  coreDamage: number;
  memoryUnitsTotal: number;
  memoryUnitsUsed: number;
  handSizeLimit: number;
  scoreArea: CardView[];
  score: number;
  identity: CardView;
  grip: HandView;
  stack: DeckView;
  heap: CardView[];
  rig: { programs: CardView[]; hardware: CardView[]; resources: CardView[] };
  bonusClicksNextTurn?: number;
}

/**
 * A prompt waiting on the viewer. Card ids are viewer ids; `cards` holds every
 * card the prompt names, so a card the prompt lets the viewer look at (the top
 * of R&D, the card being accessed) is shown even though its zone is hidden.
 * The engine's `source.data` is never sent (it holds the Corp's Psi Game bid,
 * rules 10.14.1-2); what the UI needs from it is copied out as `installs`.
 */
export interface MyPromptView {
  id: string;
  kind: Prompt['kind'];
  side: SideCode;
  message: string;
  count?: number;
  cardInstanceId?: string;
  trashCost?: number | null;
  alternatives?: { id: string; label: string }[];
  options?: { id: string; label: string }[];
  candidateIds?: string[];
  min?: number;
  max?: number;
  /** The chosen cards must have different names (rules 2.1.5). */
  differentNames?: boolean;
  source?: { cardCode: string; instanceId?: string; step: string; shuffle?: ShuffleIntent };
  /** The prompt installs a card (source.data.install): the UI offers cards to trash first (rules 8.5.6). */
  installs?: boolean;
  /** The card it installs (source.data.cardId), by viewer id. */
  installCardId?: string;
  cards: CardView[];
}

export type PromptView = MyPromptView;

export interface LogEntryView {
  /**
   * The line's place in this viewer's log ('v0', 'v1', ...), not the engine's id: a line kept from the viewer
   * leaves no gap that would say a hidden card was an agenda (rules 4.2.2, 7.1.2). Stable across a viewer's
   * successive views, since which lines a viewer gets is fixed when they are written.
   */
  id: string;
  turnNumber: number;
  player: LogEntry['player'];
  message: string;
  cardCode?: string;
  event?: LogEntry['event'];
}

export interface EncounterView {
  iceId?: string;
  broken: boolean[];
  boosts: Record<string, number>;
  resolvingIndex: number | null;
  onEncounterPending?: boolean;
  iceStrengthModifier: number;
  grantedSubs?: { cardCode: string; index: number }[];
  fullyBroken?: boolean;
  brokenBy?: Record<number, string>;
  flags?: Record<string, number>;
}

/** The run in progress. Card ids are viewer ids; cards the viewer cannot see are left out (the access queue is a count). */
export interface RunView {
  server: string;
  phase: RunState['phase'];
  icePosition: number | null;
  positionEmpty?: boolean;
  isSuccessful: boolean;
  isJackedOut: boolean;
  /** Cards still to be accessed in this breach (their ids are hidden: they may be R&D cards). */
  accessQueueCount: number;
  encounter: EncounterView | null;
  /** Encounters interrupted by an encounter with other ice (Konjin, Ganked!), with the run phase each returns to. */
  encounterStack?: { encounter: EncounterView | null; phase: RunState['phase'] }[];
  icePassed: number;
  trashAtRunEnd: string[];
  runEffects: { cardCode: string; instanceId?: string }[];
  passing?: SideCode[];
  extraAccesses: number;
  accessedCount: number;
  bonusCredits: number;
  persistentIds: string[];
  persistentServers: Record<string, string>;
  accessed: { id: string; inArchives: boolean }[];
  breached: boolean;
  breach?: { root: string[]; zone: 'hq' | 'rd' | 'archives' | null; zoneLeft: number; chosenCount: number };
  eventCode: string | null;
  runBoosts: Record<string, number>;
  accessOnly: boolean;
  serverApproached?: boolean;
  badPublicityCredits?: number;
  creditHosts?: string[];
  protectedTitles?: string[];
  runFlags?: Record<string, number>;
  iceGains?: Record<string, { cardCode: string; index: number }[]>;
  iceRunStrength?: Record<string, number>;
  breachInstead?: RunState['breachInstead'];
  accessOnlyIds?: string[];
  noAccessIds?: string[];
  trashCreditHosts?: string[];
}

export interface PriorityView {
  step: PriorityWindow['step'];
  holder: SideCode;
  received: boolean;
  acted?: boolean;
  /** The active player's declared action (5.6.2b, 5.7.1f): only in the active player's own view. */
  intent?: GameAction;
}

export interface GameView {
  id: string;
  /** Whose view this is. */
  viewer: SideCode;
  /**
   * The viewer's own pending prompts only. The opponent's prompts are left out
   * altogether: whether one exists can tell what a hidden card is (an R&D card
   * the Runner may trash gets an access_trash prompt, 4.2.2, 7.1.2).
   */
  pendingPrompts: PromptView[];
  /**
   * Abilities parked behind the one resolving (rules 9.2.8d, X-05 S3): the card and its event. A pending ability
   * belongs to a card in play or a public one (a stolen agenda, a run's event); a card the viewer can't see is left
   * out. Shown only to the side answering the front question (the other side's question, and so what waits behind
   * it, is hidden: twin pins Malapert Data Vault, A Teia). No source data.
   */
  pendingAbilities?: { instanceId: string; event: string }[];
  /** Who the game is waiting on (actingSide), so a client can say "waiting for the Runner". */
  waitingOn: SideCode | null;
  runsThisTurn: { server: string; successful: boolean }[];
  runnerLastTurnRuns: { server: string; successful: boolean }[];
  runnerLastTurnStoleOrTrashed?: boolean;
  runnerLastTurnStole?: boolean;
  turnFlags: Record<string, number>;
  removedFromGame: CardView[];
  turnStep?: TurnStep | null;
  priority?: PriorityView | null;
  stops?: Partial<Record<SideCode, StopLevel>>;
  turnNumber: number;
  activePlayer: SideCode;
  phase: GameState['phase'];
  corp: CorpView;
  runner: RunnerView;
  activeRun: RunView | null;
  winner: SideCode | null;
  winReason: string | null;
  log: LogEntryView[];
  /** GameState.signals, seq kept; card ids remapped, and left out (with any card code) unless the viewer sees the card's face. */
  signals?: SignalEntry[];
}

// --- Classification ---------------------------------------------------------------
//
// public: both sides see it as is. own: only its owner (or the side it names) sees it in full.
// redacted: built field by field below (ids remapped, hidden codes left out).
// dropped: engine internals no client gets.

type Vis = 'public' | 'own' | 'redacted' | 'dropped';

/** Top-level GameState keys. */
export const GAME_STATE_FIELDS = {
  id: 'redacted', // `game-<seed>` names the seed: replaced by the caller's game id
  rng: 'dropped', // the seed predicts every shuffle
  nextInstanceId: 'dropped',
  pendingPrompts: 'own', // only the prompted side gets it, whole but for source.data (10.14.2: Psi Game bids are secret); its existence can name a hidden card (7.1.2)
  nextPromptId: 'dropped',
  runsThisTurn: 'public',
  runnerLastTurnRuns: 'public',
  runnerLastTurnStoleOrTrashed: 'public',
  runnerLastTurnStole: 'public',
  bareAssets: 'dropped', // the AI's read of the Runner; no client needs it
  whenSettled: 'dropped', // engine bookkeeping for "when you finish" triggers
  turnFlags: 'redacted', // keys naming a card the viewer can't see are left out, the rest remapped
  removedFromGame: 'public', // 4.9.6
  setAside: 'dropped', // facedown (4.8.4); a prompt naming a found card shows it by the prompt rule below
  setAsideFrom: 'dropped', // engine bookkeeping: where each set-aside card came from (4.8.3)
  turnStep: 'public',
  priority: 'redacted', // the declared intent is the active player's own
  stops: 'public',
  turnNumber: 'public',
  activePlayer: 'public',
  phase: 'public',
  corp: 'redacted',
  runner: 'redacted',
  activeRun: 'redacted',
  winner: 'public',
  winReason: 'public',
  log: 'redacted', // LogEntry.secret; view-local ids (4.2.2, 7.1.2)
  signals: 'redacted', // card ids remapped; a card the viewer can't see the face of is left out (4.6.3)
} as const satisfies Record<keyof GameState, Vis>;

/**
 * Who may see each of the Corp's secret choices (CorpState.secrets), key by key: the Corp always; the Runner when
 * the key's rule says. A new secret key must get a rule here (the `satisfies` makes a missing one a type error).
 */
export const CORP_SECRETS = {
  meliesServer: (state: GameState) => !!state.corp.identity.flipped, // 1.5.2b: secret until the identity flips
} as const satisfies Record<keyof CorpSecrets, (state: GameState) => boolean>;

/** The `secrets` field of `side`'s CorpView: only the keys it may see, none if that leaves nothing. */
function corpSecretsFor(state: GameState, side: SideCode): { secrets?: CorpSecrets } {
  const all = state.corp.secrets;
  if (!all) return {};
  const shown: CorpSecrets = {};
  for (const key of Object.keys(all) as (keyof CorpSecrets)[]) {
    if (all[key] !== undefined && (side === 'corp' || CORP_SECRETS[key](state))) (shown as Record<string, unknown>)[key] = all[key];
  }
  return Object.keys(shown).length > 0 ? { secrets: shown } : {};
}

export const CORP_STATE_FIELDS = {
  credits: 'public', // 1.10.2: credit pools are open
  clicks: 'public',
  maxClicks: 'public',
  badPublicity: 'public',
  handSizeLimit: 'public',
  scoreArea: 'public', // 4.5.2
  score: 'public',
  identity: 'public',
  hq: 'redacted', // 4.3.2: the Corp sees HQ; the Runner sees its count (4.3.4) and the cards they know
  rd: 'redacted', // 4.2.2: hidden from both; 4.2.4: the count is open
  archives: 'redacted', // 4.4.6c: faceup cards are open, facedown cards only to the Corp
  servers: 'redacted', // 4.6.2, 4.6.3
  remoteCounter: 'public',
  bonusClicksNextTurn: 'public',
  lockdown: 'public', // 3.5.1c: a played operation, faceup in the play area
  secrets: 'redacted', // per key: CORP_SECRETS
  knownToRunner: 'redacted', // shown as hq.known, codes only
  archKnownToRunner: 'dropped', // the Runner's memory of facedown Archives (4.4.6b, c): the AI's; B4a keeps the screen as it was (bar 4)
  rootUpgradesKnownToRunner: 'dropped', // root cards the Runner knows are upgrades, from open information (3.2.1, 4.6.6e): the AI's; B4b keeps the screen as it was
  iceFromHq: 'dropped', // what the Runner surely knew of HQ as an ice went down (10.2.3a, 10.2.2b): the AI's; it names cards seen in HQ, so the Corp's screen does not get it either
  rdKnownToRunner: 'own', // the Runner's memory of R&D; names R&D accesses the Corp may not see (7.1.2)
  rdKnownToCorp: 'dropped', // the Corp's memory of R&D (4.2.3, 10.2.2b); names R&D cards the Runner may not see (4.2.2); the Corp's own client does not need it (no AI plays online)
  rdNotes: 'dropped',
} as const satisfies Record<keyof CorpState, Vis>;

export const RUNNER_STATE_FIELDS = {
  credits: 'public',
  clicks: 'public',
  maxClicks: 'public',
  tags: 'public',
  coreDamage: 'public',
  memoryUnitsTotal: 'public',
  memoryUnitsUsed: 'public',
  handSizeLimit: 'public',
  scoreArea: 'public',
  score: 'public',
  identity: 'public',
  grip: 'redacted', // 4.3.2, 4.3.4
  stack: 'redacted', // 4.2.2, 4.2.4
  heap: 'public', // 4.4.7b
  rig: 'public', // 4.6.4c: installed Runner cards are faceup (the engine has no facedown Runner installs)
  knownToCorp: 'redacted', // shown as grip.known
  bonusClicksNextTurn: 'public',
} as const satisfies Record<keyof RunnerState, Vis>;

/** CardInstance keys: 'public' is shown even on a card whose face is hidden; 'own' only with the face. */
export const CARD_FIELDS = {
  instanceId: 'redacted', // remapped
  cardCode: 'own', // 4.6.3: hidden while the card is facedown
  isRezzed: 'public',
  advancementCounters: 'public', // counters are on the table (4.6.2)
  tokens: 'public',
  hostedCardIds: 'redacted', // the ones the viewer can see, plus a count
  hostedOnId: 'redacted',
  installedTurn: 'public', // the install itself is open
  flipped: 'own',
  faceUp: 'public',
  runnerKnows: 'public', // the Corp saw the access too (7.1.2), except R&D accesses, which are never installed
  hostedCards: 'own', // hosted faceup (Bling, Madani); shown with the host's face
  asAgendaPoints: 'own',
  scoredTurn: 'own',
  chosenSubtypes: 'own',
  chosenCardId: 'own', // with the face: Trieste Model Bioroids chooses as it is rezzed, openly
  chosenServerId: 'own', // with the face: Hyoubu Precog Manifold chooses as it is played, openly
  cannotScoreTurn: 'own',
  losesAbilitiesThroughCorpTurn: 'public', // Klevetnik's choice is made openly (rules 9.1.9)
  holdCredits: 'own', // owner only, not "with the face": the viewer's own active cards (chunk 2i, rules 10.2.2a-b)
} as const satisfies Record<keyof CardInstance, Vis>;

export const RUN_STATE_FIELDS = {
  server: 'public',
  phase: 'public',
  icePosition: 'public',
  positionEmpty: 'public',
  isSuccessful: 'public',
  isJackedOut: 'public',
  accessQueue: 'redacted', // a count: queued R&D cards are hidden
  encounter: 'redacted',
  encounterStack: 'redacted', // each encounter as `encounter`
  icePassed: 'public',
  trashAtRunEnd: 'redacted',
  runEffects: 'redacted',
  passing: 'public',
  extraAccesses: 'public',
  accessedCount: 'public',
  bonusCredits: 'public',
  persistentIds: 'redacted',
  persistentServers: 'redacted',
  accessed: 'redacted',
  breached: 'public',
  breach: 'redacted',
  eventCode: 'public',
  finishesEvent: 'public', // a played event, faceup in the heap
  runBoosts: 'redacted',
  accessOnly: 'public',
  serverApproached: 'public',
  badPublicityCredits: 'public',
  creditHosts: 'redacted',
  protectedTitles: 'public', // Perfect Recall reveals the card
  runFlags: 'redacted', // keys may name cards
  iceGains: 'redacted',
  iceRunStrength: 'redacted',
  breachInstead: 'public',
  accessOnlyIds: 'redacted',
  noAccessIds: 'redacted',
  trashCreditHosts: 'redacted',
} as const satisfies Record<keyof RunState, Vis>;

export const ENCOUNTER_FIELDS = {
  iceId: 'redacted',
  broken: 'public',
  boosts: 'redacted',
  resolvingIndex: 'public',
  onEncounterPending: 'public',
  iceStrengthModifier: 'public',
  grantedSubs: 'public',
  fullyBroken: 'public',
  brokenBy: 'redacted',
  flags: 'redacted', // keys may name cards
} as const satisfies Record<keyof EncounterState, Vis>;

export const PRIORITY_FIELDS = {
  step: 'public',
  holder: 'public',
  received: 'public',
  acted: 'public',
  intent: 'own',
} as const satisfies Record<keyof PriorityWindow, Vis>;

// --- Ids --------------------------------------------------------------------------

export function newViewIds(): ViewIds {
  return { next: 1, real: {}, view: {} };
}

const INST = /inst-\d+/g;

/** A viewer id: c<N> in the Corp's view, r<N> in the Runner's. */
const VIEW_ID = /\b[cr]\d+\b/g;

// --- The prompt's cards ----------------------------------------------------------

/**
 * The face rule for the cards a viewer's own prompt names (one copy: viewFor calls it, and so does the AI's reading of
 * what a prompt shows, F117 / R-96: src/ai/runner/prompt.ts promptShownIds). The viewer's own prompts may name cards from
 * hidden zones (the top of R&D, the accessed card):
 * - the card the prompt is about (the accessed card, access_trash) shows its face: the Runner is accessing it (7.1.2);
 * - a card already shown with its face in this view keeps it (own cards, rezzed, faceup, known: 4.6.3);
 * - an installed card the viewer sees only facedown stays facedown, so the prompt can still point at it on the table:
 *   a facedown card is hidden information until accessed (10.2.2a-b), and the Runner must not learn what sits in a
 *   root before choosing what to access (7.3.4, 8.5.3a). This covers access_order options, effect_choice options and
 *   effect_cards candidates (Hermes, Chain Reaction, Tāo Salonga name facedown Corp cards);
 * - a card from a hidden zone (not on the table) that a card effect shows (effect_cards candidates, the card being
 *   installed) shows its face, as before; one that only an option id names is facedown (its id keeps the option answerable).
 * `faced`: the card is already shown with its face in this view; `onTable`: it is already shown at all. Returns each
 * named real id, in the order named, with whether its face is shown (ids of cards not in the state included: the caller
 * drops them).
 */
export function promptCardFaces(p: Prompt, faced: (id: string) => boolean, onTable: (id: string) => boolean): [id: string, face: boolean][] {
  /** Real id -> whether the prompt shows a hidden-zone card's face (effect_cards, install source). */
  const named = new Map<string, boolean>();
  const name = (id: string, shows: boolean) => named.set(id, (named.get(id) ?? false) || shows);
  const about = p.kind === 'access_trash' ? p.cardInstanceId : undefined;
  if (about) name(about, true);
  if (p.kind === 'effect_cards') p.candidateIds.forEach(id => name(id, true));
  if (p.kind === 'effect_choice' || p.kind === 'effect_cards') {
    if (p.source.data?.install && typeof p.source.data.cardId === 'string') name(p.source.data.cardId, true);
  }
  if (p.kind === 'access_order' || p.kind === 'effect_choice') {
    for (const o of p.options) for (const m of o.id.match(INST) ?? []) name(m, false);
  }
  return [...named].map(([id, shows]) => [id, id === about || faced(id) || (shows && !onTable(id))]);
}

/**
 * The cards `side`'s view shows before its prompts' cards are added (viewFor's zones, in its order): `onTable`, every
 * card shown at all; `faced`, the ones shown with their face. For promptCardFaces' inputs without building the view
 * (src/ai/runner/prompt.ts promptShownIds; tests/f117View.test.ts holds it equal to viewFor's own on recorded games).
 */
export function viewShownBeforePrompts(state: GameState, side: SideCode): { faced: Set<string>; onTable: Set<string> } {
  const faced = new Set<string>();
  const onTable = new Set<string>();
  const show = (c: CardInstance, face: boolean) => {
    onTable.add(c.instanceId);
    if (!face) return;
    faced.add(c.instanceId);
    for (const h of c.hostedCards ?? []) show(h, true);
  };
  const c = state.corp;
  const r = state.runner;
  show(c.identity, true);
  show(r.identity, true);
  for (const s of Object.values(c.servers)) for (const x of [...s.ice, ...s.root]) show(x, side === 'corp' || openInstalled(x));
  const open = (list: CardInstance[]) => list.forEach(x => show(x, true));
  open(c.scoreArea);
  if (c.lockdown) show(c.lockdown, true);
  open(c.archives.faceUp);
  if (side === 'corp') open(c.archives.faceDown);
  if (side === 'corp') open(c.hq);
  open(r.rig.programs);
  open(r.rig.hardware);
  open(r.rig.resources);
  open(r.heap);
  if (side === 'runner') open(r.grip);
  open(r.scoreArea);
  open(state.removedFromGame);
  return { faced, onTable };
}

// --- viewFor ----------------------------------------------------------------------

/**
 * What `side` may see of `state`. `ids` is the viewer's id map from the
 * previous call (newViewIds() for the first); the returned map replaces it.
 * Neither `state` nor `ids` is changed.
 */
export function viewFor(state: GameState, side: SideCode, ids: ViewIds, gameId: string): { view: GameView; ids: ViewIds } {
  const prefix = side === 'corp' ? 'c' : 'r';
  const out: ViewIds = { next: ids.next, real: {}, view: {} };
  /** The viewer id of a card the viewer sees now: kept from before, or minted. */
  const mint = (realId: string): string => {
    const have = out.view[realId];
    if (have) return have;
    const id = ids.view[realId] ?? `${prefix}${out.next++}`;
    out.view[realId] = id;
    out.real[id] = realId;
    return id;
  };
  /** The viewer id of a card shown somewhere in this view, or undefined. Only valid after every card is shown. */
  const ref = (realId: string | undefined): string | undefined => (realId === undefined ? undefined : out.view[realId]);
  const refs = (list: readonly string[] | undefined): string[] => (list ?? []).map(ref).filter((x): x is string => !!x);
  const refKeys = <T>(rec: Record<string, T> | undefined): Record<string, T> => {
    const res: Record<string, T> = {};
    for (const [k, v] of Object.entries(rec ?? {})) {
      const id = ref(k);
      if (id) res[id] = v;
    }
    return res;
  };
  /** Replaces every inst-N in a string with its viewer id; undefined if one is a card the viewer can't see. */
  const refText = (text: string): string | undefined => {
    let ok = true;
    const res = text.replace(INST, m => ref(m) ?? ((ok = false), m));
    return ok ? res : undefined;
  };

  /** Real ids of the cards this view shows with their face. */
  const faced = new Set<string>();
  /**
   * A flags record whose keys may name cards ("once:inst-5"): those keys remapped, or left out unless the viewer
   * sees the named card's face (a flag on a facedown card would say what it is, 4.6.3). Call once every card is shown.
   */
  const flagKeys = (rec: Record<string, number>): Record<string, number> => {
    const res: Record<string, number> = {};
    for (const [k, n] of Object.entries(rec)) {
      if ((k.match(INST) ?? []).some(id => !faced.has(id))) continue;
      const key = refText(k);
      if (key !== undefined) res[key] = n;
    }
    return res;
  };

  // The viewer's own active cards, worked out once on first use: only their credit holds are shown (chunk 2i)
  let ownActive: Set<string> | null = null;
  const ownsActive = (id: string) => (ownActive ??= new Set(activeCards(state, side, true).map(c => c.instanceId))).has(id);

  // Hosted-id fixups run once every card has its id
  const fixups: (() => void)[] = [];

  /** A card the viewer sees; `face`: and what it is. */
  const card = (c: CardInstance, face: boolean): CardView => {
    const v: CardView = {
      instanceId: mint(c.instanceId),
      isRezzed: c.isRezzed,
      advancementCounters: c.advancementCounters,
      tokens: { ...c.tokens },
      hostedCardIds: [],
      hostedCount: c.hostedCardIds.length,
      ...(c.faceUp && { faceUp: true }),
      ...(c.installedTurn !== undefined && { installedTurn: c.installedTurn }),
      ...(c.runnerKnows && { runnerKnows: true }),
      ...(c.losesAbilitiesThroughCorpTurn !== undefined && { losesAbilitiesThroughCorpTurn: c.losesAbilitiesThroughCorpTurn }),
    };
    if (face) {
      faced.add(c.instanceId);
      v.cardCode = c.cardCode;
      if (c.flipped !== undefined) v.flipped = c.flipped;
      if (c.hostedCards?.length) v.hostedCards = c.hostedCards.map(h => card(h, true));
      if (c.asAgendaPoints !== undefined) v.asAgendaPoints = c.asAgendaPoints;
      if (c.scoredTurn !== undefined) v.scoredTurn = c.scoredTurn;
      if (c.chosenSubtypes) v.chosenSubtypes = [...c.chosenSubtypes];
      if (c.chosenServerId !== undefined) v.chosenServerId = c.chosenServerId;
      if (c.cannotScoreTurn !== undefined) v.cannotScoreTurn = c.cannotScoreTurn;
      if (c.holdCredits && ownsActive(c.instanceId)) v.holdCredits = true;
    }
    fixups.push(() => {
      v.hostedCardIds = refs(c.hostedCardIds);
      const on = ref(c.hostedOnId);
      if (on) v.hostedOnId = on;
      const chosen = face ? ref(c.chosenCardId) : undefined;
      if (chosen) v.chosenCardId = chosen;
    });
    return v;
  };
  const open = (list: CardInstance[]) => list.map(c => card(c, true));
  /** An installed Corp card: its face only once rezzed, faceup or seen by the Runner (4.6.2, 4.6.3, 1.12.5). */
  const corpInstalled = (c: CardInstance) => card(c, side === 'corp' || openInstalled(c));

  // Every card in the state by real id, to show the cards a prompt names
  const all = new Map<string, CardInstance>();
  const index = (c: CardInstance) => {
    all.set(c.instanceId, c);
    for (const h of c.hostedCards ?? []) index(h);
  };
  const c = state.corp;
  const r = state.runner;
  for (const list of [
    [c.identity, r.identity],
    ...Object.values(c.servers).flatMap(s => [s.ice, s.root]),
    c.hq, c.rd, c.archives.faceUp, c.archives.faceDown, c.scoreArea, c.lockdown ? [c.lockdown] : [],
    r.grip, r.stack, r.heap, r.rig.programs, r.rig.hardware, r.rig.resources, r.scoreArea,
    state.removedFromGame,
    state.setAside ?? [],
  ]) list.forEach(index);

  // Cards, in a fixed order so ids are minted the same way every time
  const identities = { corp: card(c.identity, true), runner: card(r.identity, true) };
  const servers: Record<string, ServerView> = {};
  for (const [key, s] of Object.entries(c.servers) as [string, ServerState][]) {
    servers[key] = { id: s.id, name: s.name, isRemote: s.isRemote, ice: s.ice.map(corpInstalled), root: s.root.map(corpInstalled) };
  }
  const corpScore = open(c.scoreArea);
  const lockdown = c.lockdown && card(c.lockdown, true);
  const faceUpArchives = open(c.archives.faceUp);
  const faceDownArchives = side === 'corp' ? open(c.archives.faceDown) : [];
  const hqCards = side === 'corp' ? open(c.hq) : [];
  const rig = { programs: open(r.rig.programs), hardware: open(r.rig.hardware), resources: open(r.rig.resources) };
  const heap = open(r.heap);
  const gripCards = side === 'runner' ? open(r.grip) : [];
  const runnerScore = open(r.scoreArea);
  const removed = open(state.removedFromGame);

  // The viewer's own prompts' cards, by the face rule (promptCardFaces, above)
  const promptCards = new Map<string, CardView[]>();
  for (const p of state.pendingPrompts) {
    if (p.side !== side) continue;
    const cards: CardView[] = [];
    for (const [id, face] of promptCardFaces(p, id => faced.has(id), id => out.view[id] !== undefined)) {
      const found = all.get(id);
      if (found) cards.push(card(found, face));
    }
    promptCards.set(p.id, cards);
  }

  for (const f of fixups) f();

  // --- Everything else, now that every card shown has its id ---

  const hand = (cards: CardView[], count: number, known: KnownHandCard[] | undefined): HandView => ({
    count,
    cards,
    known: (known ?? []).map(e => ({ code: e.code, ...(e.lost && { lost: { ...e.lost } }) })),
  });

  const corp: CorpView = {
    credits: c.credits,
    clicks: c.clicks,
    maxClicks: c.maxClicks,
    badPublicity: c.badPublicity,
    handSizeLimit: c.handSizeLimit,
    scoreArea: corpScore,
    score: c.score,
    identity: identities.corp,
    hq: hand(hqCards, c.hq.length, c.knownToRunner),
    rd: {
      count: c.rd.length,
      // The marks with a place; a shuffle's shares are the AI's, and the screen's note says "until R&D is shuffled" (B4a bar 4)
      ...(side === 'runner' && knownInRd(state).length && {
        known: knownInRd(state).map(k => ({ code: k.code, lo: k.lo, hi: k.hi, ...(k.left && { left: k.left }) })),
      }),
    },
    archives: { faceUp: faceUpArchives, faceDown: { count: c.archives.faceDown.length, cards: faceDownArchives } },
    servers,
    remoteCounter: c.remoteCounter,
    ...(c.bonusClicksNextTurn !== undefined && { bonusClicksNextTurn: c.bonusClicksNextTurn }),
    ...(lockdown && { lockdown }),
    // 1.5.2b: the Runner learns the side when the identity flips
    ...corpSecretsFor(state, side),
  };

  const runner: RunnerView = {
    credits: r.credits,
    clicks: r.clicks,
    maxClicks: r.maxClicks,
    tags: r.tags,
    coreDamage: r.coreDamage,
    memoryUnitsTotal: r.memoryUnitsTotal,
    memoryUnitsUsed: r.memoryUnitsUsed,
    handSizeLimit: r.handSizeLimit,
    scoreArea: runnerScore,
    score: r.score,
    identity: identities.runner,
    grip: hand(gripCards, r.grip.length, r.knownToCorp),
    stack: { count: r.stack.length },
    heap,
    rig,
    ...(r.bonusClicksNextTurn !== undefined && { bonusClicksNextTurn: r.bonusClicksNextTurn }),
  };

  const prompts: PromptView[] = state.pendingPrompts.filter(p => p.side === side).map(p => {
    const v: MyPromptView = { id: p.id, kind: p.kind, side: p.side, message: p.message, cards: promptCards.get(p.id) ?? [] };
    const opts = (list: { id: string; label: string }[]) =>
      list.map(o => ({ id: refText(o.id) ?? o.id.replace(INST, '?'), label: o.label.replace(INST, '?') }));
    switch (p.kind) {
      case 'discard':
        v.count = p.count;
        break;
      case 'access_trash':
        v.cardInstanceId = ref(p.cardInstanceId);
        v.trashCost = p.trashCost;
        if (p.alternatives) v.alternatives = p.alternatives.map(a => ({ id: ref(a.id) ?? '?', label: a.label }));
        break;
      case 'access_order':
        v.options = opts(p.options);
        break;
      case 'effect_choice':
      case 'effect_cards': {
        if (p.kind === 'effect_choice') v.options = opts(p.options);
        else {
          v.candidateIds = refs(p.candidateIds);
          v.min = p.min;
          v.max = p.max;
          if (p.differentNames) v.differentNames = true;
        }
        const src = ref(p.source.instanceId);
        v.source = { cardCode: p.source.cardCode, step: p.source.step, ...(src && { instanceId: src }), ...(p.source.shuffle && { shuffle: { ...p.source.shuffle } }) };
        if (p.source.data?.install) {
          v.installs = true;
          const id = typeof p.source.data.cardId === 'string' ? ref(p.source.data.cardId) : undefined;
          if (id) v.installCardId = id;
        }
        break;
      }
    }
    return v;
  });


  const log: LogEntryView[] = [];
  for (const e of state.log) {
    const hidden = e.secret?.from === side;
    if (hidden && !e.secret!.publicMessage) continue;
    log.push({
      id: `v${log.length}`,
      turnNumber: e.turnNumber,
      player: e.player,
      message: hidden ? e.secret!.publicMessage : e.message,
      ...(!hidden && e.cardCode !== undefined && { cardCode: e.cardCode }),
      ...(e.event && { event: e.event }),
    });
  }

  let priority: PriorityView | null | undefined = state.priority;
  if (state.priority) {
    const p = state.priority;
    priority = { step: p.step, holder: p.holder, received: p.received, ...(p.acted !== undefined && { acted: p.acted }) };
    // The intent is the active player's declared action; the opponent gets priority in the window before it (5.6.2a) and learns the action only when it is taken
    if (p.intent && p.intent.player === side) {
      const intent = mapAction(p.intent, ref);
      if (intent) priority.intent = intent;
    }
  }

  // Shown only to the side whose question they wait behind: the other side's question is hidden from this view
  // (whether it exists can tell a hidden card), and so is what waits behind it
  const parked =
    state.pendingPrompts[0]?.side === side
      ? parkedAbilities(state).flatMap(a => {
          const v = ref(a.instanceId);
          return v ? [{ instanceId: v, event: a.event }] : [];
        })
      : [];
  const view: GameView = {
    id: gameId,
    viewer: side,
    pendingPrompts: prompts,
    ...(parked.length > 0 && { pendingAbilities: parked }),
    waitingOn: actingSide(state),
    runsThisTurn: state.runsThisTurn.map(x => ({ ...x })),
    runnerLastTurnRuns: state.runnerLastTurnRuns.map(x => ({ ...x })),
    ...(state.runnerLastTurnStoleOrTrashed !== undefined && { runnerLastTurnStoleOrTrashed: state.runnerLastTurnStoleOrTrashed }),
    ...(state.runnerLastTurnStole !== undefined && { runnerLastTurnStole: state.runnerLastTurnStole }),
    turnFlags: flagKeys(state.turnFlags),
    removedFromGame: removed,
    ...(state.turnStep !== undefined && { turnStep: state.turnStep && { ...state.turnStep } }),
    ...(priority !== undefined && { priority }),
    ...(state.stops && { stops: { ...state.stops } }),
    turnNumber: state.turnNumber,
    activePlayer: state.activePlayer,
    phase: state.phase,
    corp,
    runner,
    activeRun: state.activeRun && runView(state.activeRun, ref, refs, refKeys, flagKeys),
    winner: state.winner,
    winReason: state.winReason,
    log,
    ...(state.signals && { signals: state.signals.map(sg => signalView(sg, id => (faced.has(id) ? ref(id) : undefined))) }),
  };
  return { view, ids: out };
}

/** A signal as a viewer sees it: `seen` gives the viewer id of a card whose face the viewer sees, else undefined. */
function signalView(sg: SignalEntry, seen: (realId: string) => string | undefined): SignalEntry {
  switch (sg.type) {
    case 'damage': {
      const { sourceId, sourceCode, ...rest } = sg;
      const id = sourceId === undefined ? undefined : seen(sourceId);
      return id ? { ...rest, sourceId: id, ...(sourceCode !== undefined && { sourceCode }) } : rest;
    }
    case 'rfg':
      // The removed-from-game zone is open (4.9.6), so the card is normally seen; '?' if not
      return { ...sg, cardId: seen(sg.cardId) ?? '?' };
    case 'sub_fired': {
      // Only a viewer who sees the ice gets which ice and which subroutine (a resolving ice is rezzed, so normally both)
      const { iceId, label, ...rest } = sg;
      const id = iceId === undefined ? undefined : seen(iceId);
      return id ? { ...rest, iceId: id, ...(label !== undefined && { label }) } : rest;
    }
    case 'trace':
    case 'psi':
    case 'sabotage': {
      // The tracing (or Psi Game) card is rezzed ice or a played operation, so its code is public; its id only while the viewer sees it
      const { sourceId, ...rest } = sg;
      const id = sourceId === undefined ? undefined : seen(sourceId);
      return id ? { ...rest, sourceId: id } : rest;
    }
    case 'play': {
      // A played card is revealed (its code is public); its id only while the viewer sees it
      const { cardId, ...rest } = sg;
      const id = cardId === undefined ? undefined : seen(cardId);
      return id ? { ...rest, cardId: id } : rest;
    }
    case 'reveal':
      // A revealed card's code is public (1.21.3); its id only while the viewer sees its face (not in a hidden hand)
      return {
        ...sg,
        cards: sg.cards.map(c => {
          const id = c.id === undefined ? undefined : seen(c.id);
          return id ? { id, code: c.code } : { code: c.code };
        }),
      };
    case 'id_fired': {
      // Identities are faceup to both sides, so the id is normally seen
      const { cardId, ...rest } = sg;
      const id = cardId === undefined ? undefined : seen(cardId);
      return id ? { ...rest, cardId: id } : rest;
    }
    case 'card_fired': {
      // Public board permanent triggers: map the id and keep code only while the viewer sees the card's face
      const { cardId, cardCode, ...rest } = sg;
      const id = cardId === undefined ? undefined : seen(cardId);
      return id ? { ...rest, cardId: id, ...(cardCode !== undefined && { cardCode }) } : rest;
    }
    default:
      return { ...sg };
  }
}

function runView(
  run: RunState,
  ref: (id: string | undefined) => string | undefined,
  refs: (list: readonly string[] | undefined) => string[],
  refKeys: <T>(rec: Record<string, T> | undefined) => Record<string, T>,
  flagKeys: (rec: Record<string, number>) => Record<string, number>,
): RunView {
  const encounterView = (e: RunState['encounter']): EncounterView | null => e && {
    ...(ref(e.iceId) && { iceId: ref(e.iceId) }),
    broken: [...e.broken],
    boosts: refKeys(e.boosts),
    resolvingIndex: e.resolvingIndex,
    ...(e.onEncounterPending !== undefined && { onEncounterPending: e.onEncounterPending }),
    iceStrengthModifier: e.iceStrengthModifier,
    ...(e.grantedSubs && { grantedSubs: e.grantedSubs.map(g => ({ ...g })) }),
    ...(e.fullyBroken !== undefined && { fullyBroken: e.fullyBroken }),
    ...(e.brokenBy && {
      brokenBy: Object.fromEntries(Object.entries(e.brokenBy).map(([i, by]) => [i, by === 'other' ? 'other' : ref(by) ?? 'other'])),
    }),
    ...(e.flags && { flags: flagKeys(e.flags) }),
  };
  const encounter = encounterView(run.encounter);
  const opt = <K extends keyof RunState>(k: K) => (run[k] !== undefined ? { [k]: run[k] } : {});
  return {
    server: run.server,
    phase: run.phase,
    icePosition: run.icePosition,
    ...opt('positionEmpty'),
    isSuccessful: run.isSuccessful,
    isJackedOut: run.isJackedOut,
    accessQueueCount: run.accessQueue.length,
    encounter,
    ...(run.encounterStack && { encounterStack: run.encounterStack.map(x => ({ encounter: encounterView(x.encounter), phase: x.phase })) }),
    icePassed: run.icePassed,
    trashAtRunEnd: refs(run.trashAtRunEnd),
    runEffects: run.runEffects.map(x => ({ cardCode: x.cardCode, ...(ref(x.instanceId) && { instanceId: ref(x.instanceId) }) })),
    ...(run.passing && { passing: [...run.passing] }),
    extraAccesses: run.extraAccesses,
    accessedCount: run.accessedCount,
    bonusCredits: run.bonusCredits,
    persistentIds: refs(run.persistentIds),
    persistentServers: refKeys(run.persistentServers),
    accessed: run.accessed.flatMap(a => (ref(a.id) ? [{ id: ref(a.id)!, inArchives: a.inArchives }] : [])),
    breached: run.breached,
    ...(run.breach && {
      breach: { root: refs(run.breach.root), zone: run.breach.zone, zoneLeft: run.breach.zoneLeft, chosenCount: run.breach.chosen.length },
    }),
    eventCode: run.eventCode,
    runBoosts: refKeys(run.runBoosts),
    accessOnly: run.accessOnly,
    ...opt('serverApproached'),
    ...opt('badPublicityCredits'),
    ...(run.creditHosts && { creditHosts: refs(run.creditHosts) }),
    ...(run.protectedTitles && { protectedTitles: [...run.protectedTitles] }),
    ...(run.runFlags && { runFlags: flagKeys(run.runFlags) }),
    ...(run.iceGains && { iceGains: Object.fromEntries(Object.entries(refKeys(run.iceGains)).map(([k, v]) => [k, v.map(g => ({ ...g }))])) }),
    ...(run.iceRunStrength && { iceRunStrength: refKeys(run.iceRunStrength) }),
    ...opt('breachInstead'),
    ...(run.accessOnlyIds && { accessOnlyIds: refs(run.accessOnlyIds) }),
    ...(run.noAccessIds && { noAccessIds: refs(run.noAccessIds) }),
    ...(run.trashCreditHosts && { trashCreditHosts: refs(run.trashCreditHosts) }),
  };
}

// --- Actions ----------------------------------------------------------------------

/** Maps every card id in an action with `map`; null if one has no mapping. Option ids map the ids inside them. */
function mapAction(action: GameAction, map: (id: string) => string | undefined, pattern: RegExp = INST): GameAction | null {
  let ok = true;
  const one = (id: string): string => {
    const m = map(id);
    if (m === undefined) ok = false;
    return m ?? id;
  };
  const many = (list: string[]) => list.map(one);
  const text = (s: string) => s.replace(pattern, m => one(m));
  let res: GameAction;
  switch (action.type) {
    case 'INSTALL_CARD':
      res = {
        ...action,
        cardInstanceId: one(action.cardInstanceId),
        ...(action.hostInstanceId !== undefined && { hostInstanceId: one(action.hostInstanceId) }),
        ...(action.trashFirst && { trashFirst: many(action.trashFirst) }),
      };
      break;
    case 'PLAY_OPERATION_OR_EVENT':
    case 'ADVANCE_CARD':
    case 'SCORE_AGENDA':
    case 'REZ_CARD':
    case 'USE_ABILITY':
    case 'TRASH_RESOURCE':
    case 'SET_CREDIT_HOLD':
      res = { ...action, cardInstanceId: one(action.cardInstanceId) };
      break;
    case 'BREAK_SUBROUTINE':
    case 'BOOST_BREAKER':
      res = { ...action, breakerInstanceId: one(action.breakerInstanceId) };
      break;
    case 'RESOLVE_PROMPT': {
      const ch = action.choice;
      let choice: PromptChoice;
      switch (ch.kind) {
        case 'discard':
          choice = { ...ch, cardInstanceIds: many(ch.cardInstanceIds) };
          break;
        case 'access_trash':
          choice = { ...ch, ...(ch.alternativeId !== undefined && { alternativeId: one(ch.alternativeId) }) };
          break;
        case 'access_order':
          choice = { ...ch, optionId: text(ch.optionId) };
          break;
        case 'effect_choice':
          choice = { ...ch, optionId: text(ch.optionId), ...(ch.trashFirst && { trashFirst: many(ch.trashFirst) }) };
          break;
        case 'effect_cards':
          choice = { ...ch, cardInstanceIds: many(ch.cardInstanceIds), ...(ch.trashFirst && { trashFirst: many(ch.trashFirst) }) };
          break;
        default:
          choice = { ...ch };
      }
      res = { ...action, choice };
      break;
    }
    default:
      res = { ...action };
  }
  // The player's split of the payment names their own active cards (manual payment)
  if (action.payment) res = { ...res, payment: { ...action.payment, cards: action.payment.cards.map(c => ({ cardInstanceId: one(c.cardInstanceId), credits: c.credits })) } };
  return ok ? res : null;
}

/**
 * A client's action, in its viewer ids, as the engine's action. An id that is
 * not in the viewer's map (a card they cannot see, or a stale id) makes the
 * action illegal.
 */
export function toEngineAction(action: GameAction, ids: ViewIds): GameAction {
  const res = mapAction(action, id => ids.real[id], VIEW_ID);
  if (!res) throw new IllegalActionError('That card is not in your view');
  return res;
}

/** An engine action in a viewer's ids (their legal actions, their declared intent); null if it names a card they cannot see. */
export function fromEngineAction(action: GameAction, ids: ViewIds): GameAction | null {
  return mapAction(action, id => ids.view[id]);
}

