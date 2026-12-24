/**
 * What Datastream (datastream.cone.be) sends about a game, as far as the bridge reads it, and the words its published
 * contract leaves open. Everything a player gets is their own view of the game; the bridge reads nothing else.
 *
 * The contract is https://datastream.cone.be/developers/openapi.json (GameView, Prompt, Option, LogLine, GameDeck):
 * unknown fields are ignored, and ids are opaque strings that are never built, only sent back.
 */
import type { SideCode } from '../core';

/** A card as this player sees it: no `card_id` or `title` when they may not know it. `oid` is fresh on every zone change. */
export interface DsCard {
  oid: string;
  faceup: boolean;
  rezzed?: boolean;
  card_id?: string;
  title?: string;
  counters?: Record<string, number>;
  /** The oid of the card it is hosted on. */
  host?: string;
  /** Its strength now (ice and icebreakers). */
  strength?: number;
}

export interface DsServer {
  name: string;
  /** Innermost first. */
  ice: DsCard[];
  root: DsCard[];
}

export interface DsRun {
  server: string;
  /** 1 is the outermost ice; null once past all ice. */
  position?: number | null;
  position_vacant?: boolean;
  ice_count?: number;
  phase: string;
  bad_publicity_fund?: number;
  encounter?: { ice?: string; strength?: number; subs?: { broken_by?: string | null; fired?: boolean }[] };
  accessing?: DsCard;
}

export interface DsOption {
  id: string;
  label: string;
  verb?: string;
  /** One of the turn's actions. */
  action?: boolean;
  category?: 'basic' | 'card' | 'run' | 'board' | 'ability' | 'pass' | 'choice';
  card_oid?: string;
  cards?: string[];
  card_id?: string;
  card_title?: string;
  target?: { kind: 'hq' | 'rd' | 'archives' | 'remote' | 'new_remote'; server?: number };
}

export interface DsPrompt {
  id: string;
  kind: string;
  options: DsOption[];
  /** `server`: the server of a choice of access. */
  context?: { at?: string; remaining?: number; server?: string };
  /** The id of the option taken when you let it be. */
  default?: string | null;
  /** The card that asks, where one does. */
  asked_by?: { controller?: SideCode; title?: string } | null;
  /** Every option happens anyway: only their order is chosen. */
  order_only?: boolean;
}

export interface DsView {
  you: SideCode;
  turn: { number: number; active: SideCode; runs?: number };
  winner: SideCode | null;
  corp: { credits: number; clicks: number; bad_publicity: number; agenda_points: number; hand_size?: number; hq_count: number; rd_count: number; identity: DsCard[]; score_area: DsCard[] };
  runner: {
    credits: number;
    clicks: number;
    tags: number;
    core_damage: number;
    agenda_points: number;
    hand_size?: number;
    grip_count: number;
    stack_count: number;
    memory: { used?: number; limit?: number };
    identity: DsCard[];
    rig: DsCard[];
    heap: DsCard[];
    score_area: DsCard[];
  };
  servers: DsServer[];
  archives: DsCard[];
  play_area?: DsCard[];
  removed?: DsCard[];
  /** Cards hosted on a card without being installed. */
  hosted?: DsCard[];
  hand: DsCard[];
  run?: DsRun | null;
  prompt?: DsPrompt | null;
  /** A time travel game's rules; null for an ordinary game. */
  time_travel?: unknown;
}

/** A line of the stream, by the fields the contract gives meaning to (never its English text). */
export interface DsLogLine {
  seq: number;
  type: string;
  side?: SideCode;
  run_start?: boolean;
  /** On a run's first line and its success line. */
  server?: string;
  /** An access line's card, by title. */
  accessed?: string;
  /** A trashed card's id, where the reader may know it. */
  trashed?: string;
  agenda?: { points: number; title: string };
  /** The cards we just looked at, by id, top first. */
  looked?: { source: string | null; cards: string[]; choice: boolean };
}

/** One game as `GET /games/{id}` gives it, with the whole log. */
export interface DsPage {
  game_id: string;
  view: DsView;
  log: DsLogLine[];
}

/** A decklist: the identity and each card with its count, by card id (GameDeck's groups, flattened). */
export interface DsDeck {
  identity: string;
  cards: { card_id: string; count: number }[];
}

export interface DsDecks {
  own: DsDeck;
  /** Null when the opponent keeps it hidden. */
  opponent: DsDeck | null;
}

/**
 * Words the contract doesn't list. Those marked "seen" were on real pages (the site's public practice scenarios and
 * puzzles, 2026-12-24), "code" are names the site's own page checks for, and "guess" ones have been met nowhere. A word
 * that is not in these lists stops the bridge; it is never read as the nearest one.
 */
export const WORDS = {
  /** run.phase (seen, but `initiation`: code). */
  phases: { initiation: 'initiation', 'approach ice': 'approach_ice', 'encounter ice': 'encounter_ice', movement: 'movement', success: 'access', 'success (breach)': 'access' },
  /** prompt.context.at of a run's paid ability windows (seen, but the first and fourth: code). */
  runWindows: {
    step_initiation_paw: 'run_initiation',
    step_approach_paw: 'approach_ice',
    step_encounter_paw: 'encounter',
    step_before_jack_out_paw: 'movement',
    step_after_jack_out_paw: 'move_inward',
  },
  /** prompt.context.at of a turn's paid ability windows (seen: Corp draw and action, Runner loop; the rest guess). */
  turnWindows: {
    step_corp_turn_draw_phase_paw: 'corp_draw',
    step_corp_turn_action_phase_paw: 'corp_action',
    step_corp_turn_discard_phase_paw: 'corp_discard',
    step_runner_turn_begin_paw: 'runner_turn_start',
    step_runner_turn_loop_paw: 'runner_action',
    step_runner_turn_discard_phase_paw: 'runner_discard',
  },
  /** prompt.kind the board alone answers (seen). `action` is the turn's action after its window is passed. */
  kinds: { action: 'action', window: 'paid_ability_window', mulligan: 'mulligan', discard: 'discard', access: 'mid_access', jackOut: 'jack_out', accessOrder: 'access_choice' },
  /** prompt.kind that asks where a move already chosen goes (seen: choose_server; code: the others). */
  placing: ['choose_server', 'choose_ice', 'choose_host'],
  /** prompt.kind that asks what an install trashes to make room (seen). */
  makingRoom: ['install_trash', 'install_trash_optional'],
  /** Card.counters (seen, but `power` and `agenda`: code). `advancement` is a field of its own in our engine. */
  counters: ['advancement', 'virus', 'power', 'credit', 'agenda'],
  /** Option.verb (seen, but `steal`: guess): what an option does. */
  verbs: {
    credit: 'credit',
    draw: 'draw',
    tag: 'remove_tag',
    trash: 'trash',
    purge: 'purge',
    advance: 'advance',
    score: 'score',
    rez: 'rez',
    boost: 'pump',
    breaks: 'break',
    paid: 'paid',
    jackOut: 'jack_out',
    mulligan: 'mulligan',
    steal: 'steal',
    accessRest: 'access_rest',
  },
  /** The verbs of the answers that do nothing (seen). */
  declining: ['pass', 'no', 'done', 'keep', 'continue'],
  /** What an option's label says, where it has no verb. */
  labels: {
    credit: /\bcredit\b/i,
    draw: /\bdraw\b/i,
    tag: /\btag\b/i,
    trash: /\btrash\b/i,
    purge: /\bpurge\b/i,
    advance: /\badvance\b/i,
    score: /\bscore\b/i,
    rez: /\brez\b/i,
    faceup: /\bface ?-?up\b/i,
    boost: /\bstrength\b|\bpump\b|\bboost\b/i,
    breaks: /\bbreak\b/i,
    jackOut: /\bjack(ing)? out\b/i,
    mulligan: /\bmulligan\b/i,
    decline: /\b(no|not|don.t|decline|leave|skip|none|done|pass|keep|continue|nothing)\b/i,
  },
} as const;

type Said = Exclude<keyof typeof WORDS.labels, 'faceup' | 'decline'>;

/** Whether an option does this: by its verb, else by its label. */
export const does = (o: DsOption, what: Said): boolean => (o.verb ? o.verb === WORDS.verbs[what] : WORDS.labels[what].test(o.label));

/** Whether an option is the answer that does nothing. */
export const declines = (o: DsOption): boolean => (o.verb ? (WORDS.declining as readonly string[]).includes(o.verb) : WORDS.labels.decline.test(o.label));
