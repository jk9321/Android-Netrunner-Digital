/**
 * The leak fuzzer's checks (multiplayer phase 1), shared by scripts/leak-fuzz.ts
 * and tests/leakFuzz.test.ts. Plays games and, after every action, builds both
 * players' views and checks that neither carries anything its side may not
 * see. What each side may see is worked out here from the full state, on its
 * own, not with view.ts's code, so the two can catch each other out.
 */
import {
  CardInstance,
  GameAction,
  GameState,
  SideCode,
  ViewIds,
  actingSide,
  createInitialGameState,
  createRng,
  fromEngineAction,
  getCardDefinition,
  getLegalActions,
  nextInt,
  newViewIds,
  toEngineAction,
  viewFor,
} from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { activeCards } from '../src/core/engine/triggers';
import { certainHandCards } from '../src/core/engine/helpers';
import type { DeckList } from '../src/data/decks';
import { createAgent } from '../src/ai';
import type { Agent } from '../src/ai/agent';
import { GameRunner } from '../src/ai/playout';
import { reconChecks, type ReconStats } from './leak-check-recon';

export interface LeakFailure {
  seed: number;
  step: number;
  viewer: SideCode;
  check: 'hidden-card' | 'hidden-code' | 'hidden-title' | 'view-id-shape' | 'internal' | 'ids' | 'round-trip' | 'purity' | 'crash' | 'recon' | 'seat' | 'twin' | 'owner-only' | 'secret';
  detail: string;
  /** JSON path in the view where it appeared. */
  path?: string;
}

const SIDES: SideCode[] = ['corp', 'runner'];

/** When the Runner may see each of the Corp's secret choices (rule 2c). Méliès U: once the identity flips (1.5.2b). */
const RUNNER_MAY_SEE_SECRET: Record<string, (state: GameState) => boolean> = {
  meliesServer: state => !!state.corp.identity.flipped,
};

export const titleOf = (code: string): string => {
  try {
    return getCardDefinition(code).title;
  } catch {
    return '';
  }
};

const withHosted = (list: CardInstance[]): CardInstance[] => list.flatMap(c => [c, ...withHosted(c.hostedCards ?? [])]);

/**
 * What `side` may see now. `hidden`: cards in zones hidden from it (rules 4.2.2, 4.3.2, 4.4.6c, 4.6.3)
 * that it has not been shown. `shownIds`: hidden-zone cards it is shown or knows by instance (its
 * prompts, what it remembers of the other hand or R&D). `allowed`: codes it may see in the view now;
 * per code only where the allowance comes from text (a log line, a prompt's wording) or an open card.
 */
export function visibility(state: GameState, side: SideCode): { hidden: CardInstance[]; hiddenIds: Set<string>; shownIds: Set<string>; allowed: Set<string>; textCodes: Set<string>; openCodes: Set<string> } {
  const c = state.corp;
  const r = state.runner;
  const hidden: CardInstance[] = [...c.rd, ...r.stack, ...(state.setAside ?? [])]; // set-aside cards: facedown (4.8.4), shown only through a prompt
  const open: CardInstance[] = [c.identity, r.identity, ...c.archives.faceUp, ...c.scoreArea, ...r.scoreArea, ...r.heap, ...r.rig.programs, ...r.rig.hardware, ...r.rig.resources, ...state.removedFromGame, ...(c.lockdown ? [c.lockdown] : [])];
  const installed = Object.values(c.servers).flatMap(s => [...s.ice, ...s.root]);
  if (side === 'corp') {
    open.push(...c.hq, ...c.archives.faceDown, ...installed);
    hidden.push(...r.grip);
  } else {
    open.push(...r.grip, ...installed.filter(x => x.isRezzed || x.faceUp || x.runnerKnows));
    hidden.push(...c.hq, ...c.archives.faceDown, ...installed.filter(x => !(x.isRezzed || x.faceUp || x.runnerKnows)));
  }
  const openCodes = new Set(withHosted(open).map(x => x.cardCode));
  const allowed = new Set(openCodes);
  /** Codes allowed by text (log lines, prompt wording): these can't be tied to an instance. */
  const textCodes = new Set<string>();
  const shownIds = new Set<string>();
  // Hosted faceup cards show whatever the host is (4.6.3)
  for (const x of hidden) for (const h of withHosted(x.hostedCards ?? [])) shownIds.add(h.instanceId);
  // What the side remembers of the other hand and of R&D: only the marks still certain (brief b4-hidden-zones ruling 5;
  // an entry whose card may have left unseen allows nothing new), the hand by code and count
  for (const x of certainHandCards(state, side === 'corp' ? 'runner' : 'corp')) shownIds.add(x.instanceId);
  if (side === 'runner') for (const k of c.rdKnownToRunner ?? []) if (!k.left) shownIds.add(k.id);
  // The side's own prompts may show it cards from hidden zones (the top of R&D, the card being accessed), but only
  // the cards a prompt is about (view.ts): the accessed card (access_trash, 7.1.2), and effect_cards candidates and
  // the card being installed when they come from a hidden zone. A card an access_order or effect_choice option names,
  // or an installed card the side sees only facedown, is not shown by the prompt (10.2.2a-b, 7.3.4, 8.5.3a).
  const all = new Map(withHosted([...hidden, ...open, ...installed]).map(x => [x.instanceId, x]));
  const installedIds = new Set(installed.map(x => x.instanceId));
  for (const p of state.pendingPrompts) {
    if (p.side !== side) continue;
    const text = JSON.stringify(p);
    const shows: string[] = [];
    if (p.kind === 'access_trash') shows.push(p.cardInstanceId);
    if (p.kind === 'effect_cards') shows.push(...p.candidateIds.filter(id => !installedIds.has(id)));
    if ((p.kind === 'effect_choice' || p.kind === 'effect_cards') && p.source.data?.install && typeof p.source.data.cardId === 'string' && !installedIds.has(p.source.data.cardId)) shows.push(p.source.data.cardId);
    for (const id of shows) if (all.has(id)) shownIds.add(id);
    for (const x of all.values()) {
      const t = titleOf(x.cardCode);
      if (t && text.includes(t)) textCodes.add(x.cardCode);
    }
    if ('source' in p) {
      if (p.source.instanceId && all.has(p.source.instanceId)) shownIds.add(p.source.instanceId);
      else textCodes.add(p.source.cardCode);
    }
  }
  // Cards revealed to both players (rules 1.21.3): a log line that says so, or an R&D access that is revealed (Byte!)
  for (const e of state.log) {
    // A line kept from the other side was written for this one (the Runner looking at the top of R&D)
    if (e.secret && e.secret.from !== side && e.cardCode) textCodes.add(e.cardCode);
    if (e.secret) continue;
    // An access line both may read names a card both were shown: revealed in R&D (Byte!), or accessed elsewhere (7.1.2),
    // including a facedown card added to Archives during the breach, which stays facedown once accessed (7.3.2a)
    if (e.event === 'access' && e.cardCode) textCodes.add(e.cardCode);
    if (/\breveal/i.test(e.message)) for (const x of all.values()) if (titleOf(x.cardCode) && e.message.includes(titleOf(x.cardCode))) textCodes.add(x.cardCode);
  }
  const hiddenIds = new Set(hidden.map(x => x.instanceId));
  // A card shown by instance lets its code appear (the view can't say which copy a code means)
  for (const x of withHosted(hidden)) if (shownIds.has(x.instanceId)) allowed.add(x.cardCode);
  for (const code of textCodes) allowed.add(code);
  return { hidden: withHosted(hidden).filter(x => !shownIds.has(x.instanceId) && !allowed.has(x.cardCode)), hiddenIds, shownIds, allowed, textCodes, openCodes };
}

/** Every path in `value` whose string contains `needle` (or whose key is `needle`). */
/** Whether `text` holds `seed` as a whole number (not inside a longer number or word). False for seeds under 1000. */
export function seedIn(text: string, seed: number): boolean {
  if (!Number.isInteger(seed) || seed < 1000) return false;
  return new RegExp(`(?<![\\w.])${seed}(?![\\d.])`).test(text);
}

export function findPaths(value: unknown, test: (s: string) => boolean, path = '$', out: string[] = []): string[] {
  if (out.length >= 3) return out;
  if (typeof value === 'string') {
    if (test(value)) out.push(`${path} "${value.slice(0, 140)}"`);
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => findPaths(v, test, `${path}[${i}]`, out));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (test(k)) out.push(`${path}.${k} (key)`);
      findPaths(v, test, `${path}.${k}`, out);
    }
  }
  return out;
}

const VIEW_ID_SHAPE = /\b[cr]\d+\b/;

/** Every string in a value, with its path (keys included). */
function strings(value: unknown, path = '$', out: [string, string][] = []): [string, string][] {
  if (typeof value === 'string') out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) strings(v, `${path}.${k}`, out);
  return out;
}

/** Every card object in a view (anything with a string instanceId), with its path. */
export function cardObjects(value: unknown, path = '$', out: [string, { instanceId: string; cardCode?: string }][] = []) {
  if (Array.isArray(value)) value.forEach((v, i) => cardObjects(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (typeof o.instanceId === 'string' && 'isRezzed' in o) out.push([path, o as { instanceId: string; cardCode?: string }]);
    for (const [k, v] of Object.entries(o)) cardObjects(v, `${path}.${k}`, out);
  }
  return out;
}

export const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Follows one game, checking both views after each action. */
export class LeakChecker {
  ids: Record<SideCode, ViewIds> = { corp: newViewIds(), runner: newViewIds() };
  /** Codes each side has seen in text or an open place so far this game: per code, as text names no copy. */
  seen: Record<SideCode, Set<string>> = { corp: new Set(), runner: new Set() };
  /** Cards each side has been shown so far this game (prompts, knowledge), per instance. */
  seenIds: Record<SideCode, Set<string>> = { corp: new Set(), runner: new Set() };
  /** The viewer id each real card had when last in sight, and whether it was in sight at the last step. */
  last: Record<SideCode, Map<string, { vid: string; inSight: boolean }>> = { corp: new Map(), runner: new Map() };
  /** Viewer ids ever handed out, to the real card they named. */
  issued: Record<SideCode, Map<string, string>> = { corp: new Map(), runner: new Map() };
  failures: LeakFailure[] = [];
  /** With `recon`: the screen's reconstructions and seats are checked too (chunk 2, leak-check-recon.ts). */
  stats: ReconStats = { probes: 0, probeDisagreements: [], uiShapes: 0 };
  private prevRecon: Partial<Record<SideCode, GameState>> = {};

  constructor(private seed: number, private recon = false) {}

  seedOf(): number {
    return this.seed;
  }

  fail(step: number, viewer: SideCode, check: LeakFailure['check'], detail: string, path?: string) {
    if (this.failures.length < 50) this.failures.push({ seed: this.seed, step, viewer, check, detail, ...(path && { path }) });
  }

  /**
   * The content checks on one thing a side is sent (a view, or a whole server message: multiplayer phase 2's room
   * fuzzer, scripts/room-fuzz.ts): no engine internals, no card object with a face from a zone hidden from the side,
   * no hidden card's code or title it has not seen. `ids` is the side's id map for it. Returns the codes still secret.
   */
  checkContent(state: GameState, side: SideCode, view: unknown, ids: ViewIds, step: number, json = JSON.stringify(view)): Set<string> {
    // 2. No engine internals
    for (const bad of ['inst-', '"rng"', '"seed"', '"nextInstanceId"', '"nextPromptId"', '"rdNotes"', '"secret"']) {
      if (json.includes(bad)) this.fail(step, side, 'internal', bad, findPaths(view, s => s.includes(bad.replace(/"/g, '')))[0]);
    }

    // 2b. Not the game seed itself: it predicts every shuffle, so R&D and stack order (rules 1.12 / 4.2.2 via view.ts).
    // Short seeds would match ordinary numbers, so this runs only for seeds of 4+ digits (the fuzzers use 9000 up).
    if (seedIn(json, this.seed)) this.fail(step, side, 'internal', `the seed ${this.seed}`, findPaths(view, s => seedIn(s, this.seed))[0]);

    // 2c. The Corp's secret choices (state.corp.secrets), key by key, worked out here on their own (not view.ts's
    // CORP_SECRETS): the Runner sees a key only once its rule says. A new key with no rule here counts as never shown.
    if (side === 'runner') {
      for (const [key, value] of Object.entries(state.corp.secrets ?? {})) {
        if (value === undefined || RUNNER_MAY_SEE_SECRET[key]?.(state)) continue;
        if (json.includes(`"${key}"`)) this.fail(step, side, 'secret', `corp.secrets.${key} before the Runner may see it`, findPaths(view, s => s === key)[0]);
      }
    }

    // 1. No hidden card's code or title, unless seen before
    const { hidden, hiddenIds, shownIds, textCodes, openCodes } = visibility(state, side);
    // 1a. Instance level: no card object with a face may be a card hidden from this side now; a prompt may show only
    // the hidden cards it is about (shownIds: the accessed card, effect_cards candidates from hidden zones, see visibility)
    for (const [path, obj] of cardObjects(view)) {
      const inPrompt = path.startsWith('$.pendingPrompts') || path.startsWith('$.view.pendingPrompts');
      const real = ids.real[obj.instanceId];
      if (real === undefined) this.fail(step, side, 'ids', `${obj.instanceId} not in the id map`, path);
      else if (obj.cardCode !== undefined && hiddenIds.has(real) && !(inPrompt && shownIds.has(real))) this.fail(step, side, 'hidden-card', `${obj.cardCode} ${titleOf(obj.cardCode)} is in a zone hidden from ${side}`, path);
    }
    // 1b. Owner-only card fields (chunk 2i, rules 10.2.2a-b): a credit hold shows only on the viewer's own active cards
    const own = new Set(activeCards(state, side).map(c => c.instanceId));
    for (const [path, obj] of cardObjects(view)) {
      const real = ids.real[obj.instanceId];
      if ((obj as { holdCredits?: boolean }).holdCredits && !(real !== undefined && own.has(real))) this.fail(step, side, 'owner-only', `holdCredits on ${real ?? obj.instanceId}, not one of ${side}'s active cards`, path);
    }
    // Codes seen in text or in an open place stay allowed (old log lines name them); cards shown in a hidden place, per instance
    for (const code of [...textCodes, ...openCodes]) this.seen[side].add(code);
    for (const id of shownIds) this.seenIds[side].add(id);
    const unseen = (x: CardInstance) => !this.seenIds[side].has(x.instanceId) && !this.seen[side].has(x.cardCode);
    // A code some copy of which was shown may appear: the view can't tie a code to a copy
    const shownCodes = new Set(withHosted([...state.corp.rd, ...state.corp.hq, ...state.runner.grip, ...state.runner.stack, ...state.corp.archives.faceDown, ...Object.values(state.corp.servers).flatMap(s => [...s.ice, ...s.root])]).filter(x => this.seenIds[side].has(x.instanceId)).map(x => x.cardCode));
    const leaked = new Set(hidden.filter(unseen).map(x => x.cardCode).filter(code => !shownCodes.has(code)));
    for (const code of leaked) {
      if (json.includes(`"${code}"`)) this.fail(step, side, 'hidden-code', `${code} ${titleOf(code)}`, findPaths(view, s => s === code)[0]);
      const title = titleOf(code);
      if (title.length >= 4 && json.includes(title)) {
        const re = new RegExp(`(^|[^\\w])${escape(title)}($|[^\\w])`);
        const paths = findPaths(view, s => re.test(s));
        if (paths.length) this.fail(step, side, 'hidden-title', `${code} ${title}`, paths[0]);
      }
    }
    return leaked;
  }

  check(state: GameState, step: number): void {
    const before = JSON.stringify(state);
    for (const side of SIDES) {
      const prevIds = this.ids[side];
      const prevIdsJson = JSON.stringify(prevIds);
      const { view, ids } = viewFor(state, side, prevIds, 'game');
      const again = viewFor(state, side, prevIds, 'game');
      const json = JSON.stringify(view);
      // 5. Pure
      if (JSON.stringify(again.view) !== json || JSON.stringify(again.ids) !== JSON.stringify(ids)) this.fail(step, side, 'purity', 'same input gave a different view');
      if (JSON.stringify(prevIds) !== prevIdsJson) this.fail(step, side, 'purity', 'viewFor changed the id map passed in');
      this.ids[side] = ids;

      const leaked = this.checkContent(state, side, view, ids, step, json);

      if (this.recon) {
        this.prevRecon[side] = reconChecks(this, { state, side, view, ids, hiddenIds: visibility(state, side).hiddenIds, leakedCodes: leaked, step, prev: this.prevRecon[side] });
      }

      // 3. Ids: one card per id, ids never reused, a card back from out of sight gets a new id
      const last = this.last[side];
      const issued = this.issued[side];
      for (const [vid, real] of Object.entries(ids.real)) {
        if (ids.view[real] !== vid) this.fail(step, side, 'ids', `map not one-to-one at ${vid}`);
        const was = issued.get(vid);
        if (was !== undefined && was !== real) this.fail(step, side, 'ids', `${vid} named another card before`);
        issued.set(vid, real);
        const prev = last.get(real);
        if (prev && !prev.inSight && prev.vid === vid) this.fail(step, side, 'ids', `${vid} kept its id after leaving sight`);
        if (prev && prev.inSight && prev.vid !== vid) this.fail(step, side, 'ids', `${vid} changed id while in sight (was ${prev.vid})`);
      }
      for (const [real, entry] of last) entry.inSight = real in ids.view;
      for (const [real, vid] of Object.entries(ids.view)) last.set(real, { vid, inSight: true });
    }
    // 3b. view.ts maps option ids token by token on /\b[cr]\d+\b/: no engine id may have that shape
    for (const p of state.pendingPrompts) {
      const ids = [...('options' in p ? p.options.map(o => o.id) : []), ...(p.kind === 'access_trash' ? (p.alternatives ?? []).map(a => a.id) : [])];
      for (const id of ids) if (VIEW_ID_SHAPE.test(id)) this.fail(step, p.side, 'view-id-shape', `engine option id ${id} looks like a viewer id`);
    }
    // 4. The acting side's legal actions round-trip through its ids
    const actor = actingSide(state);
    if (actor) {
      for (const a of getLegalActions(state, actor)) {
        if (a.player !== actor) continue;
        for (const [path, str] of strings(a)) if (VIEW_ID_SHAPE.test(str)) this.fail(step, actor, 'view-id-shape', `action string ${str} looks like a viewer id`, path);
        const mine = fromEngineAction(a, this.ids[actor]);
        if (!mine) {
          this.fail(step, actor, 'round-trip', `legal action names a card not in view: ${JSON.stringify(a)}`);
          continue;
        }
        let back: GameAction | null = null;
        try {
          back = toEngineAction(mine, this.ids[actor]);
        } catch (e) {
          this.fail(step, actor, 'round-trip', `${e}: ${JSON.stringify(mine)}`);
        }
        if (back && JSON.stringify(back) !== JSON.stringify(a)) this.fail(step, actor, 'round-trip', `${JSON.stringify(a)} came back as ${JSON.stringify(back)}`);
      }
    }
    if (JSON.stringify(state) !== before) this.fail(step, 'corp', 'purity', 'viewFor changed the state');
  }
}

/** A player that picks any legal move (seeded): finds odd states the AI never reaches. */
export class RandomAgent implements Agent {
  private rng;
  constructor(readonly side: SideCode, seed: number) {
    this.rng = createRng(seed * 2 + (side === 'corp' ? 0 : 1));
  }
  chooseAction(state: GameState): GameAction {
    const legal = getLegalActions(state, this.side).filter(a => a.type !== 'CONCEDE' && a.type !== 'SET_STOPS');
    // Prefer doing things to ending the turn, so games get somewhere
    const busy = legal.filter(a => a.type !== 'END_TURN' && a.type !== 'PASS');
    const pool = busy.length > 0 && nextInt(this.rng, 4) > 0 ? busy : legal;
    if (pool.length === 0) return { type: 'PASS', player: this.side };
    return pool[nextInt(this.rng, pool.length)];
  }
  chooseRez(_state: GameState, cards: CardInstance[]): GameAction | null {
    return cards.length > 0 && nextInt(this.rng, 2) === 0 ? { type: 'REZ_CARD', player: 'corp', cardInstanceId: cards[nextInt(this.rng, cards.length)].instanceId } : null;
  }
}

export interface FuzzResult {
  seed: number;
  corp: string;
  runner: string;
  steps: number;
  winner: SideCode | null;
  failures: LeakFailure[];
  stats: ReconStats;
}

/** Plays one game with leak checks after every action. */
export function fuzzGame(seed: number, corp: DeckList, runner: DeckList, players: 'ai' | 'random', maxSteps = 4000, recon = false): FuzzResult {
  const agent = (side: SideCode): Agent => (players === 'ai' ? createAgent(side, 'normal') : new RandomAgent(side, seed));
  const game = new GameRunner(createInitialGameState(deckGameSetup(seed, corp, runner)), { corp: agent('corp'), runner: agent('runner') });
  const checker = new LeakChecker(seed, recon);
  let steps = 0;
  checker.check(game.state, 0);
  try {
    while (steps < maxSteps && game.step()) {
      steps++;
      checker.check(game.state, steps);
    }
  } catch (e) {
    checker.failures.push({ seed, step: steps, viewer: 'corp', check: 'crash', detail: `${e}`.slice(0, 200) });
  }
  return { seed, corp: corp.id, runner: runner.id, steps, winner: game.state.winner, failures: checker.failures, stats: checker.stats };
}
