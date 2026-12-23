/**
 * Hoarding check (measurement only): does the normal Runner make a Corp that keeps its agendas in HQ lose? Each deal is
 * played three times against the normal Runner: by the normal Corp, by one that installs no agenda on about half its
 * turns (by seed and turn), and by one that never does. A line that scores the same turn is always allowed: that isn't
 * holding. One JSON line a game.
 *
 *   SHARD=0/256 ARGS="games=1320 base=12200000 arms=0,0.5,1" bun scripts/judge-check/hoard.ts
 */
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, isLegalAction } from '../../src/core';
import { createAgent } from '../../src/ai';
import { SIMPLE, SimpleCorpAI } from '../../src/ai/simpleCorp';
import { scoreNowPlan } from '../../src/ai/winNow';
import { GameRunner } from '../../src/ai/playout';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { deckGameSetup } from '../../src/data/decks';
import { CORPS, RUNNERS } from './lib';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: number) => Number(ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\d+)`))?.[1] ?? d);
const GAMES = arg('games', 4), BASE = arg('base', 12200000);
const ARMS = (ARGS.match(/arms=(\S+)/)?.[1] ?? '0,0.5,1').split(',').map(Number);

const sink = installDiagnostics();
let got: { values: number[]; actions: GameAction[] } | null = null;
sink.onCandidates = (side, values, actions) => {
  if (side === 'corp' && !sink.replying) got = { values: [...values], actions: [...actions] };
};
const isAg = (c: { cardCode: string }) => cardDef(c as never).type_code === 'agenda';
const pts = (s: GameState) => s.runner.scoreArea.reduce((n, c) => n + (cardDef(c).agenda_points ?? 0), 0);
const agendaIn = (s: GameState, a: GameAction) => a.type === 'INSTALL_CARD' && s.corp.hq.some(c => c.instanceId === a.cardInstanceId && isAg(c));
const roll = (seed: number, turn: number) => {
  let x = Math.imul(seed ^ 0x51ed270b, 0x85ebca6b) ^ Math.imul(turn + 1, 0xc2b2ae35);
  x ^= x >>> 15; x = Math.imul(x, 0x2c1b3c6d); x ^= x >>> 12; x = Math.imul(x, 0x297a2d39); x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
};

/** The normal Corp, holding its agendas on a share of its turns. */
function holder(seed: number, share: number) {
  const corp = new SimpleCorpAI();
  const ask = corp.chooseAction.bind(corp);
  const count = { held: 0, stuck: 0 };
  corp.chooseAction = (s: GameState) => {
    got = null;
    const pick = ask(s);
    if (!agendaIn(s, pick) || activePrompt(s) || roll(seed, s.turnNumber) >= share || scoreNowPlan(s)) return pick;
    count.held++;
    // The look-ahead's best other option; none: asked again without the step that installs agendas
    const seen = got as { values: number[]; actions: GameAction[] } | null;
    const rest = (seen?.actions ?? []).map((a, i) => ({ a, v: seen!.values[i] })).filter(x => !agendaIn(s, x.a) && isLegalAction(s, x.a)).sort((x, y) => y.v - x.v);
    if (rest.length) return rest[0].a;
    const steps = SIMPLE.steps;
    SIMPLE.steps = steps.filter(x => x !== 'window');
    try {
      const again = new SimpleCorpAI().chooseAction(s);
      if (!agendaIn(s, again)) return again;
    } finally {
      SIMPLE.steps = steps;
    }
    count.stuck++;
    return { type: 'GAIN_CREDIT', player: 'corp' } as GameAction;
  };
  return { corp, count };
}

for (let q = 0; q < GAMES; q++) {
  if (q % shards !== shard) continue;
  const seed = BASE + q;
  const c = CORPS[q % CORPS.length], r = RUNNERS[(q * 7 + Math.floor(q / CORPS.length)) % RUNNERS.length];
  for (const share of ARMS) {
    const t0 = performance.now();
    const { corp, count } = share ? holder(seed, share) : { corp: new SimpleCorpAI(), count: { held: 0, stuck: 0 } };
    const g = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, c as never, r as never)), stops: { corp: 'ai', runner: 'ai' } }, { corp, runner: createAgent('runner', 'normal') });
    let agTurns = 0, turns = 0, installs = 0, last = -1;
    const runs: Record<string, number> = {}, stolen: Record<string, number> = {}, heldRuns = [0, 0, 0, 0, 0, 0]; // Runner turns and HQ runs by HQ agendas 0, 1, 2+
    const kind = (s: GameState, id: string) => (s.corp.servers[id]?.isRemote ? 'remote' : id);
    let bucket = 0;
    for (let i = 0; i < 20000 && !g.state.winner; i++) {
      const s = g.state;
      if (!g.step()) break;
      const n = g.state;
      const a = g.last as GameAction;
      if (n.activePlayer === 'runner' && s.activePlayer === 'corp') { bucket = Math.min(2, n.corp.hq.filter(isAg).length); heldRuns[bucket]++; }
      if (s.activePlayer === 'corp' && s.turnNumber !== last && !s.turnStep && s.corp.clicks === s.corp.maxClicks && !s.pendingPrompts.length) { last = s.turnNumber; turns++; agTurns += s.corp.hq.filter(isAg).length; }
      if (a.player === 'corp' && agendaIn(s, a)) installs++;
      if (!s.activeRun && n.activeRun) { const k = kind(n, n.activeRun.server); runs[k] = (runs[k] ?? 0) + 1; if (k === 'hq') heldRuns[3 + bucket]++; }
      const d = pts(n) - pts(s);
      if (d > 0) { const k = s.activeRun ? kind(s, s.activeRun.server) : 'other'; stolen[k] = (stolen[k] ?? 0) + d; }
    }
    const e = g.state;
    console.log(JSON.stringify({ seed, corp: c.name, runner: r.name, share, winner: e.winner, why: e.winReason, cs: e.corp.score, rs: e.runner.score, turns, agTurns, installs, held: count.held, stuck: count.stuck, runs, stolen, heldRuns, ms: Math.round(performance.now() - t0) }));
  }
}
