/* Scratch (window count 12-16): per-Corp-turn records for Jeff's saved games (replayed) or AI v AI on their decks.
 *   npx vite-node scripts/win1216/games.ts -- fixtures
 *   npx vite-node scripts/win1216/games.ts -- selfplay <file> <off>
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { type GameAction, type GameState, createInitialGameState, executeAction } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { record, type TurnRec } from './win';

const CLICK = ['GAIN_CREDIT', 'DRAW_CARD', 'INSTALL_CARD', 'ADVANCE_CARD', 'PLAY_OPERATION_OR_EVENT', 'USE_ABILITY', 'PURGE_VIRUS', 'TRASH_RESOURCE'];
class Obs {
  recs: TurnRec[] = [];
  ends: TurnRec[] = [];
  runSpend: Record<number, number> = {};
  econ: Record<number, { gain: number; run: number; other: number; runs: number; creditClicks: number }> = {};
  lastTurn = -1;
  step(prev: GameState, a: GameAction, next: GameState) {
    if (prev.activePlayer === 'corp' && a.player === 'corp' && CLICK.includes(a.type) && prev.turnNumber !== this.lastTurn && prev.phase !== 'corp_draw') {
      this.lastTurn = prev.turnNumber;
      this.recs.push(record(prev));
    }
    if (prev.activePlayer === 'corp' && next.activePlayer === 'runner') this.ends.push(record(next));
    if (prev.activePlayer === 'runner' && (prev.activeRun || next.activeRun) && next.runner.credits < prev.runner.credits)
      this.runSpend[prev.turnNumber] = (this.runSpend[prev.turnNumber] ?? 0) + prev.runner.credits - next.runner.credits;
    if (prev.activePlayer === 'runner') {
      const e = (this.econ[prev.turnNumber] ??= { gain: 0, run: 0, other: 0, runs: 0, creditClicks: 0 });
      const d = next.runner.credits - prev.runner.credits;
      if (d > 0) e.gain += d; else if (d < 0) { if (prev.activeRun || next.activeRun) e.run -= d; else e.other -= d; }
      if (a.type === 'INITIATE_RUN') e.runs++;
      if (a.player === 'runner' && a.type === 'GAIN_CREDIT') e.creditClicks++;
    }
  }
}
const dir = 'tests/fixtures/human-games';
const outDir = process.env.OUT ?? '/tmp/win1216';
mkdirSync(outDir, { recursive: true });
const [mode, file, offArg] = process.argv.slice(2).filter(a => a !== '--');
if (mode === 'fixtures') {
  const out = [];
  for (const f of readdirSync(dir).filter(f => /^report-\d+\.json$/.test(f))) {
    const r = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
    const o = new Obs();
    let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    if (r.startStops) s = { ...s, stops: r.startStops };
    let ok = true;
    for (const m of r.moves as GameAction[]) {
      try { const n = executeAction(s, m); o.step(s, m, n); s = n; } catch { ok = false; break; }
    }
    out.push({ label: f, source: r.config.ai === 'corp' ? 'aiCorp_v_jeffRunner' : 'jeffCorp_v_aiRunner', difficulty: r.config.difficulty, corp: r.config.corpDeck.id, runner: r.config.runnerDeck.id, seed: r.config.seed, winner: s.winner, ok, recs: o.recs, ends: o.ends, runSpend: o.runSpend, econ: o.econ });
    console.log(f, r.config.ai, s.winner, ok ? '' : 'REPLAY BROKE', o.recs.length);
  }
  writeFileSync(`${outDir}/fixtures.json`, JSON.stringify(out));
} else if (mode === 'std') {
  // 1x Corp on a teacher deal: <seed> <corp id> <runner id> <runnerPlanner 0|1>
  const { STANDARD_POOL_DECKS } = await import('../../src/data/testDecks/standardPool');
  const { HeuristicRunnerAI } = await import('../../src/ai/runnerAI');
  const { HeuristicCorpAI } = await import('../../src/ai/corpAI');
  const [, seedArg, cId, rId, planner] = process.argv.slice(2).filter(a => a !== '--');
  const seed = Number(seedArg);
  const c = STANDARD_POOL_DECKS.find(d => d.id === cId)!, rr = STANDARD_POOL_DECKS.find(d => d.id === rId)!;
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, c, rr)), { corp: new HeuristicCorpAI(), runner: new HeuristicRunnerAI({ planner: planner === '1' }) });
  const o = new Obs();
  let steps = 0;
  while (steps < 6000 && gr.state.turnNumber <= 45) { const prev = gr.state; if (!gr.step()) break; o.step(prev, gr.last!, gr.state); steps++; }
  const g = { label: `${seed}`, source: 'aiCorp1x_std_v_aiRunner', runnerPlanner: planner === '1', corp: cId, runner: rId, seed, winner: gr.state.winner, ok: true, recs: o.recs, ends: o.ends, runSpend: o.runSpend, econ: o.econ };
  mkdirSync(`${outDir}/std`, { recursive: true });
  writeFileSync(`${outDir}/std/${seed}.json`, JSON.stringify(g));
  console.log(seed, g.winner, gr.state.turnNumber);
} else {
  const one = (file: string, offArg: string | undefined) => {
    const r = JSON.parse(readFileSync(`${dir}/${file}`, 'utf8'));
    const off = Number(offArg ?? 0);
    const seed = (r.config.seed + off * 7919) >>> 0;
    const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, r.config.corpDeck, r.config.runnerDeck)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    const o = new Obs();
    const t0 = Date.now();
    let steps = 0;
    while (steps < 5000 && gr.state.turnNumber <= 45) {
      const prev = gr.state;
      if (!gr.step()) break;
      o.step(prev, gr.last!, gr.state);
      steps++;
    }
    const g = { label: `${file}#${off}`, source: 'aiCorp_v_aiRunner', corp: r.config.corpDeck.id, runner: r.config.runnerDeck.id, seed, winner: gr.state.winner, ok: true, recs: o.recs, ends: o.ends, runSpend: o.runSpend, econ: o.econ, secs: (Date.now() - t0) / 1000 };
    mkdirSync(`${outDir}/sp`, { recursive: true });
    if (mode === 'ci') console.log(JSON.stringify(g)); else writeFileSync(`${outDir}/sp/${file}-${off}.json`, JSON.stringify(g));
    console.log(file, off, g.winner, 'T', gr.state.turnNumber, g.secs.toFixed(0) + 's');

  };
  if (mode === 'ci') {
    const files = readdirSync(dir).filter(f => /^report-\d+\.json$/.test(f)).filter(f => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')).config?.ai === 'runner').sort();
    const jobs = files.flatMap(f => [0, 1, 2].map(o => [f, String(o)] as const));
    const [k, n] = (process.env.SHARD ?? '0/1').split('/').map(Number);
    jobs.forEach(([f, o], i) => { if (i % n === k) one(f, o); });
  } else one(file, offArg);
}
