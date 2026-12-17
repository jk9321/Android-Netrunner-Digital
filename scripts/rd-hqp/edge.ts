/* R-376 Jeff-edge count (count-only branch ai-rd-hq-pressure-count, never merges): the same games as count.ts (Jeff's
   saved games as Runner; beta and label Runners v the beta Corp on those decks, seed + 7919*k), one JSON line a game:
   Runner points by source, Corp scores with turns, runs by server, runs into a remote holding an agenda or an advanced
   card, remote agendas stolen, Runner credits and grip at each Runner turn start, length, winner and win reason.
   R-378 adds: the Runner's board at each Runner turn start (programs, breakers, types covered v the rezzed ice the Corp
   shows, economy cards by text), and the Corp's scoring windows at each Corp turn start (window-count-1216's definition:
   turn >= 3, an agenda in HQ, a remote with ice and an empty root whose break-in (sum of iceCreditNeed on the ice read as
   rezzed, Runner at 4 clicks) is out of reach or above the Runner's credits + 3; used = the Corp installs a remote agenda
   or scores that turn), remote agenda installs, advances.
   Args: human <out.jsonl> | ai <beta|label> <file> <k> <out.jsonl>; SHARD=<k>/<n> as count.ts. */
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { type CardInstance, type GameAction, type GameState, activePrompt, createInitialGameState, executeAction, getCardDefinition } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent, GameRunner } from '../../src/ai';
import '../../src/ai';
import { aiCacheClears } from '../cache-clears';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { asRezzed, iceCreditNeed } from '../../src/ai/runs';
const args = process.argv.slice(2).filter(a => a !== '--');
const dir = 'tests/fixtures/human-games';
const isAgenda = (c: CardInstance) => getCardDefinition(c.cardCode)?.type_code === 'agenda';
const cls = (id: string) => (id.startsWith('remote') ? 'remote' : id);
const def = (c: CardInstance) => getCardDefinition(c.cardCode);
const kwOf = (c: CardInstance) => (def(c)?.keywords ?? '').toLowerCase();
const NEED: Record<string, string> = { barrier: 'fracter', 'code gate': 'decoder', sentry: 'killer' };
/** Break-in cost of a server next Runner turn (window-count-1216 win.ts breakIn): Infinity if a piece can't be passed. */
function breakIn(state: GameState, serverId: string): number {
  const sv = state.corp.servers[serverId];
  if (!sv) return Infinity;
  const s: GameState = { ...state, activePlayer: 'runner', activeRun: null, runsThisTurn: [], turnFlags: {}, runner: { ...state.runner, clicks: 4 } } as GameState;
  let sum = 0;
  for (const ice of sv.ice) { let n: number; try { n = iceCreditNeed(s, asRezzed(s, ice)); } catch { n = NaN; } if (!Number.isFinite(n)) return Infinity; sum += n; }
  return sum;
}
function breakers(s: GameState): Set<string> {
  const out = new Set<string>();
  for (const p of s.runner.rig.programs) { const k = kwOf(p); if (!k.includes('icebreaker')) continue; for (const t of ['fracter', 'decoder', 'killer']) if (k.includes(t)) out.add(t); if (/\bai\b/.test(k)) out.add('ai'); }
  return out;
}
/** Breaker types the rezzed ice on `ids` needs (keywords). */
function needs(s: GameState, ids: string[]): Set<string> {
  const need = new Set<string>();
  for (const id of ids) for (const ice of s.corp.servers[id]?.ice ?? []) { if (!ice.isRezzed) continue; const k = kwOf(ice); for (const [t, b] of Object.entries(NEED)) if (k.includes(t)) need.add(b); }
  return need;
}
const ECON = /\b(gain|take|place|load) \d+ ?(\[credit\]|credits?)|recurring[- ]credit|spend hosted credits/i;
const isEcon = (c: CardInstance) => ECON.test(def(c)?.stripped_text ?? def(c)?.text ?? '');
class Track {
  pts: Record<string, number> = {};
  corpScores: [number, number][] = [];
  runs: Record<string, number> = {};
  remoteLive = 0; // runs started on a remote whose root holds an agenda or an advanced card
  remoteLiveAgenda = 0; // ... whose root holds an agenda
  remoteStolen = 0; // agendas stolen on remote runs
  turns: { turn: number; credits: number; grip: number; programs: number; breakers: number; hardware: number; resources: number; econ: number; types: number; need: number; needCovered: number; centralsOpen: boolean | null }[] = [];
  corpTurns: { turn: number; hqAg: number; window: boolean; loose: boolean; used: boolean; remoteIce: number; centralIce: number; rezzedShare: number }[] = [];
  remoteAgendaInstalls = 0;
  advances = 0;
  private last = -1;
  private lastCorp = -1;
  before(s: GameState) {
    if (s.activePlayer === 'runner' && !s.activeRun && !activePrompt(s) && s.pendingPrompts.length === 0 && s.runner.clicks > 0 && s.turnNumber !== this.last) {
      this.last = s.turnNumber;
      const have = breakers(s);
      const need = needs(s, Object.keys(s.corp.servers));
      const cNeed = needs(s, ['hq', 'rd']);
      const covers = (t: string) => have.has(t) || have.has('ai');
      const rig = [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
      this.turns.push({ turn: s.turnNumber, credits: s.runner.credits, grip: s.runner.grip.length, programs: s.runner.rig.programs.length,
        breakers: s.runner.rig.programs.filter(p => kwOf(p).includes('icebreaker')).length, hardware: s.runner.rig.hardware.length, resources: s.runner.rig.resources.length,
        econ: rig.filter(isEcon).length, types: ['fracter', 'decoder', 'killer'].filter(covers).length, need: need.size, needCovered: [...need].filter(covers).length,
        centralsOpen: cNeed.size ? [...cNeed].every(covers) : null });
    }
    if (s.activePlayer === 'corp' && !s.activeRun && !activePrompt(s) && s.pendingPrompts.length === 0 && s.corp.clicks > 0 && s.turnNumber !== this.lastCorp) {
      this.lastCorp = s.turnNumber;
      const hqAg = s.corp.hq.filter(isAgenda).length;
      const remotes = Object.entries(s.corp.servers).filter(([id]) => id.startsWith('remote'));
      const empties = remotes.filter(([, sv]) => sv.ice.length > 0 && sv.root.every(c => def(c)?.type_code === 'upgrade')).map(([id]) => breakIn(s, id));
      const rc = s.runner.credits;
      const ice = Object.values(s.corp.servers).flatMap(sv => sv.ice);
      this.corpTurns.push({ turn: s.turnNumber, hqAg, window: s.turnNumber >= 3 && hqAg > 0 && empties.some(c => !Number.isFinite(c) || c > rc + 3),
        loose: s.turnNumber >= 3 && hqAg > 0 && empties.some(c => !Number.isFinite(c) || c > rc), used: false,
        remoteIce: remotes.reduce((n, [, sv]) => n + sv.ice.length, 0), centralIce: ['hq', 'rd', 'archives'].reduce((n, id) => n + (s.corp.servers[id]?.ice.length ?? 0), 0),
        rezzedShare: ice.length ? ice.filter(i => i.isRezzed).length / ice.length : NaN });
    }
  }
  step(b: GameState, s: GameState) {
    if (s.activeRun && !b.activeRun) {
      const id = s.activeRun.server;
      this.runs[cls(id)] = (this.runs[cls(id)] ?? 0) + 1;
      if (id.startsWith('remote')) {
        const root = b.corp.servers[id]?.root ?? [];
        if (root.some(c => isAgenda(c) || (c.advancementCounters ?? 0) > 0)) this.remoteLive++;
        if (root.some(isAgenda)) this.remoteLiveAgenda++;
      }
    }
    const dr = s.runner.score - b.runner.score;
    if (dr > 0) {
      const run = b.activeRun ?? s.activeRun;
      const src = run ? cls(run.server) : 'other';
      this.pts[src] = (this.pts[src] ?? 0) + dr;
      if (src === 'remote') this.remoteStolen += s.runner.scoreArea.filter(isAgenda).length - b.runner.scoreArea.filter(isAgenda).length;
    }
    const dc = s.corp.score - b.corp.score;
    if (dc > 0) this.corpScores.push([s.turnNumber, dc]);
    const remAg = (x: GameState) => new Set(Object.entries(x.corp.servers).filter(([id]) => id.startsWith('remote')).flatMap(([, sv]) => sv.root.filter(isAgenda).map(c => c.instanceId)));
    const before = remAg(b);
    const fresh = [...remAg(s)].filter(id => !before.has(id)).length;
    this.remoteAgendaInstalls += fresh;
    const adv = (x: GameState) => Object.values(x.corp.servers).flatMap(sv => sv.root).reduce((n, c) => n + (c.advancementCounters ?? 0), 0);
    if (b.activePlayer === 'corp' && adv(s) > adv(b)) this.advances += adv(s) - adv(b);
    const ct = this.corpTurns.at(-1);
    if (ct && ct.turn === s.turnNumber && b.activePlayer === 'corp' && (fresh > 0 || dc > 0)) ct.used = true;
  }
  row() { return { pts: this.pts, corpScores: this.corpScores, runs: this.runs, remoteLive: this.remoteLive, remoteLiveAgenda: this.remoteLiveAgenda, remoteStolen: this.remoteStolen, turnsCurve: this.turns, corpTurns: this.corpTurns, remoteAgendaInstalls: this.remoteAgendaInstalls, advances: this.advances }; }
}
function playHuman(out: string) {
  for (const file of readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
    const report = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    if (!report.moves?.length || !report.config || report.config.ai !== 'corp') continue;
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    const t = new Track();
    let err: string | null = null;
    try { for (const move of report.moves as GameAction[]) { t.before(s); const b = s; s = executeAction(s, move); t.step(b, s); } } catch (e) { err = String(e).slice(0, 120); }
    appendFileSync(out, JSON.stringify({ arm: 'jeff', game: file, winner: s.winner ?? null, winReason: s.winReason ?? null, turns: s.turnNumber, runnerScore: s.runner.score, corpScore: s.corp.score, err, ...t.row() }) + '\n');
    console.log(file, s.winner, s.winReason, err ?? '');
  }
}
function playAi(arm: string, file: string, k: number, out: string) {
  const report = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  const seed = report.config.seed + 7919 * k;
  const runner = arm === 'label' ? new HeuristicRunnerAI({ planner: false }) : createAgent('runner', 'normal');
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, report.config.corpDeck, report.config.runnerDeck)), { corp: createAgent('corp', 'normal'), runner });
  const t = new Track();
  let n = 0;
  while (n++ < 12000 && !gr.state.winner && gr.state.turnNumber <= 60) {
    t.before(gr.state);
    const b = gr.state;
    if (!gr.step()) break;
    t.step(b, gr.state);
  }
  const s = gr.state;
  appendFileSync(out, JSON.stringify({ arm, game: file, k, seed, winner: s.winner ?? null, winReason: s.winReason ?? null, turns: s.turnNumber, runnerScore: s.runner.score, corpScore: s.corp.score, ...t.row() }) + '\n');
}
const FIXTURES = ["report-101.json", "report-102.json", "report-103.json", "report-105.json", "report-106.json", "report-107.json", "report-33.json", "report-34.json", "report-35.json", "report-36.json", "report-37.json", "report-38.json", "report-39.json", "report-40.json", "report-41.json", "report-42.json", "report-43.json", "report-44.json", "report-45.json", "report-47.json", "report-48.json", "report-49.json", "report-50.json", "report-51.json", "report-52.json", "report-53.json", "report-56.json", "report-92.json", "report-93.json", "report-94.json", "report-99.json"];
if (process.env.SHARD) {
  const [shard, shards] = process.env.SHARD.split('/').map(Number);
  const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
  let j = 0;
  for (const k of [1, 2, 3, 4]) for (const file of FIXTURES) for (const arm of ['beta', 'label']) {
    if (j++ % shards === shard) { for (const clear of Object.values(aiCacheClears)) clear(); playAi(arm, file, k, outFile); }
  }
}
if (!process.env.SHARD) { if (args[0] === 'human') playHuman(args[1]); else playAi(args[1], args[2], Number(args[3]), args[4]); }
