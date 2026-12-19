/**
 * Lead 9 count (measurement only, never merges): why an agenda install line scores below the best other line on the
 * shared first reply deal. At each root Corp look-ahead decision with an agenda install line, for each such line and the
 * best line that installs no agenda (by sample 0 plus bonus), sample 0 split into the leaf at the Corp line's end
 * (`leafEnd`), the same board with the new agenda back in HQ (`leafHeld`: leafEnd - leafHeld is the board's price of the
 * installed agenda against holding it), and the imagined Runner turn (`reply` = value - leafEnd), with whether that
 * sample's Runner stole the new agenda. Calibration: each agenda the Corp actually installs into a remote from HQ at a
 * root decision, and whether the real Runner steals it on its next turn. One JSON line a decision ("d"), an install
 * ("real"), a game ("game").
 *   DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 npx vite-node scripts/gameplan/lead9-gap-count.ts
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, cardDef, createInitialGameState, iceSubtypes } from '../../src/core';
import { rezCost } from '../../src/core/engine/cardEffects';
import { stealOdds } from '../../src/ai/effectValues';
import { breakerTypesNow, rigCoverage } from '../../src/ai/evaluate';
import { guessHidden } from '../../src/ai/runnerReply';
import { HeuristicCorpAI } from '../../src/ai/corpAI';
import { inReply } from '../../src/ai/diagnostics';
import { rezCandidates } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { Agent, createAgent } from '../../src/ai';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { GameRunner } from '../../src/ai/playout';
import { withDiagnostics } from '../../src/ai/diagnostics';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

// The Runner's breakers v a server's ice, on the board the Runner's turn starts from: 'all' when every ice has a subtype the
// installed rig breaks now (rigCoverage: breakerTypesNow; an AI breaker covers all), 'some', 'none'; grip adds the grip's
// programs (a breaker it could install this turn)
function coverOf(state: GameState, serverId: string, grip = false): string {
  const sv = state.corp.servers[serverId];
  if (!sv || !sv.ice.length) return 'bare';
  const progs = grip ? [...state.runner.rig.programs, ...state.runner.grip.filter(c => cardDef(c).type_code === 'program')] : state.runner.rig.programs;
  const { covered, anyBreakers } = rigCoverage(state, progs);
  const n = sv.ice.filter(i => anyBreakers > 0 || iceSubtypes(i, state).some(t => covered.has(t))).length;
  return n === sv.ice.length ? 'all' : n ? 'some' : 'none';
}

// Sample 0's guessed Runner (guessHidden, the reply's deal) v a server the rig can't fully break: did the guessed grip hold
// a breaker for one of its ice (and could the Runner afford it now: the "it would have installed it" tell) or a run event,
// and how the reply's run got in (a breaker installed in the reply, an event played, ice left unrezzed, ice with no
// end-the-run, other: tanked or bypassed)
function guessedRead(end: GameState, last: GameState, serverId: string, credits: number) {
  const sv = end.corp.servers[serverId];
  const start = guessHidden(end, 0);
  const subs = new Set(sv.ice.flatMap(i => iceSubtypes(i, end)));
  const breaks = (st: GameState, c: CardInstance) => {
    const t = breakerTypesNow(st, c);
    return t === 'any' || (Array.isArray(t) && t.some(x => subs.has(x)));
  };
  const gripBreakers = start.runner.grip.filter(c => cardDef(c).type_code === 'program' && breaks(start, c));
  const runEvent = (c: CardInstance) => cardDef(c).type_code === 'event' && /make a run|\brun (on )?(hq|r&d|archives|a remote|any server)/i.test(cardDef(c).stripped_text ?? '');
  const gripEvent = start.runner.grip.some(runEvent);
  const cost = (c: CardInstance) => Number(cardDef(c).cost ?? 0);
  const affordable = gripBreakers.some(c => cost(c) <= credits);
  const startRig = new Set(start.runner.rig.programs.map(c => c.instanceId));
  const startHeap = new Set(start.runner.heap.map(c => c.instanceId));
  const newBreaker = last.runner.rig.programs.some(c => !startRig.has(c.instanceId) && breaks(last, c));
  const played = last.runner.heap.some(c => !startHeap.has(c.instanceId) && runEvent(c));
  const lastSv = last.corp.servers[serverId];
  const unrezzed = !!lastSv?.ice.some(i => !i.isRezzed);
  const noEtr = sv.ice.every(i => !/end the run/i.test(cardDef(i).stripped_text ?? ''));
  const how = newBreaker ? 'breaker' : played ? 'event' : unrezzed ? 'unrezzed' : noEtr ? 'noETR' : 'other';
  return { gb: gripBreakers.length > 0, gbAff: affordable, ge: gripEvent, how };
}

// Sample 0 played again (the reply's deal, agents and frame: runnerReply.ts replySampled), keeping each approach to an
// unrezzed ice of `serverId` while the Corp holds the rez window: whether it could pay (playout.ts rezCandidates: a legal
// rez), whether it rezzed, and the board (the real Corp is asked on it after the decision). `stolen`: the replay ends with
// an agenda of `fresh` stolen (the same deal as the reply's sample 0)
function rezReplay(end: GameState, serverId: string, fresh: Set<string>) {
  const start = guessHidden(end, 0);
  const approaches: { afford: boolean; rez: boolean; cost: number; credits: number; board: GameState; ice: string; title: string }[] = [];
  const undo = inReply();
  let gr: GameRunner;
  try {
    gr = new GameRunner(start, { corp: new HeuristicCorpAI({ planner: false }), runner: new HeuristicRunnerAI({ planner: false }) }, true);
    let runnerTurn = false;
    for (let i = 0; i < 4000 && !gr.state.winner; i++) {
      const st = gr.state;
      const run = st.activeRun;
      const w = st.priority;
      const ice = run?.server === serverId && run.icePosition !== null ? st.corp.servers[serverId]?.ice[run.icePosition] : undefined;
      const at = !!(w && w.holder === 'corp' && st.activePlayer === 'runner' && w.step === 'approach_ice' && ice && !ice.isRezzed && !st.pendingPrompts.length && !approaches.some(x => x.ice === ice.instanceId));
      if (!gr.step()) break;
      if (at) {
        const act = (gr as unknown as { last?: { type: string; cardInstanceId?: string } }).last;
        approaches.push({ afford: rezCandidates(st, 'approach_ice').length > 0, rez: act?.type === 'REZ_CARD' && act.cardInstanceId === ice!.instanceId, cost: Number(cardDef(ice!).cost ?? 0), credits: st.corp.credits, board: structuredClone(st), ice: ice!.instanceId, title: cardDef(ice!).title });
      }
      const now = gr.state;
      if (now.activePlayer === 'runner') runnerTurn = true;
      else if (runnerTurn && !now.activeRun) break;
    }
  } catch {
    return null;
  } finally {
    undo();
  }
  return { approaches, stolen: gr.state.runner.scoreArea.some(c => fresh.has(c.instanceId)) };
}

// Sample 0 played again (as rezReplay) for the run rate: did the reply's Runner run `serverId`, get past its ice
// (approach_server or access) and access it, and was an agenda of `fresh` stolen
function runReplay(end: GameState, serverId: string, fresh: Set<string>) {
  const undo = inReply();
  let ran = false;
  let past = false;
  let accessed = false;
  let gr: GameRunner;
  try {
    gr = new GameRunner(guessHidden(end, 0), { corp: new HeuristicCorpAI({ planner: false }), runner: new HeuristicRunnerAI({ planner: false }) }, true);
    let runnerTurn = false;
    for (let i = 0; i < 4000 && !gr.state.winner; i++) {
      if (!gr.step()) break;
      const st = gr.state;
      const run = st.activeRun;
      if (run?.server === serverId) {
        ran = true;
        if (run.phase === 'approach_server' || run.phase === 'access') past = true;
        if (run.phase === 'access') accessed = true;
      }
      if (st.activePlayer === 'runner') runnerTurn = true;
      else if (runnerTurn && !st.activeRun) break;
    }
  } catch {
    return null;
  } finally {
    undo();
  }
  return { ran, past, accessed, stolen: gr.state.runner.scoreArea.some(c => fresh.has(c.instanceId)) };
}

// Counterfactual Runner turns on a can't-break line's end board, played OUTSIDE the Corp's decision (after it returns):
// B the reply's deal and agents (planner off) out of the Corp's frame; C the same with the new agenda masked as a root
// card of another kind from the Corp's deck (does the reply's Runner run because it can tell?); D the real Runner and
// Corp (createAgent, planner on) on the true end board. Each: ran the server, got past its ice, stole the agenda
type Cf = { start: GameState; end: GameState; sid: string; fresh: Set<string>; a: ReturnType<typeof runReplay>; ice: number; cover: string; rezzed: number };
function turnOn(start: GameState, sid: string, fresh: Set<string>, agents: { corp: Agent; runner: Agent }) {
  let ran = false;
  let past = false;
  let firstRun = false;
  let exposed = false;
  let gr: GameRunner;
  try {
    gr = new GameRunner(start, agents, true);
    let runnerTurn = start.activePlayer === 'runner';
    for (let i = 0; i < 4000 && !gr.state.winner; i++) {
      if (!gr.step()) break;
      const st = gr.state;
      if (!firstRun && st.activeRun) firstRun = true;
      if (!firstRun && !exposed) exposed = Object.values(st.corp.servers).some(v => v.root.some(c => fresh.has(c.instanceId) && (c.isRezzed || c.faceUp)));
      if (st.activeRun?.server === sid) {
        ran = true;
        if (st.activeRun.phase === 'approach_server' || st.activeRun.phase === 'access') past = true;
      }
      if (st.activePlayer === 'runner') runnerTurn = true;
      else if (runnerTurn && !st.activeRun) break;
    }
  } catch {
    return null;
  }
  const stolen = gr.state.runner.scoreArea.some(c => fresh.has(c.instanceId));
  return { ran, past: past || stolen, stolen, exposed, scored: gr.state.corp.scoreArea.some(c => fresh.has(c.instanceId)) };
}
function masked(start: GameState, fresh: Set<string>): GameState | null {
  const other = [...start.corp.hq, ...start.corp.rd].find(c => ['asset', 'upgrade'].includes(cardDef(c).type_code));
  if (!other) return null;
  // A swap, not an overwrite: the agenda's code goes to the other card's place in HQ or R&D, so the Corp's hidden cards
  // (the Runner's pool, hiddenPool.ts build) hold the same codes and only WHICH card sits in the root differs
  const s = structuredClone(start);
  let code = '';
  for (const sv of Object.values(s.corp.servers)) sv.root = sv.root.map(c => (fresh.has(c.instanceId) && !code ? ((code = c.cardCode), { ...c, cardCode: other.cardCode }) : c));
  for (const c of [...s.corp.hq, ...s.corp.rd]) if (c.instanceId === other.instanceId) c.cardCode = code;
  return s;
}

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deckNamed = (name: string) => DECKS.find(x => x.name === name)!;
// runner=off: the real Runner plays planner off, the Runner the Corp's imagined reply plays (runnerReply.ts replySampled)
const runnerOff = /runner=off/.test(process.env.ARGS ?? '');
const dealsPath = process.env.DEALS ?? process.env.ARGS?.match(/deals=(\S+)/)?.[1] ?? 'scripts/gameplan/g3-deals.json';
const deals = (JSON.parse(readFileSync(dealsPath, 'utf8')) as [number, string, string][]).filter((_, i) => i % shards === shard);

const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
const remoteAgendas = (s: GameState) => new Set(Object.values(s.corp.servers).filter(v => v.isRemote).flatMap(v => v.root.filter(isAgenda).map(c => c.instanceId)));
const r2 = (x: number) => Math.round(x * 100) / 100;
/** The Corp's money against the unrezzed ice of `sid`: credits, unrezzed count, whether it can rez the cheapest / all of them. */
function money(s: GameState, sid: string) {
  const sv = s.corp.servers[sid];
  const costs = (sv?.ice ?? []).filter(c => !c.isRezzed).map(c => rezCost(s, c) ?? 99);
  const all = costs.reduce((a, b) => a + b, 0);
  return { credits: s.corp.credits, ice: sv?.ice.length ?? -1, unrez: costs.length, one: costs.length > 0 && s.corp.credits >= Math.min(...costs), all: costs.length > 0 && s.corp.credits >= all };
}

/** The end board with the agendas `ids` taken out of their roots and back in HQ, unadvanced. */
function held(end: GameState, ids: Set<string>): GameState {
  const back: CardInstance[] = [];
  const servers = Object.fromEntries(Object.entries(end.corp.servers).map(([id, sv]) => {
    const root = sv.root.filter(c => {
      if (!ids.has(c.instanceId)) return true;
      back.push({ ...c, isRezzed: false, faceUp: false, runnerKnows: false, advancementCounters: 0 });
      return false;
    });
    return [id, { ...sv, root }];
  }));
  return { ...end, corp: { ...end.corp, servers, hq: [...end.corp.hq, ...back] } };
}

type Sample0 = { end?: GameState; sid?: string; fresh?: Set<string>; value: number; leafEnd: number; leafHeld: number; reply: number; naked: number; newAgendas: number; stolen: number; won: string | null; ice: number; rezzed: number; root: number; cover: string; coverGrip: string; guess?: ReturnType<typeof guessedRead>; runs?: ReturnType<typeof runReplay> };

for (const [seed, corpName, runnerName] of deals) {
  const corp = createAgent('corp', 'normal');
  const choose = corp.chooseAction.bind(corp);
  let rows = 0;
  const pending: { money?: ReturnType<typeof money>; id: string; turn: number; server: string; credits: number; cover?: string; coverGrip?: string; unrezAtSteal?: number; ran?: boolean; past?: boolean; accessed?: boolean }[] = [];
  corp.chooseAction = (state: GameState) => {
    const rootRemote = remoteAgendas(state);
    const hqAgendas = new Set(state.corp.hq.filter(isAgenda).map(c => c.instanceId));
    const s0: Sample0[] = [];
    const replays: { same: boolean; approaches: NonNullable<ReturnType<typeof rezReplay>>['approaches']; cover: string }[] = [];
    let replaying = false;
    const cfs: Cf[] = [];
    const afters: { board: GameState; sid: string; fresh: Set<string>; readAfter: number; readEnd: number; ice: number; rezzed: number; cover: string }[] = [];
    let last: { actions: GameAction[]; lines: { values: number[]; bonus: number; pickable: boolean }[] } | null = null;
    const pick = withDiagnostics(d => {
      d.onReplySample = (k, end, after, value, leaf, naked) => {
        if (k !== 0) return;
        const fresh = new Set([...remoteAgendas(end)].filter(id => !rootRemote.has(id) && hqAgendas.has(id)));
        const leafEnd = leaf(end);
        const leafHeld = fresh.size ? leaf(held(end, fresh)) : leafEnd;
        const stolen = after.runner.scoreArea.filter(c => fresh.has(c.instanceId)).length;
        // The new agenda's server on the line's end board: its ice, rezzed ice and root cards
        const sv = Object.values(end.corp.servers).find(v => v.root.some(c => fresh.has(c.instanceId)));
        if (replaying) return;
        // Lead 9f's rez replay (rezReplay) ran here on can't-break steals; off for the run-rate count (results in the lead log)
        if (process.env.REZ_REPLAY && stolen && sv && sv.ice.length && coverOf(end, sv.id) !== 'all') {
          replaying = true;
          try {
            const r = rezReplay(end, sv.id, fresh);
            if (r) replays.push({ same: r.stolen, approaches: r.approaches, cover: coverOf(end, sv.id) });
          } finally {
            replaying = false;
          }
        }
        let runs: ReturnType<typeof runReplay> | undefined;
        if (sv && sv.ice.length && fresh.size) {
          replaying = true;
          try {
            runs = runReplay(end, sv.id, fresh);
          } finally {
            replaying = false;
          }
        }
        // The after board: a new agenda that survived the imagined turn, the steal read the leaf charges it (in frame), and
        // the end board's read, for the real agents' next Runner turn on it (played after the decision returns)
        if (/afterread/.test(process.env.ARGS ?? '') && sv && fresh.size && !stolen && afters.length < 3) {
          const still = Object.values(after.corp.servers).find(v => v.root.some(c => fresh.has(c.instanceId)));
          if (still && !after.winner) afters.push({ board: structuredClone(after), sid: still.id, fresh, readAfter: stealOdds(after, still.id), readEnd: stealOdds(end, sv.id), ice: still.ice.length, rezzed: still.ice.filter(c => c.isRezzed).length, cover: coverOf(after, still.id) });
        }
        if (runs && sv && coverOf(end, sv.id) !== 'all' && cfs.length < 3) cfs.push({ start: structuredClone(guessHidden(end, 0)), end: structuredClone(end), sid: sv.id, fresh, a: runs, ice: sv.ice.length, cover: coverOf(end, sv.id), rezzed: sv.ice.filter(c => c.isRezzed).length });
        s0.push({ end: sv && fresh.size ? structuredClone(end) : undefined, sid: sv?.id, fresh, runs, value, leafEnd, leafHeld, reply: value - leafEnd, naked, newAgendas: fresh.size, stolen, won: after.winner ?? null, ice: sv?.ice.length ?? -1, rezzed: sv?.ice.filter(c => c.isRezzed).length ?? -1, root: sv?.root.length ?? -1, cover: sv ? coverOf(end, sv.id) : '-', coverGrip: sv ? coverOf(end, sv.id, true) : '-', guess: sv && sv.ice.length && coverOf(end, sv.id) !== 'all' ? guessedRead(end, after, sv.id, state.runner.credits) : undefined });
      };
      d.onCandidates = (side, _values, actions, lines) => {
        if (replaying) return;
        if (side === 'corp' && lines) last = { actions, lines };
      };
      return choose(state);
    });
    for (const x of afters) {
      // The Corp's turn then the Runner's (turnOn stops at the end of the Runner's turn)
      const d = turnOn(x.board, x.sid, x.fresh, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
      console.log(JSON.stringify({ kind: 'after', seed, turn: state.turnNumber, readEnd: r2(x.readEnd * 100) / 100, readAfter: r2(x.readAfter * 100) / 100, ice: x.ice, rezzed: x.rezzed, cover: x.cover, d }));
    }
    for (const cf of process.env.NO_CF || /nocf/.test(process.env.ARGS ?? "") ? [] : cfs) {
      const reply = () => ({ corp: new HeuristicCorpAI({ planner: false }) as Agent, runner: new HeuristicRunnerAI({ planner: false }) as Agent });
      const b = turnOn(cf.start, cf.sid, cf.fresh, reply());
      const m = masked(cf.start, cf.fresh);
      const c = m ? turnOn(m, cf.sid, cf.fresh, reply()) : null;
      const d = turnOn(cf.end, cf.sid, cf.fresh, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
      console.log(JSON.stringify({ kind: 'cf', seed, turn: state.turnNumber, ice: cf.ice, rezzed: cf.rezzed, cover: cf.cover, runnerCredits: state.runner.credits, a: cf.a, b, c, d }));
    }
    // The real Corp's rez answer on each approach board (outside the decision, so no hook fires)
    for (const r of replays) for (const ap of r.approaches) {
      let realRez: boolean | null = null;
      if (ap.afford) {
        try {
          const ra = new HeuristicCorpAI().chooseRez(structuredClone(ap.board), rezCandidates(ap.board, 'approach_ice')) as { type: string; cardInstanceId?: string } | null;
          realRez = ra?.type === 'REZ_CARD' && ra.cardInstanceId === ap.ice;
        } catch {
          realRez = null;
        }
      }
      console.log(JSON.stringify({ kind: 'rez', seed, turn: state.turnNumber, same: r.same, cover: r.cover, afford: ap.afford, rez: ap.rez, realRez, cost: ap.cost, credits: ap.credits, title: ap.title }));
    }
    const got = last as { actions: GameAction[]; lines: { values: number[]; bonus: number; pickable: boolean }[] } | null;
    if (got) {
      // Each line's sample 0, matched to the hook's records by value (sample 0 of every line is the same deal)
      const lines = got.lines.map((l, i) => {
        const v0 = l.values[0];
        const rec = v0 === undefined ? undefined : s0.find(r => r.value === v0);
        return { i, b: l.bonus, p: l.pickable, v0, rec };
      }).filter(l => l.rec);
      const installs = lines.filter(l => l.rec!.newAgendas > 0);
      const others = lines.filter(l => l.rec!.newAgendas === 0);
      if (installs.length && others.length) {
        const best = others.reduce((a, l) => (l.v0! + l.b > a.v0! + a.b ? l : a));
        const pickIdx = got.actions.findIndex(a => JSON.stringify(a) === JSON.stringify(pick));
        const part = (l: (typeof lines)[number]) => ({ v0: r2(l.v0! + l.b), b: r2(l.b), leafEnd: r2(l.rec!.leafEnd), leafHeld: r2(l.rec!.leafHeld), reply: r2(l.rec!.reply), naked: r2(l.rec!.naked), stolen: l.rec!.stolen, won: l.rec!.won, kept: l.p, ice: l.rec!.ice, rezzed: l.rec!.rezzed, root: l.rec!.root, cover: l.rec!.cover, coverGrip: l.rec!.coverGrip, guess: l.rec!.guess, runs: l.rec!.runs });
        console.log(JSON.stringify({ kind: 'd', seed, turn: state.turnNumber, clicks: state.corp.clicks, runnerCredits: state.runner.credits, pickInstall: installs.some(l => l.i === pickIdx), installs: installs.map(part), other: part(best) }));
        rows++;
      }
    }
    // The real install: an agenda from HQ into a remote root
    const a = pick as { type?: string; cardInstanceId?: string; targetServerId?: string } | null;
    if (a?.type === 'INSTALL_CARD' && a.cardInstanceId && hqAgendas.has(a.cardInstanceId) && a.targetServerId && !['hq', 'rd', 'archives'].includes(a.targetServerId)) {
      pending.push({ id: a.cardInstanceId, turn: state.turnNumber, server: a.targetServerId, credits: state.runner.credits });
      // The picked line's sample 0: its end board's money on the new agenda's server, and the real agents' Runner turn there
      const at = got ? got.actions.findIndex(x => JSON.stringify(x) === JSON.stringify(pick)) : -1;
      const v0 = at >= 0 ? got!.lines[at]?.values[0] : undefined;
      const rec = v0 === undefined ? undefined : s0.find(r => r.value === v0 && r.end && r.fresh?.has(a.cardInstanceId!));
      if (rec?.end && rec.sid) {
        const d = turnOn(rec.end, rec.sid, rec.fresh!, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
        console.log(JSON.stringify({ kind: 'pl', seed, turn: state.turnNumber, cover: coverOf(rec.end, rec.sid), imagined: { ran: !!rec.runs?.ran, past: !!(rec.runs?.past || rec.runs?.stolen), stolen: !!rec.runs?.stolen }, line: money(rec.end, rec.sid), d }));
      }
    }
    return pick;
  };
  const gr = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never)), stops: { corp: 'ai', runner: 'ai' } }, { corp, runner: runnerOff ? new HeuristicRunnerAI({ planner: false }) : createAgent('runner', 'normal') });
  let sawRunner = false;
  for (let k = 0; k < 20000 && !gr.state.winner; k++) {
    const before = gr.state;
    if (!gr.step()) break;
    const after = gr.state;
    if (before.activePlayer === 'corp' && after.activePlayer === 'runner') for (const p of pending) if (p.cover === undefined) { p.cover = coverOf(after, p.server); p.coverGrip = coverOf(after, p.server, true); p.money = money(after, p.server); }
    for (const p of pending) if (p.unrezAtSteal === undefined && after.runner.scoreArea.some(c => c.instanceId === p.id) && !before.runner.scoreArea.some(c => c.instanceId === p.id)) p.unrezAtSteal = before.corp.servers[p.server]?.ice.filter(c => !c.isRezzed).length ?? -1;
    if (after.activePlayer === 'runner' && after.activeRun) for (const p of pending) if (after.activeRun.server === p.server) {
      p.ran = true;
      if (after.activeRun.phase === 'approach_server' || after.activeRun.phase === 'access') p.past = true;
      if (after.activeRun.phase === 'access') p.accessed = true;
    }
    if (after.activePlayer === 'runner') sawRunner = true;
    // The Runner's next turn has ended: each pending install is stolen or not
    if (before.activePlayer === 'runner' && after.activePlayer === 'corp' && sawRunner) {
      for (const p of pending.splice(0)) console.log(JSON.stringify({ kind: 'real', seed, turn: p.turn, runnerCredits: p.credits, ice: before.corp.servers[p.server]?.ice.length ?? -1, rezzed: before.corp.servers[p.server]?.ice.filter(c => c.isRezzed).length ?? -1, stolen: after.runner.scoreArea.some(c => c.instanceId === p.id), scored: after.corp.scoreArea.some(c => c.instanceId === p.id), cover: p.cover, coverGrip: p.coverGrip, unrezAtSteal: p.unrezAtSteal, ran: !!p.ran, past: !!p.past, accessed: !!p.accessed, money: p.money }));
      sawRunner = false;
    }
  }
  for (const p of pending) console.log(JSON.stringify({ kind: 'real', seed, turn: p.turn, stolen: gr.state.runner.scoreArea.some(c => c.instanceId === p.id), scored: gr.state.corp.scoreArea.some(c => c.instanceId === p.id), end: true }));
  console.log(JSON.stringify({ kind: 'game', seed, winner: gr.state.winner, rows }));
}
