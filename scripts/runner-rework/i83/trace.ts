/**
 * Issue #83 step 1 (brief rc1-cp2-i83-hq-knowledge.md): the HQ bound the Runner reads, per Runner turn start, today
 * (certainInHand, per code) against (a) an aggregate sure bound per kind (agenda / not agenda) and (b) an expected count
 * (each unseen departure takes one of the cards it could be, weighted by how many could be it), with the true count of
 * seen cards still in HQ and the Runner's pick. The Corp's twin (its bound on the grip, certainHandCards) at each Corp
 * turn start, the same columns. Read-only: no src change.
 *   MODE=human npx vite-node scripts/runner-rework/i83/trace.ts            (every tests/fixtures/human-games file)
 *   MODE=report83 npx vite-node scripts/runner-rework/i83/trace.ts         (report-83 with the Runner's pick asked)
 *   MODE=self SEEDS=1001,1051 npx vite-node scripts/runner-rework/i83/trace.ts  (self-play on the batch pool)
 * Prints one JSON line per turn start (`row`), then a summary line per game.
 * pickA / pickB need a local, uncommitted hook as the first lines of hqAgendaOdds (src/ai/runs.ts), after `size === 0`:
 *   const i83 = (globalThis as { __i83?: (s: GameState, o: number) => number | undefined }).__i83?.(state, odds);
 *   if (i83 !== undefined) return i83;
 * Without it the three picks are the same pick.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { GameAction, GameState, KnownHandCard, KnownLosses, actingSide, createInitialGameState, executeAction, getCardDefinition } from '../../../src/core';
import { certainInHand } from '../../../src/core/engine/helpers';
import { deckGameSetup } from '../../../src/data/decks';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { hqAgendaOdds } from '../../../src/ai/serverOdds';
import { agendaOdds } from '../../../src/ai/effectValues';
import { valueLoops } from '../../../src/ai/valueModel';

type Side = 'corp' | 'runner';
const KINDS: (keyof KnownLosses)[] = ['any', 'ice', 'root', 'upgrade'];
const typeOf = (code: string) => getCardDefinition(code)?.type_code ?? '';
const isAgenda = (code: string) => typeOf(code) === 'agenda';
const allLosses = (e: KnownHandCard) => KINDS.reduce((t, k) => t + (e.lost?.[k] ?? 0), 0);
const list = (s: GameState, owner: Side): KnownHandCard[] =>
  ((owner === 'corp' ? s.corp.knownToRunner : s.runner.knownToCorp) ?? []).filter(e => typeof e === 'object');
const hand = (s: GameState, owner: Side) => (owner === 'corp' ? s.corp.hq : s.runner.grip);

const fits = (kind: keyof KnownLosses, code: string) => {
  const t = typeOf(code);
  return kind === 'any' || (kind === 'ice' && t === 'ice') || (kind === 'root' && ['agenda', 'asset', 'upgrade'].includes(t)) || (kind === 'upgrade' && t === 'upgrade');
};

/**
 * (a): the departures as a bipartite graph. A departure of kind k is the i-th newest of its kind; it could have taken
 * entry e iff it came after e was seen (i <= e.lost[k]: the kind's departures are ordered in time) and its place allows
 * e's type (lossesFor). The most entries the departures can account for is a maximum matching M, so n - M are surely
 * still there (Hall), and per class (agendas, the rest) the same with the class's entries only. The per-code count is
 * this with each code its own class, and summing per-class or per-type bounds double-counts a departure; one matching
 * over the class does not.
 */
function matched(l: KnownHandCard[]): number {
  const deps: { k: keyof KnownLosses; i: number }[] = [];
  for (const k of KINDS) {
    const most = Math.max(0, ...l.map(e => e.lost?.[k] ?? 0));
    for (let i = 1; i <= most; i++) deps.push({ k, i });
  }
  const can = (d: { k: keyof KnownLosses; i: number }, e: KnownHandCard) => d.i <= (e.lost?.[d.k] ?? 0) && fits(d.k, e.code);
  const owner = new Array<number>(l.length).fill(-1);
  const tryDep = (di: number, seen: boolean[]): boolean => {
    for (let ei = 0; ei < l.length; ei++) {
      if (seen[ei] || !can(deps[di], l[ei])) continue;
      seen[ei] = true;
      if (owner[ei] < 0 || tryDep(owner[ei], seen)) {
        owner[ei] = di;
        return true;
      }
    }
    return false;
  };
  let m = 0;
  for (let di = 0; di < deps.length; di++) if (tryDep(di, new Array<boolean>(l.length).fill(false))) m++;
  return m;
}
function boundA(l: KnownHandCard[]): { agendas: number; others: number; all: number } {
  const ag = l.filter(e => isAgenda(e.code));
  const rest = l.filter(e => !isAgenda(e.code));
  return { agendas: ag.length - matched(ag), others: rest.length - matched(rest), all: l.length - matched(l) };
}

/** (b): per entry the chance it is still there, carried from state to state. */
class Expected {
  p = new Map<string, { p: number; lost: KnownLosses | undefined }>();
  step(prev: GameState, s: GameState, owner: Side): void {
    const was = list(prev, owner);
    const unseen = Math.max(0, hand(prev, owner).length - was.length);
    const next = new Map<string, { p: number; lost: KnownLosses | undefined }>();
    // the departures this step, per kind (the most any entry gained), each weighed over what could be it then
    const gained: Partial<Record<keyof KnownLosses, number>> = {};
    for (const e of list(s, owner)) {
      const old = this.p.get(e.id);
      if (!old || KINDS.some(k => (e.lost?.[k] ?? 0) < (old.lost?.[k] ?? 0))) continue;
      for (const k of KINDS) gained[k] = Math.max(gained[k] ?? 0, (e.lost?.[k] ?? 0) - (old.lost?.[k] ?? 0));
    }
    const p = new Map([...this.p].map(([id, v]) => [id, v.p]));
    for (const k of KINDS) {
      for (let i = 0; i < (gained[k] ?? 0); i++) {
        const elig = was.filter(e => fits(k, e.code) && p.has(e.id));
        // unseen cards could be it too (kind unknown to the viewer): count them all, a fair-share guess
        const mass = elig.reduce((t, e) => t + p.get(e.id)!, 0) + unseen;
        if (mass <= 0) continue;
        for (const e of elig) p.set(e.id, p.get(e.id)! * (1 - 1 / mass));
      }
    }
    for (const e of list(s, owner)) {
      const old = this.p.get(e.id);
      const fresh = !old || KINDS.some(k => (e.lost?.[k] ?? 0) < (old.lost?.[k] ?? 0));
      next.set(e.id, { p: fresh ? 1 : p.get(e.id) ?? 1, lost: e.lost });
    }
    this.p = next;
  }
  totals(s: GameState, owner: Side): { all: number; agendas: number } {
    let all = 0;
    let agendas = 0;
    for (const e of list(s, owner)) {
      const q = this.p.get(e.id)?.p ?? 1;
      all += q;
      if (isAgenda(e.code)) agendas += q;
    }
    return { all, agendas };
  }
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
/** One turn start's columns for the bound on `owner`'s hand. */
function columns(s: GameState, owner: Side, ex: Expected) {
  const l = list(s, owner);
  const h = hand(s, owner);
  const ids = new Set(h.map(c => c.instanceId));
  const today = certainInHand(s, owner);
  const todayN = today.reduce((t, [, n]) => t + n, 0);
  const todayA = today.filter(([c]) => isAgenda(c)).reduce((t, [, n]) => t + n, 0);
  const a = boundA(l);
  const b = ex.totals(s, owner);
  const trueSeen = l.filter(e => ids.has(e.id)).length;
  const trueA = h.filter(c => isAgenda(c.cardCode)).length;
  const out: Record<string, unknown> = {
    size: h.length,
    listed: l.length,
    lost: l.length ? Math.max(...l.map(allLosses)) : 0,
    today: todayN,
    todayA,
    aSure: a.all,
    aSplit: a.agendas + a.others,
    aA: a.agendas,
    bExp: r3(b.all),
    bA: r3(b.agendas),
    trueSeen,
    trueA,
  };
  if (owner === 'corp' && h.length > 0) {
    const { odds } = agendaOdds(s);
    const size = h.length;
    const known = Math.min(a.agendas + a.others, size);
    const bk = Math.min(b.all, size);
    Object.assign(out, {
      deckOdds: r3(odds),
      oddsToday: r3(hqAgendaOdds(s, odds)),
      oddsA: r3((a.agendas + (size - known) * odds) / size),
      oddsB: r3((b.agendas + (size - bk) * odds) / size),
      oddsTrue: r3(trueA / size),
    });
  }
  return out;
}

/** The turn start: the side's first decision of its turn with clicks left, no run, no prompt. */
const turnKey = (s: GameState) => `${s.activePlayer}${s.turnNumber}`;
const atStart = (s: GameState, seen: Set<string>) =>
  !seen.has(turnKey(s)) && !s.activeRun && s.pendingPrompts.length === 0 && actingSide(s) === s.activePlayer && (!s.priority || s.priority.holder === s.activePlayer) && (s.activePlayer === 'corp' ? s.corp.clicks : s.runner.clicks) > 0;

function describe(a: GameAction | null | undefined, s: GameState): string {
  if (!a) return '-';
  const x = a as { type: string; serverId?: string; server?: string; targetServerId?: string; cardInstanceId?: string };
  const card = x.cardInstanceId ? [...s.runner.grip, ...s.corp.hq].find(c => c.instanceId === x.cardInstanceId) : undefined;
  return `${x.type}${x.targetServerId ?? x.serverId ?? x.server ? ` ${x.targetServerId ?? x.serverId ?? x.server}` : ''}${card ? ` ${getCardDefinition(card.cardCode).title}` : ''}`;
}

/**
 * The Runner's first pick at a turn start from a fresh agent: as today, and with the odds reader alone (hqAgendaOdds,
 * through a TEMP local hook never committed) on (a) and on (b). unseenTraps and the reply's deal are not switched.
 */
function picks(s: GameState, ex: Expected): Record<string, string> {
  const g = globalThis as { __i83?: (x: GameState, o: number) => number | undefined };
  const out: Record<string, string> = { pick: describe(createAgent('runner', 'normal').chooseAction(s), s) };
  g.__i83 = (x, o) => {
    const a = boundA(list(x, 'corp'));
    const size = x.corp.hq.length;
    return (a.agendas + (size - Math.min(size, a.agendas + a.others)) * o) / size;
  };
  out.pickA = describe(createAgent('runner', 'normal').chooseAction(s), s);
  const hqIds = s.corp.hq.map(c => c.instanceId).join();
  const b = ex.totals(s, 'corp');
  g.__i83 = (x, o) => {
    if (x.corp.hq.map(c => c.instanceId).join() !== hqIds) return undefined;
    const size = x.corp.hq.length;
    return (b.agendas + (size - Math.min(size, b.all)) * o) / size;
  };
  out.pickB = describe(createAgent('runner', 'normal').chooseAction(s), s);
  g.__i83 = undefined;
  return out;
}

const emit = (o: Record<string, unknown>) => console.log(JSON.stringify(o));

function replayFile(file: string, askRunner: boolean): void {
  const report = JSON.parse(readFileSync(file, 'utf8'));
  const name = file.split('/').pop()!.replace('.json', '');
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  const exH = new Expected();
  const exG = new Expected();
  const seen = new Set<string>();
  const moves = report.moves as GameAction[];
  let turnRow: Record<string, unknown> | undefined;
  let hqRuns = 0;
  for (let i = 0; i <= moves.length; i++) {
    if (atStart(s, seen)) {
      if (turnRow) emit({ ...turnRow, hqRuns });
      seen.add(turnKey(s));
      hqRuns = 0;
      const owner: Side = s.activePlayer === 'runner' ? 'corp' : 'runner';
      turnRow = { game: name, ai: report.config.ai, turn: s.turnNumber, side: s.activePlayer, bound: owner === 'corp' ? 'hq' : 'grip', at: i, ...columns(s, owner, owner === 'corp' ? exH : exG), played: describe(moves[i], s) };
      if (askRunner && s.activePlayer === 'runner') Object.assign(turnRow, picks(s, exH));
    }
    if (i === moves.length) break;
    const prev = s;
    try {
      s = executeAction(s, moves[i]);
    } catch (err) {
      emit({ game: name, replayStopped: i, error: String(err).slice(0, 120) });
      break;
    }
    if (s.activeRun && !prev.activeRun && s.activeRun.server === 'hq' && s.activePlayer === 'runner') hqRuns++;
    exH.step(prev, s, 'corp');
    exG.step(prev, s, 'runner');
  }
  if (turnRow) emit({ ...turnRow, hqRuns });
}

function selfPlay(seed: number): void {
  const corpDecks = ALL_DECKS.filter(d => d.side === 'corp');
  const runnerDecks = ALL_DECKS.filter(d => d.side === 'runner');
  const p = Math.floor((seed - 1001) / 10);
  const c = corpDecks[Math.floor(p / runnerDecks.length) % corpDecks.length];
  const r = runnerDecks[p % runnerDecks.length];
  valueLoops.clear();
  const g = new GameRunner(createInitialGameState(deckGameSetup(seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const exH = new Expected();
  const exG = new Expected();
  const seen = new Set<string>();
  let turnRow: Record<string, unknown> | undefined;
  let hqRuns = 0;
  let pending = false;
  const moves: GameAction[] = [];
  for (let i = 0; i < 6000; i++) {
    const s = g.state;
    if (atStart(s, seen)) {
      if (turnRow) emit({ ...turnRow, hqRuns });
      seen.add(turnKey(s));
      hqRuns = 0;
      const owner: Side = s.activePlayer === 'runner' ? 'corp' : 'runner';
      turnRow = { game: `s${seed}`, corp: c.identity, runner: r.identity, turn: s.turnNumber, side: s.activePlayer, bound: owner === 'corp' ? 'hq' : 'grip', ...columns(s, owner, owner === 'corp' ? exH : exG) };
      // the counterfactual only where the bound differs from today's (the agent's own memory is not in a fresh agent)
      if (s.activePlayer === 'runner' && process.env.PICKS !== '0' && (turnRow.aSure !== turnRow.today || Math.abs(Number(turnRow.bExp) - Number(turnRow.today)) >= 0.5)) Object.assign(turnRow, picks(s, exH));
      pending = true;
    }
    if (!g.step()) break;
    if (g.last) moves.push(g.last);
    if (pending && turnRow) {
      turnRow.played = describe(g.last, s);
      pending = false;
    }
    const n = g.state;
    if (n.activeRun && !s.activeRun && n.activeRun.server === 'hq' && n.activePlayer === 'runner') hqRuns++;
    exH.step(s, n, 'corp');
    exG.step(s, n, 'runner');
  }
  if (turnRow) emit({ ...turnRow, hqRuns });
  // MOVES=dir: the game in report form, so a replay (MODE=files) can read it again with the engine changed
  if (process.env.MOVES) writeFileSync(`${process.env.MOVES}/s${seed}.json`, JSON.stringify({ config: { seed, corpDeck: c, runnerDeck: r, ai: 'both' }, moves }));
  emit({ game: `s${seed}`, end: true, winner: g.state.winner, turn: g.state.turnNumber, score: `${g.state.corp.score}-${g.state.runner.score}` });
}

const mode = process.env.MODE ?? 'human';
if (mode === 'human') {
  const dir = 'tests/fixtures/human-games';
  for (const f of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) replayFile(`${dir}/${f}`, false);
} else if (mode === 'files') {
  for (const f of (process.env.FILES ?? '').split(',').filter(Boolean)) replayFile(f, false);
} else if (mode === 'report83') replayFile('tests/fixtures/human-games/report-83.json', true);
else for (const seed of (process.env.SEEDS ?? '').split(',').filter(Boolean).map(Number)) selfPlay(seed);
