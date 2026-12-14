/**
 * K3 count (plan.iceCounters; brief netrunner-ai/agenda-ice-1214/k3-brief.md rev 1 "Count", rulings M9 and S5): the 128
 * agenda-ice deals (deals.txt, the same as scripts/hq-exposure), each played by the normal agents, with per-game tallies of
 * advancement counters put on ice and by what, Tree Line's HQ ability windows and uses, and decision time per side.
 * Run once as is and once with PLAN_OFF=iceCounters; pair by seed.
 *
 *   SHARD=k/n [SHADOW=1] npx vite-node scripts/ice-counters/count.ts
 *
 * SHADOW=1 (a third run; the shadow agents share the value caches, so its games are not the timing arms): at every Corp
 * decision (main phase or a Corp prompt) a second Corp agent decides the same state with plan.iceCounters flipped; at
 * every Runner main-phase decision a second Runner agent decides it with iceCounters taken off sideOff.runner (the
 * Runner's imagined Corp on the new prices: what changes when the switch folds). Prints one JSON line per game.
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, actingSide, cardDef, createInitialGameState, findCardAnywhere } from '../../src/core';
import { isAdvanceable } from '../../src/core/engine/helpers';
import { isTrap } from '../../src/ai/runs';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner, createAgent } from '../../src/ai';
import { installDiagnostics, unsunk } from '../../src/ai/diagnostics';
import { applyPlanOff, sideOff, tuning } from '../../src/ai/synergy';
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

const TREE_LINE = '34059';
const title = (c: CardInstance) => cardDef(c).title;
const iceCounters = (s: GameState) => {
  const m = new Map<string, number>();
  for (const v of Object.values(s.corp.servers)) for (const c of v.ice) m.set(c.instanceId, c.advancementCounters);
  return m;
};
const mainSide = (s: GameState, side: 'corp' | 'runner') =>
  actingSide(s) === side && s.activePlayer === side && s.pendingPrompts.length === 0 && !s.activeRun && s[side].clicks > 0 && !(s.priority && s.priority.holder !== s.activePlayer);
const corpAsks = (s: GameState) => actingSide(s) === 'corp' && (mainSide(s, 'corp') || s.pendingPrompts[0]?.side === 'corp');
const bump = (m: Record<string, number>, k: string, n = 1) => (m[k] = (m[k] ?? 0) + n);
const same = (a: GameAction | null, b: GameAction) => JSON.stringify(a) === JSON.stringify(b);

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
  const shadowCorp = shadowOn ? createAgent('corp', 'normal') : null;
  const shadowRunner = shadowOn ? createAgent('runner', 'normal') : null;
  const g = {
    seed, corp: corpId, runner: runnerId, winner: null as string | null, turns: 0, corpScores: 0, runnerSteals: 0,
    // Counters that arrived on ice, by card and by what put them there (ADVANCE, an ability, a prompt's source card, other)
    placedByIce: {} as Record<string, number>, placedBySource: {} as Record<string, number>,
    // Tracker R-327: counters an ice's own placement (Syailendra, Akhet) puts on a root card, and how many of those land on a
    // trap in the server under a run, before its access (the Runner's placedBeforeAccess misses them)
    rootPlacedByIce: {} as Record<string, number>, rootTrapBeforeAccess: 0,
    advanceLegal: {} as Record<string, number>, advanced: {} as Record<string, number>,
    // Tree Line's HQ ability: windows (legal on a Corp main decision), uses, and each window's installed ice that a counter can help
    treeWindows: 0, treeUses: 0, treeWindowTargets: [] as string[][],
    iceCountersAtEnd: 0,
    corpDecisions: 0, corpChanged: 0, corpChangedKinds: {} as Record<string, number>,
    runnerDecisions: 0, runnerChanged: 0, runnerChangedKinds: {} as Record<string, number>,
    time: {} as object, error: undefined as string | undefined,
  };
  try {
    for (let n = 0; n < 9000 && gr.state.turnNumber <= 45 && !gr.state.winner; n++) {
      const before = gr.state;
      let corpPick: GameAction | null = null;
      let runnerPick: GameAction | null = null;
      if (shadowCorp && corpAsks(before)) {
        const was = tuning.plan;
        tuning.plan = { ...was, iceCounters: !was.iceCounters };
        try {
          corpPick = unsunk(() => shadowCorp.chooseAction(structuredClone(before)));
        } finally {
          tuning.plan = was;
        }
      }
      if (shadowRunner && mainSide(before, 'runner')) {
        const was = [...sideOff.runner];
        sideOff.runner = was.filter(k => k !== 'iceCounters');
        try {
          runnerPick = unsunk(() => shadowRunner.chooseAction(structuredClone(before)));
        } finally {
          sideOff.runner = was;
        }
      }
      if (!gr.step()) break;
      const after = gr.state;
      const act = gr.last as (GameAction & { cardInstanceId?: string; promptId?: string }) | null;
      if (act && corpPick) {
        g.corpDecisions++;
        if (!same(corpPick, act)) {
          g.corpChanged++;
          bump(g.corpChangedKinds, `${act.type}->${corpPick.type}`);
        }
      }
      if (act && runnerPick) {
        g.runnerDecisions++;
        if (!same(runnerPick, act)) {
          g.runnerChanged++;
          bump(g.runnerChangedKinds, `${act.type}->${runnerPick.type}`);
        }
      }
      // Counters that arrived on ice this step
      const was = iceCounters(before);
      const source = !act
        ? 'other'
        : act.type === 'ADVANCE_CARD'
          ? 'ADVANCE'
          : act.type === 'USE_ABILITY' && act.cardInstanceId
            ? `ability ${title(findCardAnywhere(before, act.cardInstanceId)!)}`
            : act.type === 'RESOLVE_PROMPT'
              ? `prompt ${(() => {
                  const p = before.pendingPrompts.find(q => q.id === act.promptId);
                  const src = p?.source?.instanceId ? findCardAnywhere(before, p.source.instanceId) : undefined;
                  return src ? title(src) : p?.source?.cardCode ?? '?';
                })()}`
              : act.type === 'PLAY_OPERATION_OR_EVENT' && act.cardInstanceId
                ? `play ${title(findCardAnywhere(before, act.cardInstanceId)!)}`
                : act.type;
      for (const v of Object.values(after.corp.servers))
        for (const c of v.ice) {
          const up = c.advancementCounters - (was.get(c.instanceId) ?? c.advancementCounters);
          if (up > 0) {
            bump(g.placedByIce, title(c), up);
            bump(g.placedBySource, source, up);
          }
        }
      if (/Syailendra|Akhet/.test(source)) {
        for (const v of Object.values(after.corp.servers))
          for (const c of v.root) {
            const prior = Object.values(before.corp.servers).flatMap(x => x.root).find(x => x.instanceId === c.instanceId);
            const up = c.advancementCounters - (prior?.advancementCounters ?? c.advancementCounters);
            if (up <= 0) continue;
            bump(g.rootPlacedByIce, `${source} -> ${title(c)}`, up);
            if (before.activeRun?.server === v.id && isTrap(c.cardCode)) g.rootTrapBeforeAccess += up;
          }
      }
      if (act?.type === 'ADVANCE_CARD' && act.cardInstanceId) {
        const c = findCardAnywhere(before, act.cardInstanceId);
        if (c && cardDef(c).type_code === 'ice') bump(g.advanced, title(c));
      }
      if (mainSide(before, 'corp')) {
        for (const v of Object.values(before.corp.servers)) for (const c of v.ice) if (c.isRezzed && isAdvanceable(c) && before.corp.credits > 0) bump(g.advanceLegal, title(c));
        const tree = before.corp.hq.find(c => c.cardCode === TREE_LINE);
        if (tree && before.corp.credits >= 1 && Object.values(before.corp.servers).some(v => v.ice.length)) {
          g.treeWindows++;
          g.treeWindowTargets.push(Object.values(before.corp.servers).flatMap(v => v.ice.filter(c => isAdvanceable(c)).map(c => `${v.id}:${title(c)}@${c.advancementCounters}${c.isRezzed ? '' : '(u)'}`)));
        }
        if (act?.type === 'USE_ABILITY' && act.cardInstanceId && findCardAnywhere(before, act.cardInstanceId)?.cardCode === TREE_LINE) g.treeUses++;
      }
      if (after.corp.scoreArea.length > before.corp.scoreArea.length) g.corpScores++;
      if (after.runner.scoreArea.length > before.runner.scoreArea.length) g.runnerSteals++;
    }
  } catch (e) {
    g.error = String(e);
  }
  g.winner = gr.state.winner ?? null;
  g.turns = gr.state.turnNumber;
  g.iceCountersAtEnd = [...iceCounters(gr.state).values()].reduce((a, b) => a + b, 0);
  g.time = timing.read();
  console.log(JSON.stringify(g));
}
