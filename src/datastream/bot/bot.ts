/**
 * The bot at work: it takes the invites it can play, plays its games one move at a time, and finishes every game it
 * starts. It never writes to an opponent, never concedes and never claims a win on time.
 *
 * Nothing it decides or keeps looks at who the opponent is; only whether they are a bot, since bots may not play each
 * other there.
 */
import type { SideCode } from '../../core';
import { betaDefaultDecks, STARTER_DECKS, type DeckList } from '../../data/decks';
import { NSG_SAMPLE_DECKS } from '../../data/testDecks/nsgSamples';
import { STARTUP_POOL_DECKS } from '../../data/testDecks/startupPool';
import { Bridge, type BridgeMemory } from '../bridge';
import { dsDeck } from '../cards';
import { fallbackOption } from '../fallback';
import type { DsDeck, DsDecks, DsLogLine, DsOption, DsPage, DsPrompt, DsView } from '../page';
import { standIn } from '../standIn';
import { ApiError, type Api } from './api';
import type { SavedGame, Store } from './store';

export interface BotConfig {
  /** The decks it plays by format and side, by our ids; an invite to a format that isn't here is declined. */
  decks: Record<string, Record<SideCode, string[]>>;
  /** Invites beyond this many games are answered "busy". */
  maxGames: number;
  /** The format its challenge links are set to, where the site lets its sign-in do so. */
  linkFormat: string;
}

/** Decks legal in each format, and every card of the format is in our game (the default Casual has many we lack). */
export const DEFAULT_CONFIG: BotConfig = {
  decks: {
    standard: { corp: ['std-no-docs-allowed', 'std-myoshued-leogards'], runner: ['std-i-love-hate', 'std-cemmodeluxe-s-ma-zahya'] },
    startup: { corp: ['su-de-profundis'], runner: ['su-hare-song'] },
    core: { corp: ['hb-precision-design'], runner: ['zahya-sadeghi'] },
    system_gateway: { corp: ['hb-precision-design'], runner: ['zahya-sadeghi'] },
  },
  maxGames: 5,
  linkFormat: 'standard',
};

interface GameRow {
  id: string;
  status: 'open' | 'playing' | 'paused' | 'over' | 'stopped' | 'cancelled';
  your_move: boolean;
  end_pending?: boolean;
}
interface Invite {
  game_id: string;
  from_bot?: boolean;
  your_side: SideCode;
  tempo: string;
  format: string;
  time_travel?: unknown;
  resumed_from?: unknown;
  busy?: unknown;
}
interface GamePage {
  game: { id: string; status: GameRow['status']; paused?: string | null; winner?: SideCode | null; win_kind?: string | null; format?: string };
  view: DsView;
  log: DsLogLine[];
}
interface Decklist {
  identity: { card_id: string };
  groups: { cards: { card_id: string; count: number }[] }[];
}

const MINUTE = 60_000;
/** Between looks at the games: after a move somewhere lately, and when nothing has moved for a while. */
const BUSY_MS = 10_000;
const IDLE_MS = 80_000;
const LATELY_MS = 10 * MINUTE;
/** Between looks at the invites. With IDLE_MS this stays under the site's 120 calls an hour for a bot with nothing to do. */
const INVITES_MS = 80_000;
/** Between two readings of the whole list of games, for a change that was never told or a game left alone after refusals. */
const RELIST_MS = 60 * MINUTE;
/** Between two moves, so that a person can follow. */
const MOVE_GAP_MS = 1_000;
/** Turned down or changed this often in a row, a game is left alone for a while. */
const MAX_REFUSALS = 8;
/** A question the program died on this often is answered without the AI. */
const MAX_TRIES = 2;

const deckOf = (list: Decklist): DsDeck => ({
  identity: list.identity.card_id,
  cards: list.groups.flatMap(g => g.cards.map(({ card_id, count }) => ({ card_id, count }))),
});

/** One of our decks by id, or a stop: a config that names none is a mistake to hear about at the start. */
export function ourDeck(id: string): DeckList {
  const found = [...betaDefaultDecks(), ...STARTUP_POOL_DECKS, ...NSG_SAMPLE_DECKS, ...STARTER_DECKS].find(d => d.id === id);
  if (!found) throw new Error(`no deck "${id}"`);
  return found;
}

/** A game's bridge. `before`: what it remembered when the last question was put to it, for a move that never got there. */
interface Table {
  bridge: Bridge;
  decks: DsDecks;
  before: { prompt: string; memory: BridgeMemory } | null;
}

export class Bot {
  private cursor: string | null = null;
  private listedAt = 0;
  private invitesAt = 0;
  private movedAt = 0;
  /** The site said no to a change of our settings: not asked again until the next start. */
  private settingsRefused = false;
  /** The games to look at: a change is told once, so they stay here until that look went through. */
  private readonly toMove = new Set<string>();
  private readonly tables = new Map<string, Table>();

  constructor(
    private readonly api: Api,
    private readonly store: Store,
    private readonly config: BotConfig,
    private readonly say: (line: string) => void,
    private readonly pause: (ms: number) => Promise<void>,
    private readonly now: () => number = Date.now
  ) {}

  /** One look at everything. Returns how long to wait before the next. */
  async round(): Promise<number> {
    if (await this.changes()) await this.settings();
    if (this.now() - this.invitesAt >= INVITES_MS) {
      this.invitesAt = this.now();
      await this.invites();
    }
    for (const id of [...this.toMove]) {
      try {
        await this.play(id);
        this.toMove.delete(id);
      } catch (e) {
        // One game the site can't serve now doesn't hold up the others
        if (!(e instanceof ApiError) || e.status < 500) throw e;
        this.say(`game ${id} has to wait: ${e.message}`);
      }
    }
    return this.now() - this.movedAt < LATELY_MS ? BUSY_MS : IDLE_MS;
  }

  /** Notes the games to look at. True when it read the whole list. */
  private async changes(): Promise<boolean> {
    const whole = this.cursor === null || this.now() - this.listedAt >= RELIST_MS;
    const { cursor, items } = await this.api.get<{ cursor: string; items: GameRow[] }>(`/me/changes${whole ? '' : `?since=${encodeURIComponent(this.cursor!)}`}`);
    if (whole) this.listedAt = this.now();
    // A game that ended while the bot was off is not among those still going
    if (whole) for (const id of this.store.games()) if (!items.some(g => g.id === id)) this.toMove.add(id);
    for (const g of items) {
      if (g.status === 'over' || g.status === 'stopped' || g.status === 'cancelled') {
        if (this.store.game(g.id) || g.end_pending) this.toMove.add(g.id);
      } else if (g.status !== 'open' && g.your_move) this.toMove.add(g.id);
    }
    // Last, so that a look that failed halfway is taken again
    this.cursor = cursor;
    return whole;
  }

  /**
   * Our links offer games in formats we have the cards of: a new account's are Casual, where we lack many. Formats the
   * bot's owner chose on the site stay as they are when it plays all of them.
   */
  private async settings(): Promise<void> {
    const format = this.config.linkFormat;
    if (this.settingsRefused) return;
    try {
      const me = await this.api.get<{ default_format?: string }>('/me');
      if (me.default_format !== format) {
        await this.api.put('/me', { default_format: format });
        this.say(`the bot's format is now ${format}`);
      }
      const { items } = await this.api.get<{ items: { id: string; format?: string; formats?: string[] | 'any' }[] }>('/me/links');
      const plays = (f: string | undefined) => f !== undefined && f in this.config.decks;
      for (const link of items) if (link.formats === 'any' || !(link.formats ?? [link.format]).every(plays)) {
        await this.api.put(`/me/links/${encodeURIComponent(link.id)}`, { format });
        this.say(`the bot's link now starts ${format} games`);
      }
    } catch (e) {
      if (!(e instanceof ApiError) || e.status >= 500 || e.status === 429) throw e;
      this.settingsRefused = true;
      this.say(`the site doesn't let the bot set its own format (${e.message}): until its owner does, invites have to name ${format}`);
    }
  }

  private async invites(): Promise<void> {
    const { items } = await this.api.get<{ items: Invite[] }>('/me/invites');
    for (const invite of items) {
      const path = `/games/${encodeURIComponent(invite.game_id)}`;
      const decks = this.config.decks[invite.format]?.[invite.your_side];
      const no = invite.from_bot ? 'bots may not play each other' : invite.time_travel ? 'a time travel game' : invite.resumed_from ? 'a game played on from another' : !decks?.length ? `the ${invite.format} format` : null;
      try {
        if (no) {
          this.say(`invite declined: ${no}`);
          await this.api.post(`${path}/decline`);
        } else if (this.store.games().length >= this.config.maxGames) {
          if (!invite.busy) await this.api.post(`${path}/busy`);
        } else {
          const list = ourDeck(decks![Math.floor(Math.random() * decks!.length)]);
          const { identity, cards } = dsDeck(list);
          await this.api.post(`${path}/accept`, { deck: { identity, cards: Object.fromEntries(cards.map(c => [c.card_id, c.count])) }, accept_tempo: invite.tempo });
          this.say(`game ${invite.game_id} accepted: ${invite.format}, ${invite.your_side}, ${list.name}`);
          this.store.saveGame(invite.game_id, await this.sitDown(path));
          this.toMove.add(invite.game_id);
        }
      } catch (e) {
        // Taken back, or refused with a reason: the other invites still get their answer
        if (!(e instanceof ApiError) || e.status >= 500 || e.status === 429) throw e;
        this.say(`invite ${invite.game_id}: ${e.message}`);
      }
    }
  }

  /** Plays our moves in one game until it is the opponent's turn to answer, or the game is over. */
  private async play(id: string): Promise<void> {
    const path = `/games/${encodeURIComponent(id)}`;
    let page: GamePage;
    try {
      page = await this.api.get<GamePage>(path);
    } catch (e) {
      if (!(e instanceof ApiError) || (e.status !== 404 && e.status !== 403)) throw e;
      this.say(`game ${id} is gone`);
      this.close(id, { gone: true });
      return;
    }
    let refused = 0;
    const turnedDown = new Set<string>();
    while (refused < MAX_REFUSALS) {
      const { status } = page.game;
      if (status === 'over' || status === 'stopped' || status === 'cancelled') return this.finish(id, page);
      const { prompt } = page.view;
      if (status !== 'playing' || page.game.paused || !prompt?.options.length) return;
      const game = this.store.game(id) ?? (await this.sitDown(path));
      const option = this.choose(id, page, prompt, game, turnedDown);
      await this.pause(MOVE_GAP_MS);
      try {
        page = await this.api.post<GamePage>(`${path}/moves`, { prompt_id: prompt.id, option: option.id, since: 0 });
        this.movedAt = this.now();
        this.store.saveGame(id, { ...game, moves: game.moves + 1 });
        refused = 0;
        turnedDown.clear();
      } catch (e) {
        if (!(e instanceof ApiError) || (e.status !== 409 && e.status !== 400)) throw e;
        refused++;
        this.say(`game ${id}: "${option.label}" (${prompt.kind}) refused, ${e.message}`);
        if (e.status === 400) turnedDown.add(option.id);
        page = await this.api.get<GamePage>(path);
        if (page.view.prompt?.id !== prompt.id) turnedDown.clear();
      }
    }
    this.say(`game ${id} is stuck: every answer is refused. It is tried again within the hour`);
  }

  /** The decklists of a game that starts. */
  private async sitDown(path: string): Promise<SavedGame> {
    const lists = await this.api.get<Decklist & { opponent?: { list: Decklist | null } | null }>(`${path}/deck`);
    return { own: deckOf(lists), opponent: lists.opponent?.list ? deckOf(lists.opponent.list) : null, guess: null, memory: null, moves: 0, fallbacks: [], thinking: null };
  }

  /** The answer to this question, and `game` brought up to date with it. */
  private choose(id: string, page: GamePage, prompt: DsPrompt, game: SavedGame, turnedDown: Set<string>): DsOption {
    const withoutAi = (why: string, left = prompt.options.filter(o => !turnedDown.has(o.id))): DsOption => {
      game.fallbacks.push(`${prompt.kind}: ${why}`);
      this.say(`game ${id}: answered without the AI (${prompt.kind}): ${why}`);
      return fallbackOption({ ...prompt, options: left.length ? left : prompt.options });
    };
    const ds: DsPage = { game_id: id, view: page.view, log: page.log };
    const table = this.table(id, page, game);
    // The same question again: our last answer to it never counted
    if (table.before?.prompt === prompt.id) table.bridge.memory = table.before.memory;
    table.before = { prompt: prompt.id, memory: { ...table.bridge.memory } };
    if (turnedDown.size) {
      table.bridge.memory = { ...table.bridge.memory, asked: null, picks: [] };
      game.memory = table.bridge.memory;
      return withoutAi('the site refused our move');
    }
    const tries = game.thinking?.prompt === prompt.id ? game.thinking.tries + 1 : 1;
    if (tries > MAX_TRIES) {
      game.thinking = null;
      return withoutAi('the program stopped twice on this question');
    }
    game.thinking = { prompt: prompt.id, tries };
    this.store.saveGame(id, game);
    let option: DsOption;
    try {
      const answer = table.bridge.answer(ds)!;
      ({ option } = answer);
      if (answer.fallback) withoutAi(answer.fallback);
    } catch (e) {
      // A fault of ours must not leave the opponent waiting
      this.tables.delete(id);
      option = withoutAi(`the AI failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    game.thinking = null;
    game.memory = this.tables.get(id)?.bridge.memory ?? null;
    return option;
  }

  /** The bridge of this game, with what it remembers where that still fits the page. */
  private table(id: string, page: GamePage, game: SavedGame): Table {
    let table = this.tables.get(id);
    if (!table) {
      const decks: DsDecks = { own: game.own, opponent: game.opponent };
      table = { bridge: new Bridge(page.view.you, decks), decks, before: null };
      if (game.memory) table.bridge.memory = game.memory;
      this.tables.set(id, table);
    }
    if (!game.opponent) {
      game.guess = standIn(page.view, game.guess);
      table.decks.opponent = game.guess.deck;
    }
    // A move that was taken back: what we remember is of a game that didn't happen
    const newest = page.log.reduce((n, l) => Math.max(n, l.seq), 0);
    if (newest < table.bridge.memory.carried.seq) {
      table.bridge = new Bridge(page.view.you, table.decks);
      table.before = null;
      game.memory = null;
    }
    return table;
  }

  private async finish(id: string, page: GamePage): Promise<void> {
    const { status, winner, win_kind, format } = page.game;
    if (status !== 'cancelled') {
      await this.api.post(`/games/${encodeURIComponent(id)}/end_seen`).catch(e => {
        if (!(e instanceof ApiError) || e.status !== 409) throw e;
      });
    }
    const game = this.store.game(id);
    const { you, turn } = page.view;
    const result = { status, side: you, won: winner ? winner === you : null, how: win_kind ?? null, turns: turn.number, format };
    this.say(`game ${id} is ${status}: ${winner ? (winner === you ? 'we won' : 'we lost') : 'no winner'} as ${you}, turn ${turn.number}, ${game?.moves ?? 0} moves, ${game?.fallbacks.length ?? 0} without the AI`);
    this.close(id, { ...result, own: game?.own, moves: game?.moves, fallbacks: game?.fallbacks });
  }

  private close(id: string, report: object): void {
    if (this.store.game(id)) this.store.finish(id, report);
    this.tables.delete(id);
  }
}
