/**
 * Trace for R-325 / R-326 (R-D follow-up to the pressure count; measurement only, never merges).
 * R-325 (MODE=unadv): beta Corp vs beta Runner on Jeff's deals; at each Runner main decision whose pick is a run on a
 * remote whose root holds an unadvanced facedown card, record the Runner's agenda odds for that card (remoteAgendaOdds and
 * its parts), the server's ice, the Runner's credits/clicks, and the top of rankMainActions (what else was on offer).
 * R-326 (MODE=adv): beta Corp vs planner-off Runner; at each Runner main decision with an advanced facedown remote card
 * where the planner-off pick is not a run on it, ask a fresh beta Runner on the same state; when beta runs it, record both
 * rankings and the picks.
 *   MODE=unadv|adv CAP=25 npx vite-node scripts/pressure-count/trace.ts
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GameAction, GameState, createInitialGameState } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { asSide } from '../../src/ai/pricing';
import { onePool, rootAgendaBelief, rootAgendaOdds, inBareRemote } from '../../src/ai/hiddenPool';
import { bareLiveThreat, remoteAgendaOdds, trapOdds } from '../../src/ai/runs';

type Ranked = { action: GameAction; score: number }[];
// On CI (ai-script) only ARGS reaches the script: "MODE=adv SEEDS=8 CAP=999" there, env vars locally.
const argv = Object.fromEntries((process.env.ARGS ?? process.argv.slice(2).filter(a => a !== '--').join(' ')).split(/\s+/).filter(x => x.includes('=')).map(x => x.split('=')));
const opt = (k: string, d: string) => process.env[k] ?? argv[k] ?? d;
const mode = opt('MODE', 'unadv');
const CAP = Number(opt('CAP', '25'));
const SEEDS = Number(opt('SEEDS', '1'));
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
let job = 0;
const dir = 'tests/fixtures/human-games';
const deals = readdirSync(dir).filter(x => x.endsWith('.json')).sort().map(f => JSON.parse(readFileSync(join(dir, f), 'utf8'))).filter(r => r.moves?.length && r.config?.ai === 'corp');
const label = (s: GameState, a: GameAction): string => {
  const x = a as { type: string; targetServerId?: string; cardInstanceId?: string };
  const card = x.cardInstanceId ? [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find(c => c.instanceId === x.cardInstanceId) : undefined;
  return `${x.type}${x.targetServerId ? ' ' + x.targetServerId : ''}${card ? ' ' + card.cardCode : ''}`;
};
const rank = (agent: unknown, s: GameState): Ranked => asSide('runner', () => (agent as { rankMainActions(s: GameState): Ranked }).rankMainActions(s));
const mainDecision = (s: GameState) => s.activePlayer === 'runner' && !s.activeRun && !(s.pendingPrompts?.length) && s.runner.clicks > 0;
const roots = (s: GameState, adv: boolean) => Object.values(s.corp.servers).filter(v => v.isRemote && v.root.some(c => hiddenFromRunner(c) && ((c.advancementCounters ?? 0) > 0) === adv));
const odds = (s: GameState, id: string) => asSide('runner', () => {
  const server = s.corp.servers[id];
  const p = onePool(s, 'runner');
  return server.root.filter(hiddenFromRunner).map(c => ({
    adv: c.advancementCounters ?? 0, ice: server.ice.length, rezzedIce: server.ice.filter(i => i.isRezzed).length,
    priced: +remoteAgendaOdds(s, server, c, (c.advancementCounters ?? 0) > 0 ? trapOdds(s) : 0).toFixed(3),
    pool: +rootAgendaOdds(s, p, c).toFixed(3), belief: +rootAgendaBelief(s, p, c).toFixed(3), bare: inBareRemote(s, c), liveThreat: bareLiveThreat(s, p),
  }));
});
const out: unknown[] = [];
const tally = { decisions: 0, hits: 0 };
outer: for (let k = 0; k < SEEDS; k++) for (const r of deals) {
  if (job++ % shards !== shard) continue;
  const seed = r.config.seed + 104729 * (k + 1);
  const runner = mode === 'adv' ? new HeuristicRunnerAI({ planner: false }) : createAgent('runner', 'normal');
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, r.config.corpDeck, r.config.runnerDeck)), { corp: createAgent('corp', 'normal'), runner });
  for (let steps = 0; steps < 6000 && gr.state.turnNumber <= 80; steps++) {
    const s = gr.state;
    if (mainDecision(s)) {
      if (mode === 'unadv' && roots(s, false).length) {
        tally.decisions++;
        const before = structuredClone(s);
        if (!gr.step()) break;
        const a = gr.last as { type: string; targetServerId?: string } | null;
        if (a?.type === 'INITIATE_RUN' && a.targetServerId && roots(before, false).some(v => v.id === a.targetServerId)) {
          tally.hits++;
          const ranked = rank(createAgent('runner', 'normal'), before).slice(0, 6).map(x => ({ a: label(before, x.action), score: +x.score.toFixed(2) }));
          out.push({ seed, turn: before.turnNumber, clicks: before.runner.clicks, credits: before.runner.credits, corpCredits: before.corp.credits, pick: label(before, a as GameAction), odds: odds(before, a.targetServerId), ranked });
          process.stderr.write('ROW ' + JSON.stringify(out[out.length - 1]) + '\n');
          if (out.length >= CAP) break outer;
        }
        continue;
      }
      if (mode === 'adv' && roots(s, true).length) {
        tally.decisions++;
        const before = structuredClone(s);
        if (!gr.step()) break;
        const a = gr.last as { type: string; targetServerId?: string } | null;
        const targets = roots(before, true).map(v => v.id);
        if (!(a?.type === 'INITIATE_RUN' && a.targetServerId && targets.includes(a.targetServerId))) {
          const beta = createAgent('runner', 'normal');
          const b = asSide('runner', () => beta.chooseAction(structuredClone(before))) as { type: string; targetServerId?: string };
          if (b.type === 'INITIATE_RUN' && b.targetServerId && targets.includes(b.targetServerId)) {
            tally.hits++;
            const full = rank(new HeuristicRunnerAI({ planner: false }), structuredClone(before));
            const at = full.findIndex(x => (x.action as { type: string; targetServerId?: string }).type === 'INITIATE_RUN' && (x.action as { targetServerId?: string }).targetServerId === b.targetServerId);
            const top = (ag: unknown) => rank(ag, structuredClone(before)).slice(0, 6).map(x => ({ a: label(before, x.action), score: +x.score.toFixed(2) }));
            out.push({ seed, turn: before.turnNumber, clicks: before.runner.clicks, credits: before.runner.credits, corpCredits: before.corp.credits, noplanPick: label(before, a as GameAction), betaPick: label(before, b as GameAction), trap: +asSide('runner', () => trapOdds(before)).toFixed(3), odds: odds(before, b.targetServerId), runRank: at, runScore: at >= 0 ? +full[at].score.toFixed(2) : null, topScore: full.length ? +full[0].score.toFixed(2) : null, noplanRanked: top(new HeuristicRunnerAI({ planner: false })), betaRanked: top(createAgent('runner', 'normal')) });
            process.stderr.write('ROW ' + JSON.stringify(out[out.length - 1]) + '\n');
          if (out.length >= CAP) break outer;
          }
        }
        continue;
      }
    }
    if (!gr.step()) break;
  }
}
console.log(JSON.stringify({ mode, tally, rows: out }));
if (process.env.OUT_DIR) {
  mkdirSync(process.env.OUT_DIR, { recursive: true });
  writeFileSync(join(process.env.OUT_DIR, `trace-${mode}-${shard}.json`), JSON.stringify({ mode, tally, rows: out }));
}
