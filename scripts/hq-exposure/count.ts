/**
 * HQ-exposure count (plan.hqExposure; brief netrunner-ai/hq-exposure/brief.md section 9): the agenda-ice deals
 * (deals.txt: corp deck, runner deck, seed), each played by the normal agents, with per-game readings of where agendas
 * sit and where they are stolen. Run once as is and once with PLAN_OFF=hqExposure; pair by seed.
 *
 *   SHARD=k/n [SHADOW=1] npx vite-node scripts/hq-exposure/count.ts [-- shadow]
 *
 * SHADOW=1: at every Corp main-phase decision a second Corp agent decides the same state with plan.hqExposure flipped;
 * the game prints how many picks differ (the fire count: decisions changed a game). Its asks are not tallied.
 * Prints one JSON line per game on stdout.
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, actingSide, cardDef, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner, createAgent } from '../../src/ai';
import { installDiagnostics, unsunk } from '../../src/ai/diagnostics';
import { applyPlanOff, tuning } from '../../src/ai/synergy';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { ALL_DECKS } from '../nsg-sample-decks';
import { agentClock } from '../agent-time';

applyPlanOff(process.env.PLAN_OFF ?? '');
(await import('../reply-env')).applyReplyEnv();
const diag = installDiagnostics();
const clock = agentClock(diag);
const deckOf = (id: string) => [...STANDARD_POOL_DECKS, ...ALL_DECKS].find(d => d.id === id);
const deals = readFileSync(new URL('./deals.txt', import.meta.url), 'utf8').trim().split('\n').map(l => l.trim().split(/\s+/));
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const shadowOn = process.env.SHADOW === '1' || process.argv.includes('shadow');

const isAgenda = (c: { cardCode: string }) => cardDef(c as never).type_code === 'agenda';
const hqPoints = (s: GameState) => s.corp.hq.filter(isAgenda).reduce((n, c) => n + (cardDef(c).agenda_points ?? 0), 0);
const zoneOf = (server: string | undefined) => (!server ? 'none' : server === 'hq' || server === 'rd' || server === 'archives' ? server : 'remote');
const mainCorp = (s: GameState) =>
  actingSide(s) === 'corp' && s.activePlayer === 'corp' && s.pendingPrompts.length === 0 && !s.activeRun && s.corp.clicks > 0 && !(s.priority && s.priority.holder !== s.activePlayer);

for (let i = 0; i < deals.length; i++) {
  if (i % shards !== shard) continue;
  const [corpId, runnerId, seedText] = deals[i];
  const corpDeck = deckOf(corpId);
  const runnerDeck = deckOf(runnerId);
  if (!corpDeck || !runnerDeck) {
    console.error(`deal ${i}: deck not found (${corpId} / ${runnerId})`);
    continue;
  }
  const seed = Number(seedText);
  const timing = clock.game();
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, corpDeck, runnerDeck)), { corp: timing.timed('corp', createAgent('corp', 'normal')), runner: timing.timed('runner', createAgent('runner', 'normal')) });
  const shadow = shadowOn ? createAgent('corp', 'normal') : null;
  const reply0 = { ...diag.reply };
  const g = {
    seed, corp: corpId, runner: runnerId, winner: null as string | null, turns: 0,
    corpTurnEnds: 0, hqPointsAtTurnEnd: 0, turnEndsWithHqAgenda: 0,
    steals: { hq: 0, rd: 0, archives: 0, remote: 0, none: 0 } as Record<string, number>, corpScores: 0,
    agendaInstalls: 0, hqIceInstalls: 0, hqTollRezzes: 0,
    // Cards moved from R&D to HQ: by the Corp's draw click, by the turn-start draw (rule 5.6.1e), by any other effect
    // (operations, abilities, prompts such as Piranhas)
    draws: { click: 0, turnStart: 0, effect: 0 },
    shadowDecisions: 0, shadowChanged: 0, changedKinds: {} as Record<string, number>,
    replyHqAgendaTurns: 0, replyHqAgendaRuns: 0, time: {} as object, error: undefined as string | undefined,
  };
  try {
    for (let n = 0; n < 9000 && gr.state.turnNumber <= 45 && !gr.state.winner; n++) {
      const before = gr.state;
      let shadowPick: GameAction | null = null;
      if (shadow && mainCorp(before)) {
        const was = tuning.plan;
        tuning.plan = { ...was, hqExposure: !was.hqExposure };
        try {
          shadowPick = unsunk(() => shadow.chooseAction(structuredClone(before)));
        } finally {
          tuning.plan = was;
        }
      }
      if (!gr.step()) break;
      const after = gr.state;
      const act = gr.last as (GameAction & { cardInstanceId?: string; targetServerId?: string; player?: string }) | null;
      if (shadowPick && act) {
        g.shadowDecisions++;
        if (JSON.stringify(shadowPick) !== JSON.stringify(act)) {
          g.shadowChanged++;
          const kind = `${act.type}->${shadowPick.type}`;
          g.changedKinds[kind] = (g.changedKinds[kind] ?? 0) + 1;
        }
      }
      if (before.activePlayer === 'corp' && after.activePlayer === 'runner') {
        g.corpTurnEnds++;
        g.hqPointsAtTurnEnd += hqPoints(after);
        if (after.corp.hq.some(isAgenda)) g.turnEndsWithHqAgenda++;
      }
      const inRd = new Set(before.corp.rd.map(c => c.instanceId));
      const wasInHq = new Set(before.corp.hq.map(c => c.instanceId));
      const drawn = after.corp.hq.filter(c => !wasInHq.has(c.instanceId) && inRd.has(c.instanceId)).length;
      if (drawn > 0) {
        // The engine logs the turn-start draw as it makes it (turn.ts mandatoryDraw)
        const turnStart = Math.min(drawn, after.log.slice(before.log.length).filter(e => e.message.includes('(Mandatory Draw)')).length);
        const click = act?.type === 'DRAW_CARD' && act.player === 'corp' ? drawn - turnStart : 0;
        g.draws.turnStart += turnStart;
        g.draws.click += click;
        g.draws.effect += drawn - turnStart - click;
      }
      const stolen = after.runner.scoreArea.length - before.runner.scoreArea.length;
      if (stolen > 0) g.steals[zoneOf(before.activeRun?.server ?? after.activeRun?.server)] += stolen;
      if (after.corp.scoreArea.length > before.corp.scoreArea.length) g.corpScores++;
      if (act?.type === 'INSTALL_CARD' && act.cardInstanceId) {
        const card = before.corp.hq.find(c => c.instanceId === act.cardInstanceId);
        if (card && isAgenda(card)) g.agendaInstalls++;
        if (card && cardDef(card).type_code === 'ice' && act.targetServerId === 'hq') g.hqIceInstalls++;
      }
      if (act?.type === 'REZ_CARD' && before.activeRun?.server === 'hq') g.hqTollRezzes++;
    }
  } catch (e) {
    g.error = String(e);
  }
  g.winner = gr.state.winner ?? null;
  g.turns = gr.state.turnNumber;
  g.time = timing.read();
  g.replyHqAgendaTurns = diag.reply.hqAgendaTurns - reply0.hqAgendaTurns;
  g.replyHqAgendaRuns = diag.reply.hqAgendaRuns - reply0.hqAgendaRuns;
  console.log(JSON.stringify(g));
}
