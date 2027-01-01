/**
 * Datastream's view of a game as a board our engine and AI can read (GameState).
 *
 * Three sources, in this order: what the view shows; what follows from the log and the two decklists; and what our own
 * engine carried over from our last move (`Carried.shadow`), for the facts Datastream never sends (once-per-turn
 * abilities used, a card's own choices, the inside of our run). The view wins wherever they differ.
 *
 * The opponent's hidden cards are dealt from their decklist less every card seen. Where each lies is a placeholder: the
 * AI reads the hidden cards as one pool and deals its own guess from it (src/ai/hiddenPool.ts, runnerReply.ts).
 *
 * What can't be known safely throws CannotTranslate with the reason; what the AI can do without is a note.
 */
import {
  availableCredits,
  breakerStrength,
  cardDef,
  findCardAnywhere,
  getCardDefinition,
  getCardScript,
  hasKeyword,
  iceStrength,
  iceSubroutines,
  installedIce,
  maxHandSize,
  type CardInstance,
  type GameState,
  type PriorityWindow,
  type RunPhase,
  type RunState,
  type ServerState,
  type SideCode,
  type WindowStep,
} from '../core';
import { newRunState } from '../core/engine/actions/run';
import { advancementRequirement, agendaPoints, memoryLimit, trashCost, TurnFlag } from '../core/engine/cardEffects';
import { cannotBreakKey, setRunFlag } from '../core/engine/flags';
import { revealInHand } from '../core/engine/helpers';
import { grantRunSubroutines, iceScript } from '../core/engine/ice';
import { updateKnowledge } from '../core/engine/rdKnowledge';
import { activeCards, runEventCards } from '../core/engine/triggers';
import { ourCard } from './cards';
import { WORDS, type DsCard, type DsDeck, type DsDecks, type DsLogLine, type DsPage, type DsRun, type DsView } from './page';

/** The position can't be translated without guessing; the message says what is missing. */
export class CannotTranslate extends Error {}
const stop = (why: string): never => {
  throw new CannotTranslate(why);
};

/** What the bridge keeps between two of our moves (plain JSON, so a bot can store it with the game). */
export interface Carried {
  /** Our engine's board after our last move, or null (no move yet, or our engine couldn't follow it). */
  shadow: GameState | null;
  /** Datastream's card ids as ours, as of the last page. */
  ids: Record<string, string>;
  /** The turn each card on the table came in, for the cards we saw come in ('' for one that was there before us). */
  since: Record<string, string>;
  /** The last log line read. */
  seq: number;
  /** Corp assets left without ice, counted over the Runner's turns; `lost` of them in the last one, `left` for the next. */
  bare: { turn: number; exposed: number; trashed: number; lost: number; left: number };
}

export const nothingCarried = (): Carried => ({ shadow: null, ids: {}, since: {}, seq: 0, bare: { turn: 0, exposed: 0, trashed: 0, lost: 0, left: 0 } });

export interface Board {
  state: GameState;
  ids: Record<string, string>;
  since: Record<string, string>;
  seq: number;
  bare: Carried['bare'];
  /** What the AI plays without on this board. */
  notes: string[];
}

/** Facts on a card that Datastream doesn't send, kept from our own engine's board. */
const CARRIED_FACTS = ['installedTurn', 'flipped', 'chosenSubtypes', 'chosenCardId', 'chosenServerId', 'cannotScoreTurn', 'losesAbilitiesThroughCorpTurn', 'scoredTurn', 'asAgendaPoints', 'runnerKnows'] as const;

/** 'remote3' as our 'remote-3'; the centrals are named alike. */
export function ourServer(name: string): string {
  const remote = /^remote(\d+)$/.exec(name);
  if (remote) return `remote-${remote[1]}`;
  return name === 'hq' || name === 'rd' || name === 'archives' ? name : stop(`a server named "${name}"`);
}

// --- Whose card is which ----------------------------------------------------------

interface Slot {
  id: string;
  code: string;
}

/** Every card of both decks under one id each, numbered as our engine numbers a new game (identities, Corp, Runner). */
function registry(decks: { corp: DsDeck; runner: DsDeck }): { corp: Slot[]; runner: Slot[]; corpId: Slot; runnerId: Slot } {
  let n = 1;
  const slot = (card_id: string): Slot => {
    const def = ourCard({ card_id }) ?? stop(`a card we don't have: ${card_id}`);
    return { id: `inst-${n++}`, code: def.code };
  };
  const deck = (d: DsDeck) => d.cards.flatMap(c => Array.from({ length: c.count }, () => slot(c.card_id)));
  const corpId = slot(decks.corp.identity);
  const runnerId = slot(decks.runner.identity);
  return { corpId, runnerId, corp: deck(decks.corp), runner: deck(decks.runner) };
}

/** Where every card of our engine's board is, by id, in the words `zone` uses below. */
function shadowZones(s: GameState): Map<string, string> {
  const at = new Map<string, string>();
  const put = (zone: string, cards: CardInstance[]) => {
    for (const c of cards) {
      at.set(c.instanceId, zone);
      put('hosted', c.hostedCards ?? []);
    }
  };
  put('hq', s.corp.hq);
  put('grip', s.runner.grip);
  put('archives', [...s.corp.archives.faceUp, ...s.corp.archives.faceDown]);
  for (const v of Object.values(s.corp.servers)) {
    put(`${v.id}/ice`, v.ice);
    put(`${v.id}/root`, v.root);
  }
  put('rig', [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources]);
  put('heap', s.runner.heap);
  put('score', [...s.corp.scoreArea, ...s.runner.scoreArea]);
  put('removed', s.removedFromGame);
  put('aside', s.setAside ?? []);
  return at;
}

type Kind = 'ice' | 'main' | 'upgrade' | 'any';
const isKind = (code: string, kind: Kind): boolean => {
  const type = getCardDefinition(code).type_code;
  if (kind === 'any') return true;
  if (kind === 'main') return type === 'agenda' || type === 'asset';
  return type === kind;
};

/** Gives every card of the view an id of the registry, and deals the hidden ones from what is left. */
class Claims {
  readonly ids: Record<string, string> = {};
  private readonly free: Map<string, Slot>;
  private readonly zones: Map<string, string>;

  constructor(
    slots: Slot[],
    private readonly before: Carried
  ) {
    this.zones = before.shadow ? shadowZones(before.shadow) : new Map();
    // Hidden cards keep their places from our engine's board: a hand first (what gets installed or thrown away comes
    // from there), then the decks from the top (what gets drawn)
    const s = before.shadow;
    const places = new Map((s ? [...s.corp.hq, ...s.runner.grip, ...s.corp.rd, ...s.runner.stack] : []).map((c, i) => [c.instanceId, i]));
    const rank = (x: Slot) => places.get(x.id) ?? places.size;
    this.free = new Map([...slots].sort((a, b) => rank(a) - rank(b)).map(x => [x.id, x]));
  }

  private take(oid: string | null, id: string): Slot {
    const slot = this.free.get(id)!;
    this.free.delete(id);
    if (oid !== null) this.ids[oid] = id;
    return slot;
  }

  /** The cards whose name we see, all at once: the same card as last time first, then the one our engine put there. */
  open(cards: { card: DsCard; zone: string }[]): void {
    let left = cards.map(({ card, zone }) => {
      const def = ourCard(card) ?? stop(`a card we don't have: ${card.title ?? card.card_id}`);
      return { oid: card.oid, code: def.code, zone };
    });
    const rounds: ((c: (typeof left)[number]) => string | undefined)[] = [
      c => {
        const id = this.before.ids[c.oid];
        return id && this.free.get(id)?.code === c.code ? id : undefined;
      },
      c => [...this.free.values()].find(s => s.code === c.code && this.zones.get(s.id) === c.zone)?.id,
      c => [...this.free.values()].find(s => s.code === c.code)?.id,
    ];
    for (const find of rounds) {
      left = left.filter(c => {
        const id = find(c);
        if (id) this.take(c.oid, id);
        return !id;
      });
    }
    if (left.length) stop(`more copies of ${getCardDefinition(left[0].code).title} than the decklist has`);
  }

  /** A facedown card on the table: what it was dealt as last time, or a card its place allows. */
  facedown(card: DsCard, kind: Kind): Slot {
    const kept = this.free.get(this.before.ids[card.oid] ?? '');
    if (kept && isKind(kept.code, kind)) return this.take(card.oid, kept.id);
    const fits = [...this.free.values()].filter(s => isKind(s.code, kind));
    // An advanced card is more likely an agenda than an asset; a remote's only card may still be an upgrade
    const found = (card.counters?.advancement ? fits.find(s => getCardDefinition(s.code).type_code === 'agenda') : undefined) ?? fits[0] ?? (kind === 'main' ? [...this.free.values()].find(s => isKind(s.code, 'upgrade')) : undefined);
    return this.take(card.oid, (found ?? stop('a facedown card that fits nothing left in the decklist')).id);
  }

  /** `count` hidden cards from what is left of a deck. */
  deal(count: number, from: ReadonlySet<string>): Slot[] {
    const left = [...this.free.values()].filter(s => from.has(s.id)).slice(0, count);
    if (left.length < count) stop('fewer cards left in a decklist than are hidden');
    return left.map(s => this.take(null, s.id));
  }

  /** How many cards of a deck are still to be placed. */
  left(from: ReadonlySet<string>): number {
    return [...this.free.keys()].filter(id => from.has(id)).length;
  }
}

// --- The log ----------------------------------------------------------------------

interface TurnFacts {
  runs: { server: string; successful: boolean }[];
  steals: number;
  corpCardsTrashed: number;
  /** Those cards, with the server of the run they were trashed on. */
  trashed: { code: string; server: string }[];
  accessed: number;
  scored: number;
  /** Installed programs trashed, by anyone. */
  programsTrashed: number;
}

/** What the log says about the turn in progress and the Runner's last full turn. A `turn` line begins each turn. */
function turnFacts(log: DsLogLine[], active: SideCode): { now: TurnFacts; lastRunner: TurnFacts } {
  const fresh = (): TurnFacts => ({ runs: [], steals: 0, corpCardsTrashed: 0, trashed: [], accessed: 0, scored: 0, programsTrashed: 0 });
  let now = fresh();
  let side: SideCode | null = null;
  let lastRunner = fresh();
  for (const line of log) {
    if (line.type === 'turn') {
      if (side === 'runner') lastRunner = now;
      now = fresh();
      side = line.side ?? null;
    } else if (line.run_start && line.server) now.runs.push({ server: ourServer(line.server), successful: false });
    else if (line.type === 'success' && now.runs.length) now.runs[now.runs.length - 1].successful = true;
    else if (line.type === 'steal') now.steals++;
    else if (line.type === 'score') now.scored += line.agenda?.points ?? 0;
    else if (line.accessed) now.accessed++;
    else if (line.type === 'trash' && line.trashed) {
      const card = ourCard({ card_id: line.trashed });
      if (card?.type_code === 'program' && !WORDS.log.fromHand.test(line.text ?? '')) now.programsTrashed++;
      if (side !== 'runner' || card?.side_code !== 'corp' || !WORDS.log.byRunner.test(line.text ?? '')) continue;
      now.corpCardsTrashed++;
      now.trashed.push({ code: card.code, server: now.runs.at(-1)?.server ?? '' });
    }
  }
  // Before its first heading (a turn the log hasn't opened yet) the facts belong to the turn before
  if (side && side !== active) return { now: fresh(), lastRunner: side === 'runner' ? now : lastRunner };
  return { now, lastRunner };
}

/** The titles the Runner has accessed in a remote's root, by our server id. */
function accessedInRemotes(log: DsLogLine[]): Map<string, Set<string>> {
  const seen = new Map<string, Set<string>>();
  let server: string | null = null;
  for (const line of log) {
    if (line.run_start && line.server) server = ourServer(line.server);
    if (line.accessed && server?.startsWith('remote-')) seen.set(server, (seen.get(server) ?? new Set()).add(line.accessed));
  }
  return seen;
}

// --- The board --------------------------------------------------------------------

/** The window a prompt opens, as our engine names it; null in the active player's own action phase or no window. */
function windowOf(view: DsView): WindowStep | null {
  const prompt = view.prompt;
  if (prompt?.kind !== WORDS.kinds.window) return null;
  const at = prompt.context?.at ?? '';
  const inRun = (WORDS.runWindows as Record<string, WindowStep>)[at];
  if (inRun === 'move_inward' && view.run?.position == null) return 'approach_server';
  return inRun ?? (WORDS.turnWindows as Record<string, WindowStep>)[at] ?? stop(`a window we don't know: "${at}"`);
}

/** The board of `page`, with our own prompt for the question asked where the board alone answers it. */
export function toBoard(page: DsPage, decks: DsDecks, before: Carried = nothingCarried()): Board {
  const { view, log } = structuredClone(page);
  if (view.time_travel) stop('a time travel game');
  const me = view.you;
  const theirs = decks.opponent ?? stop('the opponent keeps their decklist hidden');
  const notes: string[] = [];
  const reg = registry({ corp: me === 'corp' ? decks.own : theirs, runner: me === 'runner' ? decks.own : theirs });
  const claims = new Claims([...reg.corp, ...reg.runner], before);
  const shadow = before.shadow;
  const sameTurn = !!shadow && shadow.turnNumber === view.turn.number && shadow.activePlayer === view.turn.active;
  const window = windowOf(view);
  const step = window === 'encounter' && !view.run?.encounter ? 'movement' : window;

  // Every card shown, with the place it is in
  const placed: { card: DsCard; zone: string }[] = [];
  const at = (zone: string, cards: DsCard[] | undefined) => cards?.forEach(card => placed.push({ card, zone }));
  at(me === 'corp' ? 'hq' : 'grip', view.hand);
  at('archives', view.archives);
  for (const s of view.servers) {
    at(`${ourServer(s.name)}/ice`, s.ice);
    at(`${ourServer(s.name)}/root`, s.root);
  }
  at('rig', view.runner.rig);
  at('heap', view.runner.heap);
  at('score', [...view.corp.score_area, ...view.runner.score_area]);
  at('removed', view.removed);
  at('hosted', view.hosted);
  at('play', view.play_area);
  // The card being accessed is shown by name there even where its own place still shows it facedown
  const accessing = view.run?.accessing;
  const known = (c: DsCard) => !!(c.card_id || c.title);
  const accessedAt = accessing && placed.find(p => p.card.oid === accessing.oid);
  if (accessedAt && !known(accessedAt.card)) Object.assign(accessedAt.card, { card_id: accessing.card_id, title: accessing.title });
  if (accessing && known(accessing) && !accessedAt) placed.push({ card: accessing, zone: 'accessing' });
  claims.open(placed.filter(p => known(p.card)));

  const shadowCards = new Map<string, CardInstance>();
  if (shadow) for (const id of shadowZones(shadow).keys()) {
    const c = findCardAnywhere(shadow, id);
    if (c) shadowCards.set(id, c);
  }
  if (shadow) for (const c of [shadow.corp.identity, shadow.runner.identity]) shadowCards.set(c.instanceId, c);
  const since: Record<string, string> = {};
  const codeOf = new Map([...reg.corp, ...reg.runner].map(s => [s.id, s.code]));
  const instance = (slot: Slot, card?: DsCard): CardInstance => {
    const c: CardInstance = { instanceId: slot.id, cardCode: slot.code, isRezzed: !!card?.rezzed, advancementCounters: 0, tokens: {}, hostedCardIds: [] };
    for (const [name, n] of Object.entries(card?.counters ?? {})) {
      if (!(WORDS.counters as readonly string[]).includes(name)) stop(`a counter we don't know: "${name}"`);
      if (name === 'advancement') c.advancementCounters = n;
      else c.tokens[name] = n;
    }
    const was = shadowCards.get(slot.id);
    if (was) {
      for (const fact of CARRIED_FACTS) if (was[fact] !== undefined) Object.assign(c, { [fact]: was[fact] });
      // Marks our scripts keep as tokens, which no counter on the page shows
      for (const [name, n] of Object.entries(was.tokens)) if (!(WORDS.counters as readonly string[]).includes(name)) c.tokens[name] = n;
    }
    return c;
  };
  const shown = (card: DsCard, kind: Kind = 'any'): CardInstance => {
    const id = claims.ids[card.oid];
    const c = instance(id ? { id, code: codeOf.get(id)! } : claims.facedown(card, kind), card);
    // A card that moved is a new object (rules 1.12.3)
    if (before.ids[card.oid] !== c.instanceId) delete c.runnerKnows;
    return c;
  };
  /** A card on the table: it also has the turn it came in, its owner's latest (cards are installed on their own turns). */
  const cameIn = (side: SideCode) => `${view.turn.number - (side === 'runner' && view.turn.active === 'corp' ? 1 : 0)}-${side}`;
  const fromTheStart = !!shadow || (view.turn.number <= 1 && view.turn.active === 'corp');
  const installed = (card: DsCard, kind?: Kind): CardInstance => {
    const c = shown(card, kind);
    since[card.oid] = before.since[card.oid] ?? (fromTheStart ? cameIn(cardDef(c).side_code as SideCode) : '');
    if (since[card.oid]) c.installedTurn ??= since[card.oid];
    return c;
  };

  // The Corp's table
  const seenByRunner = me === 'corp' ? accessedInRemotes(log) : null;
  const servers: Record<string, ServerState> = {};
  for (const id of ['hq', 'rd', 'archives']) servers[id] = { id, name: { hq: 'HQ', rd: 'R&D', archives: 'Archives' }[id]!, isRemote: false, ice: [], root: [] };
  const installedCorp = (card: DsCard, kind: Kind, serverId: string): CardInstance => {
    const c = installed(card, kind);
    // The Runner remembers what they saw rezzed (rules 10.2.2b)
    if (c.isRezzed) c.runnerKnows = true;
    else if (card.faceup) c.faceUp = true;
    else if (me === 'runner') {
      if (known(card)) c.runnerKnows = true;
      else delete c.runnerKnows;
    } else if (seenByRunner?.get(serverId)?.has(cardDef(c).title)) c.runnerKnows = true;
    return c;
  };
  for (const s of view.servers) {
    const id = ourServer(s.name);
    const isRemote = id.startsWith('remote-');
    const n = id.slice('remote-'.length);
    const server = (servers[id] ??= { id, name: `Remote Server ${n}`, isRemote, ice: [], root: [] });
    server.ice = s.ice.map(c => installedCorp(c, 'ice', id));
    // One agenda or asset in a remote's root (rules 4.6.6e); any other facedown card there is an upgrade
    let main = s.root.some(c => known(c) && isKind(ourCard(c)!.code, 'main'));
    server.root = s.root.map(c => {
      const kind: Kind = isRemote && !main ? 'main' : 'upgrade';
      if (!known(c) && kind === 'main') main = true;
      return installedCorp(c, kind, id);
    });
  }

  const rig = { programs: [] as CardInstance[], hardware: [] as CardInstance[], resources: [] as CardInstance[] };
  for (const card of view.runner.rig) {
    if (!known(card)) stop('a facedown card in the rig');
    const c = installed(card);
    const type = cardDef(c).type_code;
    (type === 'program' ? rig.programs : type === 'hardware' ? rig.hardware : rig.resources).push(c);
  }

  const faceUp: CardInstance[] = [];
  const faceDown: CardInstance[] = [];
  for (const card of view.archives) (card.faceup ? faceUp : faceDown).push(shown(card));
  const heap = view.runner.heap.map(c => shown(c));
  const hand = view.hand.map(c => shown(c));
  const corpScore = view.corp.score_area.map(card => {
    const c = shown(card);
    if (card.scored_on) c.scoredTurn = `${card.scored_on.turn}-${card.scored_on.side}`;
    return c;
  });
  const runnerScore = view.runner.score_area.map(c => shown(c));
  const removed = (view.removed ?? []).map(c => shown(c));

  // A card being played is in the play area; our engine keeps it in its owner's discard pile while it resolves
  let lockdown: CardInstance | undefined;
  let runEvent: CardInstance | undefined;
  for (const card of view.play_area ?? []) {
    const c = shown(card);
    if (cardDef(c).side_code === 'runner') {
      heap.push(c);
      runEvent = c;
    } else if (hasKeyword(c, 'lockdown')) lockdown = c;
    else faceUp.push(c);
  }

  // Hosting
  const table = [...Object.values(servers).flatMap(s => [...s.ice, ...s.root]), ...Object.values(rig).flat()];
  const byId = new Map(table.map(c => [c.instanceId, c]));
  const hostOf = (card: DsCard) => byId.get(claims.ids[card.host!] ?? '') ?? stop('a card hosted on one that is not on the table');
  for (const card of [...view.runner.rig, ...view.servers.flatMap(s => [...s.ice, ...s.root])]) {
    if (!card.host) continue;
    const host = hostOf(card);
    host.hostedCardIds.push(claims.ids[card.oid]);
    byId.get(claims.ids[card.oid])!.hostedOnId = host.instanceId;
  }
  for (const card of view.hosted ?? []) {
    if (!known(card)) stop('a facedown card hosted on another');
    (hostOf(card).hostedCards ??= []).push(shown(card));
  }

  // The hidden cards: what is left of each decklist must be exactly the cards in hands and decks we can't see
  const accessedCard = accessing && placed.some(p => p.zone === 'accessing' && p.card === accessing) ? shown(accessing) : undefined;
  const corpDeck = new Set(reg.corp.map(s => s.id));
  const runnerDeck = new Set(reg.runner.map(s => s.id));
  const fromHq = !!accessedCard && ourServer(view.run!.server) === 'hq';
  const hiddenCorp = (me === 'corp' ? 0 : view.corp.hq_count) + view.corp.rd_count - (accessedCard ? 1 : 0);
  const hiddenRunner = (me === 'runner' ? 0 : view.runner.grip_count) + view.runner.stack_count;
  // Cards a search or a look set aside: dealt with their deck here, taken out of it with the question (questions.ts)
  const cardQuestion = !!view.prompt && !(Object.values(WORDS.kinds) as string[]).includes(view.prompt.kind);
  const corpAside = cardQuestion || view.run ? Math.max(0, claims.left(corpDeck) - hiddenCorp) : 0;
  const runnerAside = cardQuestion || view.run ? Math.max(0, claims.left(runnerDeck) - hiddenRunner) : 0;
  if (claims.left(corpDeck) !== hiddenCorp + corpAside) stop(`the Corp's hidden cards don't add up: ${claims.left(corpDeck)} left in the list, ${hiddenCorp} on the table`);
  if (claims.left(runnerDeck) !== hiddenRunner + runnerAside) stop(`the Runner's hidden cards don't add up: ${claims.left(runnerDeck)} left in the list, ${hiddenRunner} on the table`);
  const deal = (n: number, from: ReadonlySet<string>) => claims.deal(n, from).map(s => instance(s));
  const hq = me === 'corp' ? hand : [...(accessedCard && fromHq ? [accessedCard] : []), ...deal(view.corp.hq_count - (accessedCard && fromHq ? 1 : 0), corpDeck)];
  const rdTop = accessedCard && !fromHq ? [accessedCard] : [];
  const rd = [...rdTop, ...deal(view.corp.rd_count + corpAside - rdTop.length, corpDeck)];
  const grip = me === 'runner' ? hand : deal(view.runner.grip_count, runnerDeck);
  const stack = deal(view.runner.stack_count + runnerAside, runnerDeck);

  const facts = turnFacts(log, view.turn.active);
  if (view.turn.runs !== undefined && view.turn.runs !== facts.now.runs.length) stop(`the log has ${facts.now.runs.length} runs this turn, the board ${view.turn.runs}`);
  const turnFlags: Record<string, number> = sameTurn ? { ...shadow!.turnFlags } : {};
  const flag = (key: string, n: number) => {
    // The log has every one of this turn's, also where our own engine drew other cards
    if (n > 0) turnFlags[key] = n;
    else delete turnFlags[key];
  };
  flag(TurnFlag.agendasStolen, facts.now.steals);
  // Its lines don't always say who trashed a card: our own engine may know of more
  const orMore = (key: string, n: number) => flag(key, Math.max(n, turnFlags[key] ?? 0));
  orMore(TurnFlag.runnerTrashedCorpCards, facts.now.corpCardsTrashed);
  orMore(TurnFlag.programsTrashed, facts.now.programsTrashed);
  flag(TurnFlag.cardsAccessed, facts.now.accessed);
  flag(TurnFlag.agendaPointsScored, facts.now.scored);
  if (view.turn.active === me && !sameTurn && view[me].clicks > 0 && log.some(l => l.type === 'turn') && facts.now.runs.length) notes.push('joined mid-turn: once-per-turn abilities already used this turn are not known');

  const bare = bareAssets(before.bare, Object.values(servers), facts, view.turn, me);
  const identity = (cards: DsCard[], slot: Slot): CardInstance => {
    if (cards[0]) claims.ids[cards[0].oid] = slot.id;
    const card = { ...instance(slot, cards[0]), isRezzed: true };
    if (cards[0]?.face) card.flipped = true;
    else delete card.flipped;
    return card;
  };
  const remotes = Object.keys(servers).flatMap(id => (id.startsWith('remote-') ? [Number(id.slice('remote-'.length))] : []));
  const mainPhase = view.turn.active === 'corp' ? 'corp_turn' : 'runner_turn';
  const state: GameState = {
    id: page.game_id,
    rng: shadow?.rng ?? { seed: 1, state: 1 },
    nextInstanceId: reg.corp.length + reg.runner.length + 3,
    pendingPrompts: [],
    nextPromptId: (shadow?.nextPromptId ?? 1) + 1,
    runsThisTurn: facts.now.runs,
    runnerLastTurnRuns: facts.lastRunner.runs,
    runnerLastTurnStoleOrTrashed: facts.lastRunner.steals + facts.lastRunner.corpCardsTrashed > 0,
    ...(facts.lastRunner.steals > 0 && { runnerLastTurnStole: true }),
    ...(bare.exposed + bare.trashed > 0 && { bareAssets: { exposed: bare.exposed, trashed: bare.trashed } }),
    turnFlags: { ...turnFlags, ...(view.turn.mark && { [`mark:${view.turn.mark}`]: 1 }) },
    removedFromGame: removed,
    turnStep: null,
    priority: null,
    stops: { corp: 'ai', runner: 'ai' },
    turnNumber: Math.max(1, view.turn.number),
    activePlayer: view.turn.active,
    phase: view.run ? 'run' : mainPhase,
    corp: {
      credits: view.corp.credits,
      clicks: view.corp.clicks,
      maxClicks: 3,
      badPublicity: view.corp.bad_publicity,
      handSizeLimit: view.corp.hand_size ?? 5,
      scoreArea: corpScore,
      score: view.corp.agenda_points,
      identity: identity(view.corp.identity, reg.corpId),
      hq,
      rd,
      archives: { faceUp, faceDown },
      servers,
      remoteCounter: Math.max(0, shadow?.corp.remoteCounter ?? 0, ...remotes),
      ...(shadow?.corp.bonusClicksNextTurn && view.turn.active === 'corp' && sameTurn && { bonusClicksNextTurn: shadow.corp.bonusClicksNextTurn }),
      ...(lockdown && { lockdown }),
      ...(shadow?.corp.secrets && { secrets: shadow.corp.secrets }),
      ...(shadow && structuredClone(knowledge(shadow))),
    },
    runner: {
      credits: view.runner.credits,
      clicks: view.runner.clicks,
      maxClicks: 4,
      tags: view.runner.tags,
      coreDamage: view.runner.core_damage,
      memoryUnitsTotal: view.runner.memory.limit ?? 4,
      memoryUnitsUsed: view.runner.memory.used ?? rig.programs.reduce((n, c) => n + (cardDef(c).memory_cost ?? 0), 0),
      handSizeLimit: view.runner.hand_size ?? 5,
      scoreArea: runnerScore,
      score: view.runner.agenda_points,
      identity: identity(view.runner.identity, reg.runnerId),
      grip,
      stack,
      heap,
      rig,
      ...(shadow?.runner.knownToCorp && { knownToCorp: structuredClone(shadow.runner.knownToCorp) }),
    },
    activeRun: null,
    winner: view.winner,
    winReason: null,
    log: [],
  };
  // What each side has seen of the other's hidden cards, followed from our engine's last board to this one
  if (shadow) updateKnowledge(shadow, state);
  if (me === 'corp') sawInHq(state, log.filter(l => l.seq > before.seq));
  scoredAs(state, view, claims.ids);
  checkDerived(state, view, claims.ids, notes);
  if (view.run) state.activeRun = toRun(state, view.run, claims.ids, step, sameTurn ? shadow : null, runEvent, notes);
  if (state.activeRun) barredBreakers(state, state.activeRun, log);
  if (step) state.priority = recordedWindow(state, step, me);
  if (step === 'corp_draw') state.turnStep = { kind: 'corp_turn_start' };
  if (step === 'runner_turn_start') state.turnStep = { kind: 'runner_turn_start' };
  if (step === 'corp_discard' || step === 'runner_discard') state.turnStep = { kind: 'end_turn', side: view.turn.active, stage: 'discard_window' };
  boostsShown(state, view, claims.ids, notes);
  ask(state, view, claims.ids, step);
  return { state, ids: claims.ids, since, seq: log.at(-1)?.seq ?? before.seq, bare, notes };
}

/**
 * How this Runner treats assets left without ice (GameState.bareAssets): counted as each Runner turn begins, and as
 * they are trashed. The Runner can't tell a facedown asset from another card: one that isn't advanced counts as one.
 */
function bareAssets(was: Carried['bare'], servers: ServerState[], facts: { now: TurnFacts; lastRunner: TurnFacts }, turn: DsView['turn'], me: SideCode): Carried['bare'] {
  const isAsset = (c: CardInstance) => cardDef(c).type_code === 'asset' || (me === 'runner' && cardDef(c).type_code === 'agenda' && c.advancementCounters === 0 && !c.runnerKnows);
  const bare = servers.filter(s => s.isRemote && s.ice.length === 0).flatMap(s => s.root).filter(isAsset).length;
  const runners = turn.active === 'runner';
  // The Runner turn these trashes belong to: this one, or the one before the Corp turn in progress
  const runnerTurn = runners ? turn.number : turn.number - 1;
  const begins = was.turn !== runnerTurn;
  const lost = (runners ? facts.now : facts.lastRunner).trashed.filter(t => t.server.startsWith('remote-') && getCardDefinition(t.code).type_code === 'asset' && !servers.some(s => s.id === t.server && s.ice.length > 0)).length;
  return {
    turn: runnerTurn,
    // The Corp counts what it left at its last move, the Runner what they find at their first
    exposed: was.exposed + (begins ? (me === 'corp' ? was.left : runners ? bare : 0) : 0),
    trashed: was.trashed + Math.max(0, lost - (begins ? 0 : was.lost)),
    lost,
    left: runners ? 0 : bare,
  };
}

/** What each card in a score area is worth there now, which may not be its printed points. */
function scoredAs(state: GameState, view: DsView, ids: Record<string, string>): void {
  for (const side of ['corp', 'runner'] as const) {
    for (const { oid, points } of view[side].score_area) {
      const card = state[side].scoreArea.find(c => c.instanceId === ids[oid]);
      if (!card || points === undefined || points === agendaPoints(card)) continue;
      if (points === (cardDef(card).agenda_points ?? 0)) delete card.asAgendaPoints;
      else card.asAgendaPoints = points;
    }
  }
}

/** What the players have seen in the Corp's hidden cards, as our engine keeps it. */
function knowledge({ corp }: GameState): Partial<GameState['corp']> {
  const { knownToRunner, archKnownToRunner, rootUpgradesKnownToRunner, rdKnownToRunner, rdKnownToCorp } = corp;
  return Object.fromEntries(Object.entries({ knownToRunner, archKnownToRunner, rootUpgradesKnownToRunner, rdKnownToRunner, rdKnownToCorp }).filter(([, v]) => v !== undefined));
}

/** The Runner's accesses in our HQ since the last page: they remember those cards. */
function sawInHq(state: GameState, lines: DsLogLine[]): void {
  let server = state.runsThisTurn.at(-1)?.server;
  for (const line of lines) {
    if (line.run_start && line.server) server = ourServer(line.server);
    const card = line.accessed && server === 'hq' ? state.corp.hq.find(c => cardDef(c).title === line.accessed) : undefined;
    if (card) revealInHand(state, 'corp', [card]);
  }
}

/** Windows where the active player's own move is open without our engine recording a priority. */
const UNRECORDED = new Set<WindowStep>(['corp_action', 'runner_action', 'approach_ice', 'encounter', 'movement', 'approach_server']);

function recordedWindow(state: GameState, step: WindowStep, me: SideCode): PriorityWindow | null {
  const active = state.activePlayer;
  if (me === active) return UNRECORDED.has(step) ? null : { step, holder: me, received: false };
  // With no clicks left, what the Corp declared can only be the end of its turn: the window our Runner uses Madani in
  const ending = step === 'corp_action' && state.corp.clicks === 0;
  return { step, holder: me, received: true, ...(ending && { intent: { type: 'END_TURN', player: active } }) };
}

/** What our engine works out for itself against what the page shows: a difference is a rule or effect we don't see. */
function checkDerived(state: GameState, view: DsView, ids: Record<string, string>, notes: string[]): void {
  const compare = (what: string, ours: number, shown: number | undefined) => {
    if (shown !== undefined && shown !== ours) notes.push(`${what}: ${shown} on the page, ${ours} by our rules`);
  };
  compare('Corp hand size', maxHandSize(state, 'corp'), view.corp.hand_size);
  compare('Runner hand size', maxHandSize(state, 'runner'), view.runner.hand_size);
  compare('memory', memoryLimit(state), view.runner.memory.limit);
  for (const side of ['corp', 'runner'] as const) {
    compare(`${side} score`, state[side].scoreArea.reduce((n, c) => n + agendaPoints(c), 0), view[side].agenda_points);
  }
  for (const card of view.servers.flatMap(s => s.root)) {
    const ours = card.advancement_requirement === undefined ? undefined : findCardAnywhere(state, ids[card.oid]);
    if (ours) compare(`${cardDef(ours).title}: advancement requirement`, advancementRequirement(state, ours), card.advancement_requirement);
  }
}

/** The Runner's cards that may not break for the rest of this run: the Corp's choice (Hafrún), which only the log tells. */
function barredBreakers(state: GameState, run: RunState, log: DsLogLine[]): void {
  for (const line of log.slice(log.map(l => !!l.run_start).lastIndexOf(true) + 1)) {
    const title = WORDS.log.cannotBreak.exec(line.text ?? '')?.[1];
    const named = title ? Object.values(state.runner.rig).flat().filter(c => cardDef(c).title === title) : [];
    // Of two copies the log doesn't say which
    if (named.length === 1) setRunFlag(run, cannotBreakKey(named[0].instanceId));
  }
}

/** The run in progress. `shadow` is our own engine's board of this turn, which holds the inside of our run. */
function toRun(state: GameState, shown: DsRun, ids: Record<string, string>, step: WindowStep | null, shadow: GameState | null, event: CardInstance | undefined, notes: string[]): RunState {
  const server = ourServer(shown.server);
  const phase = (WORDS.phases as Record<string, RunPhase>)[shown.phase] ?? stop(`a run phase we don't know: "${shown.phase}"`);
  // A remote whose last card left during the run
  const { ice } = (state.corp.servers[server] ??= { id: server, name: shown.server, isRemote: true, ice: [], root: [] });
  // Our engine's run is this one when it is the same run of the turn
  const inside = shadow?.activeRun && shadow.runsThisTurn.length === state.runsThisTurn.length ? structuredClone(shadow.activeRun) : null;
  if (!inside && state.activePlayer === state.priority?.holder) notes.push('a run our engine did not follow: its own effects are not known');
  const run: RunState = inside ?? newRunState(server, { eventCode: event?.cardCode, ...(event && { source: { cardCode: event.cardCode, instanceId: event.instanceId } }) });

  run.server = server;
  // The encountered ice is gone: only moving on is left
  run.phase = step === 'approach_server' ? 'approach_server' : phase === 'encounter_ice' && !shown.encounter ? 'movement' : phase;
  run.icePosition = shown.position == null ? null : ice.length - shown.position + (shown.position_vacant ? 1 : 0);
  if (run.icePosition !== null && !shown.position_vacant && !ice[run.icePosition]) stop('a run at ice that is not on the table');
  if (shown.position_vacant) run.positionEmpty = true;
  else delete run.positionEmpty;
  if (!inside) run.icePassed = run.icePosition === null ? ice.length : ice.length - 1 - run.icePosition + (phase === 'movement' ? 1 : 0);
  if (shown.bad_publicity_fund) run.badPublicityCredits = shown.bad_publicity_fund;
  else delete run.badPublicityCredits;
  if (run.phase === 'access') run.serverApproached = true;
  else delete run.serverApproached;
  run.isSuccessful = run.phase === 'access' && !!state.runsThisTurn.at(-1)?.successful;

  const was = run.encounter;
  run.encounter = null;
  if (run.phase === 'encounter_ice') {
    const seen = shown.encounter!;
    const iceId = ids[seen.ice ?? ''] ?? stop('an encounter with ice that is not on the table');
    const met = findCardAnywhere(state, iceId)!;
    const same = was?.iceId === iceId ? was : null;
    const subs = seen.subs ?? [];
    run.encounter = {
      ...(same ?? { iceId, boosts: {}, resolvingIndex: null }),
      iceId,
      boosts: {},
      broken: subs.map(s => !!s.broken_by),
      resolvingIndex: null,
      iceStrengthModifier: 0,
    };
    run.encounter.brokenBy = Object.fromEntries(subs.flatMap((s, i) => (s.broken_by ? [[i, ids[s.broken_by] ?? 'other']] : [])));
    delete run.encounter.onEncounterPending;
    // Strengths: what the page shows beyond what our rules make them is this encounter's
    state.activeRun = run;
    // Subroutines the ice gave itself in an encounter our engine did not follow, all of one kind, after its own
    const gained = subs.length - iceSubroutines(state, met).length;
    if (gained > 0 && iceScript(met)?.onEncounter && getCardScript(met.cardCode)?.grantedSubroutines?.length === 1) {
      const { broken } = run.encounter;
      grantRunSubroutines(state, met, met.cardCode, 0, gained);
      run.encounter.broken = broken.slice(0, subs.length);
    }
    if (iceSubroutines(state, met).length !== subs.length) stop(`${cardDef(met).title} has ${subs.length} subroutines on the page and ${iceSubroutines(state, met).length} by our rules`);
    if (seen.strength !== undefined) run.encounter.iceStrengthModifier = seen.strength - iceStrength(state, met);
  }
  state.activeRun = run;
  return run;
}

/** The questions the board alone answers: mulligan, discard, and a breach's own. */
function ask(state: GameState, view: DsView, ids: Record<string, string>, step: WindowStep | null): void {
  const prompt = view.prompt;
  if (!prompt || step) return;
  const base = { id: `prompt-${state.nextPromptId++}`, side: view.you, message: '' };
  const { kinds } = WORDS;
  if (prompt.kind === kinds.mulligan) {
    state.pendingPrompts = [{ ...base, kind: 'mulligan' }];
    return;
  }
  if (prompt.kind === kinds.discard) {
    state.turnStep = { kind: 'end_turn', side: view.you, stage: 'discarding' };
    const limit = view[view.you].hand_size ?? maxHandSize(state, view.you);
    state.pendingPrompts = [{ ...base, kind: 'discard', count: prompt.context?.remaining ?? Math.max(1, view.hand.length - Math.max(0, limit)) }];
    return;
  }
  const run = state.activeRun;
  if (prompt.kind === kinds.access) {
    const id = ids[view.run?.accessing?.oid ?? ''] ?? stop('an access without the card accessed');
    const card = findCardAnywhere(state, id)!;
    const cost = trashCost(state, card);
    const inArchives = state.corp.archives.faceUp.includes(card);
    const alternatives = [...activeCards(state, 'runner'), ...runEventCards(state)].flatMap(c => {
      const ability = getCardScript(c.cardCode)?.accessAbility;
      return ability?.canUse({ state, card: c, side: 'runner' }, card) ? [{ id: c.instanceId, label: `${cardDef(c).title}: ${ability.label}` }] : [];
    });
    const canTrash =
      !inArchives &&
      cardDef(card).type_code !== 'agenda' &&
      cost !== null &&
      availableCredits(state, 'runner', { kind: 'trash', card }) >= cost &&
      state.runner.grip.length >= (getCardScript(card.cardCode)?.trashGripCost ?? 0);
    if (run && !run.accessed.some(a => a.id === id)) run.accessed.push({ id, inArchives });
    if (run) run.accessedCount = Math.max(run.accessedCount, run.accessed.length);
    if (run) run.breached = true;
    state.pendingPrompts = [{ ...base, kind: 'access_trash', cardInstanceId: id, trashCost: canTrash ? cost : null, alternatives }];
    return;
  }
  if (prompt.kind === kinds.accessOrder) {
    if (!run) stop('a choice of access outside a run');
    const unseen = prompt.options.filter(o => o.card_oid && !ids[o.card_oid]);
    // A card's own access, of cards set aside or in place of the breach, is its question (questions.ts)
    if (prompt.asked_by && (unseen.length || view.run?.phase === 'run ends')) return;
    const options = prompt.options.map(o => {
      const id = o.card_oid ? ids[o.card_oid] : undefined;
      if (id) return { id: `root:${id}`, label: o.label };
      // An option that names no card is the breached server's own unseen card
      const zone = o.card_oid ? undefined : prompt.context?.server;
      return zone === 'hq' || zone === 'rd' || zone === 'archives' ? { id: zone, label: o.label } : stop('an access we cannot place');
    });
    run!.breached = true;
    run!.breach = {
      root: options.flatMap(o => (o.id.startsWith('root:') ? [o.id.slice('root:'.length)] : [])),
      zone: (options.find(o => !o.id.startsWith('root:'))?.id as 'hq' | 'rd' | 'archives' | undefined) ?? null,
      zoneLeft: run!.breach?.zoneLeft ?? 1,
      chosen: (run!.breach?.chosen ?? []).filter(id => findCardAnywhere(state, id)),
    };
    state.pendingPrompts = [{ ...base, kind: 'access_order', options }];
  }
}

/**
 * Puts the strengths the page shows on the breakers of the encounter: what they have beyond our rules' number was
 * bought for it. Run after toRun, on the finished board.
 */
function boostsShown(state: GameState, view: DsView, ids: Record<string, string>, notes: string[]): void {
  const run = state.activeRun;
  for (const card of view.runner.rig) {
    const breaker = findCardAnywhere(state, ids[card.oid]);
    if (!breaker || card.strength === undefined || cardDef(breaker).strength == null) continue;
    const more = card.strength - breakerStrength(state, breaker);
    if (more === 0) continue;
    if (run?.encounter) run.encounter.boosts[breaker.instanceId] = (run.encounter.boosts[breaker.instanceId] ?? 0) + more;
    else notes.push(`${cardDef(breaker).title}: strength ${card.strength} on the page, ${breakerStrength(state, breaker)} by our rules`);
  }
  const shown = new Map(view.servers.flatMap(s => s.ice).map(c => [ids[c.oid], c.strength]));
  for (const ice of installedIce(state)) {
    const strength = shown.get(ice.instanceId);
    if (ice.isRezzed && strength !== undefined && strength !== iceStrength(state, ice)) notes.push(`${cardDef(ice).title}: strength ${strength} on the page, ${iceStrength(state, ice)} by our rules`);
  }
}
