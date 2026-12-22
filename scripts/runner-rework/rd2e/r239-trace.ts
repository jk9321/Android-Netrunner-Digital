/**
 * Tracker R-239 (the R-D coordinator, 2026-12-03 12:47Z): one-board trace of NRDB g3 deal 1183 (Totes Undefeated Leo v
 * Trick Shot Zahya), where the tip 0176074 Runner ran a known Regolith Mining License on remote-2 on T6, T7 and T8 for
 * nothing ('known remote run for nothing'). Measurement only. The game is played on a git tree (TREE, loaded apart, so
 * asking the walk here cannot change its play: RULE-SCRIPT-RULES); each Runner main board of TURNS is asked on this
 * checkout: the pick, every run row, and remote-2's line, end board and parts.
 *   TREE=<dir of a tree's src, from stopper-scan's cache> SEED=1183 TURNS=4,6 npx vite-node scripts/runner-rework/rd2e/r239-trace.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { writeFileSync } from 'node:fs';
import { activePrompt, getCardDefinition, getLegalActions, type GameState } from '../../../src/core';
import { simulate } from '../../../src/ai/promptOutcome';
import { asSide } from '../../../src/ai/pricing';
import { inDecision } from '../../../src/ai/handValues';
import { runLine } from '../../../src/ai/runner/runLine';
import { accessTrash } from '../../../src/ai/accessPrices';
import { corpCardValue } from '../../../src/ai/evaluate';
import { runnerDecisionView } from '../../../src/ai/turnPlanner';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree } from '../facts-trees';
import { createAgent } from '../../../src/ai';

const SEED = Number(process.env.SEED ?? 1183);
const TURNS = (process.env.TURNS ?? '4,6').split(',').map(Number);
const SERVER = process.env.SERVER ?? 'remote-2';
const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x);

function deal() {
  const decks = [...ALL_DECKS, ...NRDB_TEST_DECKS];
  const inPool = (id: string) => ['vp-', 'lib-'].some(p => id.startsWith(p));
  const corp = decks.filter(d => d.side === 'corp' && inPool(d.id));
  const runner = decks.filter(d => d.side === 'runner' && inPool(d.id));
  let pairing = 0;
  for (const c of corp)
    for (const r of runner) {
      pairing++;
      for (let g = 0; g < 3; g++) if (1000 + (pairing - 1) * 10 + g + 1 === SEED) return { c, r };
    }
  throw new Error('no deal');
}

async function main() {
  const t: any = await loadTree('play', process.env.TREE!);
  const { c, r } = deal();
  t.clear();
  const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(SEED, c, r)), { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') });
  console.log(`${SEED}: ${c.name} v ${r.name}`);
  for (let i = 0; i < 6000 && !g.state.winner && g.state.turnNumber <= Math.max(...TURNS); i++) {
    const s: GameState = g.state;
    const main = s.activePlayer === 'runner' && !s.activeRun && !s.pendingPrompts.length && (!s.priority || s.priority.holder === 'runner');
    const board = main && TURNS.includes(s.turnNumber) ? structuredClone(s) : null;
    if (!g.step()) break;
    if (!board) continue;
    const a: any = g.last;
    const root = board.corp.servers[SERVER]?.root ?? [];
    console.log(`\nT${board.turnNumber} clicks ${board.runner.clicks} ${board.runner.credits}cr tags ${board.runner.tags} | ${SERVER} root ${root.map(x => `${x.cardCode}${x.isRezzed ? ' rezzed' : ''}${x.runnerKnows ? ' known' : ''}`).join(', ')} ice ${board.corp.servers[SERVER]?.ice.length} | runsThisTurn ${JSON.stringify(board.runsThisTurn)}`);
    const all = [...Object.values(board.runner.rig).flat(), ...board.runner.grip] as any[];
    const card = all.find(x => x.instanceId === a.cardInstanceId);
    console.log(`  pick ${a.type} ${a.targetServerId ?? ''}${card ? getCardDefinition(card.cardCode)?.title : ''}${a.abilityIndex !== undefined ? ' ability ' + a.abilityIndex : ''}`);
    // The checkout's ranking on this board (a fresh agent: its memory is the engine's marks it reads here)
    {
      const ag: any = createAgent('runner', 'normal');
      ag.remember?.(board);
      const ranked = asSide('runner', () => ag.rankMainActions(board)) as any[];
      const name = (x: any) => {
        const cc = all.find(y => y.instanceId === x.cardInstanceId);
        return `${x.type} ${x.targetServerId ?? ''}${cc ? getCardDefinition(cc.cardCode)?.title : ''}`;
      };
      console.log(`  ranking: ${ranked.slice(0, 8).map(r => `${name(r.action)} ${r2(r.score)}`).join(' | ')}`);
      if (a.type === 'USE_ABILITY') {
        const after: any = simulate(runnerDecisionView(board), a);
        const pr: any = after && activePrompt(after);
        console.log(`  simulate(pick): activeRun ${!!after?.activeRun} prompt ${pr?.kind ?? '-'} options ${JSON.stringify(pr?.options?.map((o: any) => o.id))} clicks ${board.runner.clicks} -> ${after?.runner.clicks}`);
      }
      // The pin board and its twin (the root card's credits raised, so the breach's trash is worth something)
      if (a.type === 'USE_ABILITY' && process.env.SAVE) {
        writeFileSync(process.env.SAVE, JSON.stringify({ seed: SEED, turn: board.turnNumber, action: a, state: board }));
        const twin = structuredClone(board);
        for (const c of twin.corp.servers[SERVER]?.root ?? []) if ((c as any).tokens?.credit !== undefined) (c as any).tokens.credit = Number(process.env.TWIN_CREDITS ?? 12);
        const ag2: any = createAgent('runner', 'normal');
        const r2nd = asSide('runner', () => ag2.rankMainActions(twin)) as any[];
        console.log(`  twin (root credits ${process.env.TWIN_CREDITS ?? 12}): ${r2nd.slice(0, 5).map(r => `${name(r.action)} ${r2(r.score)}`).join(' | ')}`);
      }
      const pick = ag.chooseAction(structuredClone(board));
      console.log(`  checkout pick (planner on): ${name(pick)}`);
    }
    const view = runnerDecisionView(board);
    asSide('runner', () =>
      inDecision(view, 'runner', () => {
        for (const c of view.corp.servers[SERVER]?.root ?? []) {
          const at: any = { pool: view.runner.credits, runOnly: 0, fund: 0, clicks: view.runner.clicks, keptRates: [] };
          console.log(`  ${SERVER} ${getCardDefinition(c.cardCode)?.title}: tokens ${JSON.stringify((c as any).tokens ?? (c as any).counters)} corpCardValue ${r2(corpCardValue(c, view, 'runner', true))} accessTrash ${JSON.stringify(accessTrash(view, c, at))}`);
        }
        const runs = getLegalActions(view, 'runner').filter((x: any) => x.type === 'INITIATE_RUN') as any[];
        for (const x of runs) {
          const l = runLine(view, x.targetServerId);
          console.log(`  row ${x.targetServerId}: worth ${r2(l.worth)} reaches ${l.reaches} first ${l.first}`);
          if (x.targetServerId === SERVER) {
            console.log(`    line ${l.line.map(y => JSON.stringify(y)).join(' > ')}`);
            console.log(`    end ${JSON.stringify(l.end)}`);
            console.log(`    parts ${JSON.stringify(l.parts, (_k, v) => (typeof v === 'number' ? r2(v) : v))}`);
          }
        }
      })
    );
  }
}
main().then(() => process.exit(0), e => (console.error(e), process.exit(1)));
