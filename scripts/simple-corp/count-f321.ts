/**
 * F321 count (count-only, no play changes): does SimpleCorpAI know what it needs, and does it dig for it? Standard deals
 * v today's Runner, one JSON line a game. At each Corp action decision four needs are read: ice (evaluate.ts digValue's
 * usable ice), money, an agenda for an open window, and the missing half of a pair by card facts. Counted by turn: what
 * the rules proposed, what the Corp played, the dig ways legal, the odds R&D answers, how the need ended, and agendas
 * stolen on the Runner turn after. On a sample of boards fixed by a hash of the deal and turn, the look-ahead scores the
 * pick against each dig at 24 reply samples.
 *   DEALS=scripts/simple-corp/std-deals.json SHARD=0/4 bun scripts/simple-corp/count-f321.ts
 *   RECORDS=games.jsonl[.gz] (or ARGS="records=...") reads recorded games (record.ts) instead of playing, asking the rules at each need what they offer
 *   ARGS="human" reads the recorded human games with an AI Corp instead (needs and picks only)
 */
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { type CardInstance, type GameAction, type GameState, activePrompt, cardDef, createInitialGameState, executeAction, findCardAnywhere, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { CARDS, countsIcedRootsOf } from '../../src/ai/cards';
import { type Diagnostics, installDiagnostics } from '../../src/ai/diagnostics';
import { inDecision } from '../../src/ai/handValues';
import { corpRezzes } from '../../src/ai/iceCosts';
import { corpTurnIncome } from '../../src/ai/nextTurnMoney';
import { GameRunner } from '../../src/ai/playout';
import { onRezOnly } from '../../src/ai/rezTiming';
import { agentDecision } from '../../src/ai/pricing';
import { settled } from '../../src/ai/promptOutcome';
import { REPLY, replySampled } from '../../src/ai/runnerReply';
import { SIMPLE, SimpleCorpAI, creditFloor, locked, scoringRemote } from '../../src/ai/simpleCorp';
import { cardSynergy } from '../../src/ai/synergyTags';
import { PLANNER, corpDecisionView, planTurn } from '../../src/ai/turnPlanner';

const ARGS = process.env.ARGS ?? '';
const HELD_BACK = /^(A Perfect Flag|nobody has to drown!|Twink by the Pool|KhusYUM|Up in Arms|goodstuff MuslihaT|BLUE TSUNAMI)/i;
const NEEDS = ['ice', 'money', 'agenda', 'payoff'] as const;
type Need = (typeof NEEDS)[number];
/** Share of games whose sampled board is scored, by need; fixed from how often each need occurs, before any score was read. */
const SCORED: Record<Need, number> = {
  ice: 0.12,
  money: 0.18,
  agenda: 0.25,
  payoff: 0.15,
};
const SAMPLES = 24;

const typ = (c: CardInstance) => cardDef(c).type_code;
const agenda = (c: CardInstance) => typ(c) === 'agenda';
const econ = (c: CardInstance) => (cardSynergy(cardDef(c)).gives?.econ ?? 0) >= 0.5;
const gives = (c: CardInstance, t: 'tags' | 'advance') => (cardSynergy(cardDef(c)).gives?.[t] ?? 0) > 0;
const hash = (text: string): number => {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 0x5bd1e995);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};
/** The chance at least one of the next `n` cards is one of `hits` among `size`. */
const oddsIn = (n: number, hits: number, size: number): number => {
  let miss = 1;
  for (let i = 0; i < n; i++) miss *= size - i > 0 ? Math.max(0, size - hits - i) / (size - i) : 1;
  return Math.round((1 - miss) * 1000) / 1000;
};

interface Read {
  /** why the need holds: the bare centrals, the waiting agenda, the pair */
  why: string;
  answers: (c: CardInstance) => boolean;
}

/** The Corp's needs on this board (its own cards and public facts). */
function needsOf(s: GameState): Partial<Record<Need, Read>> {
  const corp = s.corp;
  const out: Partial<Record<Need, Read>> = {};
  const usable = (c: CardInstance) => typ(c) === 'ice' && corpRezzes(s, cardDef(c).cost ?? 0, corpTurnIncome(s));
  const remote = scoringRemote(s);
  const shut = !!remote && remote.ice.length > 0 && locked(s, remote);
  const held = corp.hq.some(agenda);
  const noIce = !corp.hq.some(usable);
  if (noIce) {
    const bare = ['hq', 'rd'].filter(id => !corp.servers[id].ice.length);
    if (bare.length || (held && !shut))
      out.ice = {
        why: [...bare, held && !shut ? 'agendaWaits' : ''].filter(Boolean).join('+'),
        answers: usable,
      };
  }
  if (corp.credits < creditFloor(s) && !corp.hq.some(econ)) out.money = { why: 'underFloor', answers: econ };
  const installed = Object.values(corp.servers).flatMap(v => v.root);
  if (shut && !held && !installed.some(agenda)) out.agenda = { why: 'windowOpen', answers: agenda };
  const iced = Object.values(corp.servers).filter(v => v.isRemote && v.ice.length && v.root.length).length;
  const hqIce = corp.hq.some(c => typ(c) === 'ice');
  if (corp.hq.some(c => countsIcedRootsOf(c.cardCode)) && iced < 2 && !hqIce) out.payoff = { why: 'icedRemotes', answers: c => typ(c) === 'ice' };
  else if (
    corp.hq.some(c => CARDS[c.cardCode]?.tagUse?.from === 'hq' && (CARDS[c.cardCode]?.tagUse?.needs ?? 0) > 0 && !CARDS[c.cardCode]?.tagUse?.without) &&
    !s.runner.tags &&
    ![...corp.hq, ...installed].some(c => gives(c, 'tags'))
  )
    out.payoff = { why: 'tagSource', answers: c => gives(c, 'tags') };
  else if (corp.hq.some(c => typ(c) === 'operation' && !!CARDS[c.cardCode]?.placesOn && CARDS[c.cardCode]?.placesOn !== 'ice') && !held && !installed.some(agenda))
    out.payoff = { why: 'agendaForCounters', answers: agenda };
  return out;
}

/** The engine's first legal answer: cheap, so a modal card's draw may be missed (digsOf counts the card as 1 then). */
const firstAnswer = (b: GameState) => getLegalActions(b, activePrompt(b)!.side).find(a => a.type === 'RESOLVE_PROMPT');
/** Cards an action brings from R&D to HQ. */
function drawnBy(s: GameState, a: GameAction): number {
  const after = settled(s, a, 'countF321', undefined, firstAnswer);
  return after ? toHq(s, after) : 0;
}
/** Cards that were in R&D on `s` and are in HQ on `after`. */
function toHq(s: GameState, after: GameState): number {
  const rd = new Set(s.corp.rd.map(c => c.instanceId));
  return after.corp.hq.filter(c => rd.has(c.instanceId)).length;
}
const label = (s: GameState, a: GameAction): string => {
  const card = 'cardInstanceId' in a && typeof a.cardInstanceId === 'string' ? findCardAnywhere(s, a.cardInstanceId) : null;
  return card ? `${a.type} ${cardDef(card).title}` : a.type;
};
/** A click draw, or a play, use or rez of a card marked as one that draws (synergy fact). */
const couldDig = (s: GameState, a: GameAction): boolean => {
  if (a.type === 'DRAW_CARD') return true;
  if (a.type !== 'PLAY_OPERATION_OR_EVENT' && a.type !== 'USE_ABILITY' && a.type !== 'REZ_CARD') return false;
  const card = findCardAnywhere(s, a.cardInstanceId);
  // Spin Doctor draws on its rez, not on its use
  if (!card || (a.type === 'USE_ABILITY' && onRezOnly(card))) return false;
  return (cardSynergy(cardDef(card)).gives?.draw ?? 0) > 0;
};
interface Dig {
  action: GameAction;
  name: string;
  n: number;
}
/** Read on a copy in its own decision frame, so the game played stays the plain one. */
const asCorp = <T>(s: GameState, f: (copy: GameState) => T): T => {
  const copy = structuredClone(s);
  let out!: T;
  agentDecision('corp', () => {
    out = inDecision(copy, 'corp', () => f(copy));
    return null;
  });
  return out;
};
const digsOf = (s: GameState): Dig[] => {
  const seen = new Map<string, Dig>();
  for (const action of getLegalActions(s, 'corp')) {
    if (!couldDig(s, action)) continue;
    const name = label(s, action);
    const n = Math.max(1, drawnBy(s, action));
    if ((seen.get(name)?.n ?? 0) < n) seen.set(name, { action, name, n });
  }
  return [...seen.values()];
};

const isMain = (s: GameState) => s.activePlayer === 'corp' && !activePrompt(s) && !s.activeRun && !s.turnStep && s.corp.clicks > 0;

const diag: Diagnostics = installDiagnostics();
let proposed: { values: number[]; actions: GameAction[] } | null = null;
diag.onCandidates = (side, values, actions) => {
  if (side === 'corp' && !diag.replying && !proposed) proposed = { values, actions };
};

/** Every candidate's look-ahead value at SAMPLES uniform reply samples, by name. */
function score(s: GameState, actions: GameAction[]): Record<string, number> {
  const keep = {
    top: REPLY.top,
    samples: REPLY.samples,
    candidates: PLANNER.candidates,
  };
  proposed = null;
  Object.assign(REPLY, { top: null, samples: SAMPLES });
  PLANNER.candidates = 9;
  try {
    const copy = structuredClone(s);
    agentDecision('corp', () => {
      const view = corpDecisionView(copy);
      return inDecision(view, 'corp', () => {
        const rules = new SimpleCorpAI({ search: false });
        const reply: NonNullable<Parameters<typeof planTurn>[3]['reply']> = (b, leaf, call) => replySampled(b, leaf, call);
        return (
          planTurn(
            copy,
            'corp',
            actions.map((action, i) => ({ action, score: 9 - i })),
            {
              rank: b => rules.rankMain(b),
              answer: b => rules.chooseAction(b),
              reply,
              memory: { line: [] },
            },
          ) ?? actions[0]
        );
      });
    });
    const got = proposed as { values: number[]; actions: GameAction[] } | null;
    return got ? Object.fromEntries(got.actions.map((a, i) => [label(s, a), Math.round(got.values[i] * 100) / 100])) : {};
  } finally {
    Object.assign(REPLY, { top: keep.top, samples: keep.samples });
    PLANNER.candidates = keep.candidates;
    proposed = null;
  }
}

/** What the rules offer the look-ahead on this board: the first three distinct picks of the steps in order (mainCandidates). */
function offersOf(s: GameState): GameAction[] {
  const copy = structuredClone(s);
  const steps = SIMPLE.steps;
  const rules = new SimpleCorpAI({ search: false });
  const out: GameAction[] = [];
  try {
    for (const name of steps) {
      if (out.length >= SIMPLE.lookahead) break;
      SIMPLE.steps = [name];
      const a = rules.rankMain(copy)[0]?.action;
      // A step with nothing to offer falls back to a credit
      if (!a || (a.type === 'GAIN_CREDIT' && !['money', 'solvent'].includes(name)) || out.some(b => JSON.stringify(a) === JSON.stringify(b))) continue;
      out.push(a);
      if (a.type === 'SCORE_AGENDA') break;
    }
  } finally {
    SIMPLE.steps = steps;
  }
  return out;
}

interface NeedTurn {
  need: Need;
  turn: number;
  why: string;
  cr: number;
  rich: boolean;
  /** R&D cards that answer it, R&D's size and the odds of one in the next 1, 2 and 3 cards */
  hits: number;
  rd: number;
  odds: number[];
  /** legal digs at the turn's first decision with the need: name to cards */
  ways: Record<string, number>;
  clicks: Record<string, number>;
  proposed: string[];
  turnedDown: number;
  dug: string[];
  met: boolean;
  /** still open at the Corp's next first decision; closed in between by the mandatory draw's card */
  next?: 'open' | 'mandatory' | 'other';
  stolenHq?: number;
  stolenRd?: number;
}
interface Pending {
  at: number;
  state: GameState;
  pick: GameAction;
  need: Need;
  turn: number;
}

/** One game, stepped by `step` (null at the end): the need turns, and the hash-picked board of each need. */
function readGame(id: string, start: GameState, step: () => { state: GameState; last: GameAction } | null, ask = false, drew?: () => number) {
  const turns: NeedTurn[] = [];
  /** R&D cards gone by the start of each Corp turn, and the turns a draw card sat in HQ v was used, by title */
  const seen: number[] = [];
  const engine: Record<string, [number, number]> = {};
  const deckSize = start.corp.rd.length + start.corp.hq.length;
  const boards: Partial<Record<Need, Pending>> = {};
  let s = start;
  let open = new Map<Need, { row: NeedTurn; answers: (c: CardInstance) => boolean }>();
  let waiting: { row: NeedTurn; answers: (c: CardInstance) => boolean }[] = [];
  let turn = -1;
  let corpTurns = 0;
  let decisions = 0;
  let digNoNeed = 0;
  let digNeed = 0;
  let discardAfterNoNeed = 0;
  let dugNoNeedThisTurn = false;
  let hqAtEnd = new Set<string>();
  let stolenHq = 0;
  let stolenRd = 0;
  let quietTurns = 0;
  let quietHq = 0;
  let quietRd = 0;
  for (let i = 0; i < 20000 && !s.winner; i++) {
    const before = s;
    const main = isMain(before);
    let needs: Partial<Record<Need, Read>> = {};
    if (main) {
      decisions++;
      needs = asCorp(before, needsOf);
      if (before.turnNumber !== turn) {
        if (turn >= 0 && !waiting.length) {
          quietTurns++;
          quietHq += stolenHq;
          quietRd += stolenRd;
        }
        for (const w of waiting) {
          const fresh = before.corp.hq.filter(c => !hqAtEnd.has(c.instanceId));
          w.row.next = needs[w.row.need] ? 'open' : fresh.some(w.answers) ? 'mandatory' : 'other';
          w.row.stolenHq = stolenHq;
          w.row.stolenRd = stolenRd;
        }
        waiting = [];
        stolenHq = stolenRd = 0;
        open = new Map();
        turn = before.turnNumber;
        corpTurns++;
        dugNoNeedThisTurn = false;
        seen.push(deckSize - before.corp.rd.length);
        for (const t of new Set(before.corp.hq.filter(c => typ(c) !== 'agenda' && typ(c) !== 'ice' && (cardSynergy(cardDef(c)).gives?.draw ?? 0) > 0).map(c => cardDef(c).title)))
          (engine[t] ??= [0, 0])[0]++;
      }
      const fresh = NEEDS.filter(n => needs[n] && !open.has(n));
      const ways = fresh.length ? asCorp(before, copy => Object.fromEntries(digsOf(copy).map(d => [d.name, d.n]))) : {};
      for (const n of fresh) {
        const r = needs[n]!;
        const hits = before.corp.rd.filter(r.answers).length;
        const size = before.corp.rd.length;
        const row: NeedTurn = {
          need: n,
          turn,
          why: r.why,
          cr: before.corp.credits,
          rich: before.corp.credits >= asCorp(before, creditFloor) + 4,
          hits,
          rd: size,
          odds: [1, 2, 3].map(k => oddsIn(k, hits, size)),
          ways,
          clicks: {},
          proposed: [],
          turnedDown: 0,
          dug: [],
          met: false,
        };
        turns.push(row);
        open.set(n, { row, answers: r.answers });
      }
    }
    proposed = null;
    const asked = main && ask && Object.keys(needs).length ? offersOf(before) : null;
    const drawn = main ? drew?.() : undefined;
    const next = step();
    if (!next) break;
    s = next.state;
    const a = next.last;
    if (main && a.player === 'corp') {
      const got = asked ? { actions: asked } : (proposed as { values: number[]; actions: GameAction[] } | null);
      if ('cardInstanceId' in a && (a.type === 'INSTALL_CARD' || a.type === 'PLAY_OPERATION_OR_EVENT')) {
        const t = cardDef(findCardAnywhere(before, a.cardInstanceId)!).title;
        if (engine[t]) engine[t][1]++;
      }
      const rd = new Set(before.corp.rd.map(c => c.instanceId));
      const name = label(before, a);
      const digs = drawn === undefined ? couldDig(before, a) && asCorp(before, copy => drawnBy(copy, a)) > 0 : drawn > 0;
      const offered = (got?.actions ?? [a]).filter(x => couldDig(before, x)).map(x => label(before, x));
      if (digs && !Object.keys(needs).length) {
        digNoNeed++;
        dugNoNeedThisTurn = true;
      } else if (digs) digNeed++;
      for (const n of NEEDS) {
        const o = open.get(n);
        if (!needs[n] || !o) continue;
        o.row.clicks[name] = (o.row.clicks[name] ?? 0) + 1;
        o.row.proposed.push(...offered.filter(x => !o.row.proposed.includes(x)));
        // A modal draw card played for its other mode is not a dig turned down
        if (offered.length && !digs && !offered.includes(name)) o.row.turnedDown++;
        if (digs) o.row.dug.push(name);
        if (!digs && rd.size > 3 && getLegalActions(before, 'corp').some(x => x.type === 'DRAW_CARD')) {
          const at = hash(`${id}|${n}|${turn}|${before.corp.clicks}|${i}`);
          if (!boards[n] || at < boards[n]!.at) boards[n] = { at, state: before, pick: a, need: n, turn };
        }
      }
    }
    if (a.player === 'corp' && a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'discard' && dugNoNeedThisTurn) discardAfterNoNeed += a.choice.cardInstanceIds.length;
    // The Corp's turn ends: which needs were met by its own play
    if (before.activePlayer === 'corp' && s.activePlayer === 'runner') {
      const still = s.winner ? {} : asCorp(s, needsOf);
      for (const [n, o] of open) {
        o.row.met = !still[n];
        if (still[n]) waiting.push(o);
      }
      hqAtEnd = new Set(s.corp.hq.map(c => c.instanceId));
    }
    const hq = new Set(before.corp.hq.map(c => c.instanceId));
    const rdIds = new Set(before.corp.rd.map(c => c.instanceId));
    const had = new Set(before.runner.scoreArea.map(c => c.instanceId));
    for (const c of s.runner.scoreArea) {
      if (had.has(c.instanceId)) continue;
      if (hq.has(c.instanceId)) stolenHq++;
      else if (rdIds.has(c.instanceId)) stolenRd++;
    }
  }
  for (const w of waiting) {
    w.row.stolenHq = stolenHq;
    w.row.stolenRd = stolenRd;
  }
  return {
    state: s,
    turns,
    boards,
    corpTurns,
    decisions,
    digNeed,
    digNoNeed,
    discardAfterNoNeed,
    quietTurns,
    quietHq,
    quietRd,
    seen,
    engine,
  };
}

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deckNamed = (name: string) => {
  const d = STANDARD_POOL_DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};

function playStandard() {
  const deals = JSON.parse(readFileSync(process.env.DEALS ?? ARGS.match(/deals=(\S+)/)?.[1] ?? 'scripts/simple-corp/std-deals.json', 'utf8')) as [number, string, string][];
  const from = Number(process.env.FROM ?? 0);
  const n = Number(process.env.N ?? deals.length);
  for (const [seed, corpName, runnerName] of deals.slice(from, from + n).filter((_, i) => i % shards === shard)) {
    const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
    const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: new SimpleCorpAI(), runner: createAgent('runner', 'normal') });
    report(
      seed,
      corpName,
      runnerName,
      readGame(String(seed), gr.state, () => (gr.step() && gr.last ? { state: gr.state, last: gr.last } : null)),
    );
  }
}

function report(seed: number, corpName: string, runnerName: string, game: ReturnType<typeof readGame>) {
  const { state, boards, ...rest } = game;
  const heldBack = HELD_BACK.test(corpName) || HELD_BACK.test(runnerName);
  const scored = NEEDS.flatMap(need => {
    const b = boards[need];
    if (!b || heldBack || process.env.SCORE === '0' || hash(`score|${need}|${seed}`) >= SCORED[need]) return [];
    const digs = asCorp(b.state, digsOf)
      .filter(d => d.name !== label(b.state, b.pick))
      .sort((x, y) => Number(y.action.type === 'DRAW_CARD') - Number(x.action.type === 'DRAW_CARD') || y.n - x.n)
      .slice(0, 4);
    const draw = getLegalActions(b.state, 'corp').find(a => a.type === 'DRAW_CARD')!;
    const actions = [b.pick, draw, ...digs.map(d => d.action).filter(a => a.type !== 'DRAW_CARD')];
    const c = b.state.corp;
    return [
      {
        need,
        turn: b.turn,
        clicks: c.clicks,
        cr: c.credits,
        hq: c.hq.length,
        agendas: c.hq.filter(agenda).length,
        hqIce: c.servers.hq.ice.length,
        rdIce: c.servers.rd.ice.length,
        remoteIce: scoringRemote(b.state)?.ice.length ?? 0,
        why: asCorp(b.state, needsOf)[need]?.why,
        pick: label(b.state, b.pick),
        values: score(b.state, actions),
        cards: Object.fromEntries(digs.map(d => [d.name, d.n])),
      },
    ];
  });
  console.log(
    JSON.stringify({
      seed,
      corp: corpName,
      runner: runnerName,
      heldBack,
      winner: state.winner,
      turn: state.turnNumber,
      ...rest,
      scored,
    }),
  );
}

/** Games recorded by record.ts, rebuilt move by move. */
function readRecords(file: string) {
  const lines = (file.endsWith('.gz') ? gunzipSync(readFileSync(file)).toString() : readFileSync(file, 'utf8'))
    .split('\n')
    .filter(Boolean)
    .filter((_, i) => i % shards === shard);
  for (const line of lines) {
    const g = JSON.parse(line) as {
      config: { seed: number; corp: string; runner: string };
      startStops: GameState['stops'];
      moves: GameAction[];
    };
    const { seed, corp, runner } = g.config;
    let s: GameState = {
      ...createInitialGameState(deckGameSetup(seed, deckNamed(corp) as never, deckNamed(runner) as never)),
      stops: g.startStops,
    };
    const start = s;
    let k = 0;
    const step = () => {
      const last = g.moves[k++];
      if (!last) return null;
      s = executeAction(s, last);
      return { state: s, last };
    };
    // Cards the next move brings to HQ by the Corp's next decision, or its turn's end
    const drew = () => {
      let after = s;
      let j = k;
      do after = executeAction(after, g.moves[j++]);
      while (g.moves[j] && after.activePlayer === 'corp' && after.turnNumber === s.turnNumber && !isMain(after) && after.corp.clicks > 0);
      return toHq(s, after);
    };
    report(seed, corp, runner, readGame(String(seed), start, step, true, drew));
  }
}

/** Recorded games whose Corp was the AI: the same needs on the moves as played (the AI of that day, so no proposals). */
function readHuman() {
  const dir = 'tests/fixtures/human-games';
  for (const f of readdirSync(dir)
    .filter(x => x.endsWith('.json'))
    .sort()) {
    const g = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as {
      config: { seed: number; ai: string; corpDeck: never; runnerDeck: never };
      startsAt?: number;
      startStops?: GameState['stops'];
      moves: GameAction[];
    };
    const name = (g.config.corpDeck as { name: string }).name;
    if (g.config.ai !== 'corp' || g.startsAt || HELD_BACK.test(name) || HELD_BACK.test((g.config.runnerDeck as { name: string }).name)) continue;
    let s = createInitialGameState(deckGameSetup(g.config.seed, g.config.corpDeck, g.config.runnerDeck));
    if (g.startStops) s = { ...s, stops: g.startStops };
    let k = 0;
    let error: string | undefined;
    const step = () => {
      const last = g.moves[k++];
      if (!last) return null;
      try {
        s = executeAction(s, last);
      } catch (e) {
        error = `move ${k - 1}: ${String(e).slice(0, 80)}`;
        return null;
      }
      return { state: s, last };
    };
    const { state, turns, corpTurns, decisions, digNeed, digNoNeed, discardAfterNoNeed } = readGame(f, s, step);
    console.log(
      JSON.stringify({
        game: f,
        corp: name,
        winner: state.winner,
        turn: state.turnNumber,
        error,
        corpTurns,
        decisions,
        digNeed,
        digNoNeed,
        discardAfterNoNeed,
        turns,
      }),
    );
  }
}

const RECORDS = process.env.RECORDS ?? ARGS.match(/records=(\S+)/)?.[1];
if (RECORDS) readRecords(RECORDS);
else if (/\bhuman\b/.test(ARGS)) readHuman();
else playStandard();
