/**
 * Build 1 (support cards into the Corp search): is a declined support play declined correctly? Two modes.
 *   collect: plays the deals (DEALS, default the depends decks of deals-142) and keeps the Corp main decisions where the
 *     look-ahead played out a support play the order marked (corp/candidates.ts supportPlay) and picked something else:
 *     the board, the pick, the support play and the look-ahead's values for both. At most PER (2) a deal, MAX (10) in all.
 *     OUT=<file> (boards JSON). CARD=<title>: only boards where that card's play was played out and declined, any deck
 *     in DEALS (the board's tagsWorth for 1 tag, the Corp's view, goes in the board).
 *   forward: each board, each of the two actions, SEEDS (4) seeds: the action played, then R&D and the stack shuffled by
 *     the seed (both hidden from the Corp; the same shuffle for both actions, so the pair shares its luck), then fresh
 *     Normal agents play on. Read at the end of the Corp's next turn (points both sides, Corp credits) and at the game's
 *     end (winner, cap 30 turns past the board). BOARDS=<file>, SHARD=k/n over the (board, action, seed) jobs.
 *   npx vite-node scripts/support-gate/forward.ts -- collect|forward
 * Measurement only: reads the agents, changes nothing.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState, createRng, executeAction, findCardAnywhere, shuffleInPlace } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { applyPlanOff } from '../../src/ai/synergy';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { ALL_DECKS } from '../nsg-sample-decks';
import { readArgs } from '../untangle/trees';
import { tagsWorth } from '../../src/ai/evaluate';
import { inDecision } from '../../src/ai/handValues';

readArgs();
applyPlanOff(process.env.PLAN_OFF ?? '');
const mode = process.argv.slice(2).filter(a => a !== '--')[0];
const deckOf = (id: string) => [...STANDARD_POOL_DECKS, ...ALL_DECKS].find(d => d.id === id)!;
const same = (a: GameAction, b: GameAction) => JSON.stringify(a) === JSON.stringify(b);
const show = (s: GameState, a: GameAction) => {
  const id = (a as { cardInstanceId?: string }).cardInstanceId;
  const c = id ? findCardAnywhere(s, id) : undefined;
  return `${a.type}${c ? ' ' + cardDef(c).title : ''}${'targetServerId' in a && a.targetServerId ? ' @' + a.targetServerId : ''}${'asNewRemote' in a && a.asNewRemote ? ' @new' : ''}`;
};
interface Board { deal: string; turn: number; clicks: number; state: GameState; pick: GameAction; support: GameAction; pickValue: number; supportValue: number; pickShow: string; supportShow: string; tag?: number }

if (mode === 'collect') {
  const dealFile = process.env.DEALS ?? 'scripts/support-gate/deals-142.txt';
  const card = process.env.CARD;
  const want = card ? /./ : /^std-(high-speed-rail-3|butts-in-seats|a-kingly-gift|a-perfect-flag|myoshued-leogards) /;
  const deals = readFileSync(dealFile, 'utf8').split('\n').filter(l => want.test(l));
  const [k, n] = (process.env.SHARD ?? '0/1').split('/').map(Number);
  const per = Number(process.env.PER ?? 2), max = Number(process.env.MAX ?? 10);
  const out: Board[] = [];
  const diag = installDiagnostics();
  for (const [i, line] of deals.entries()) {
    if (i % n !== k || out.length >= max) continue;
    const [corp, runner, seed] = line.trim().split(/\s+/);
    let cands: { actions: GameAction[]; values: number[] } | null = null;
    let order: { action: GameAction; support?: boolean }[] | null = null;
    diag.onCandidates = (side, values, actions) => { if (side === 'corp' && !cands) cands = { actions: [...actions], values: [...values] }; };
    diag.onOrder = (_s, ranked) => { if (!order) order = ranked.map(r => ({ action: r.action, support: !!(r as { support?: boolean }).support })); };
    const gr = new GameRunner(createInitialGameState(deckGameSetup(Number(seed), deckOf(corp), deckOf(runner))), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    let got = 0;
    for (let m = 0; m < 6000 && !gr.state.winner && gr.state.turnNumber <= 40 && got < per; m++) {
      const s = gr.state;
      const main = s.activePlayer === 'corp' && !s.activeRun && !activePrompt(s) && !s.priority && s.corp.clicks > 0 && s.turnStep?.kind !== 'corp_turn_start';
      cands = null;
      order = null;
      if (!gr.step()) break;
      const c = cands as { actions: GameAction[]; values: number[] } | null;
      const o = order as { action: GameAction; support?: boolean }[] | null;
      const pick = gr.last;
      if (!main || !c || !o || !pick) continue;
      const named = (a: GameAction) => { const id = (a as { cardInstanceId?: string }).cardInstanceId; const x = id ? findCardAnywhere(s, id) : undefined; return !!x && cardDef(x).title === card; };
      const i2 = c.actions.findIndex(a => (card ? a.type === 'PLAY_OPERATION_OR_EVENT' && named(a) : o.some(r => r.support && same(r.action, a))) && !same(a, pick));
      const pi = c.actions.findIndex(a => same(a, pick));
      if (i2 < 0 || pi < 0) continue;
      out.push({ deal: line.trim(), turn: s.turnNumber, clicks: s.corp.clicks, state: structuredClone(s), pick, support: c.actions[i2], pickValue: c.values[pi], supportValue: c.values[i2], pickShow: show(s, pick), supportShow: show(s, c.actions[i2]), tag: inDecision(s, 'corp', () => tagsWorth(s, 'corp', 1)) });
      got++;
      console.error(`${line.trim()} T${s.turnNumber}/${s.corp.clicks}: pick ${show(s, pick)} ${c.values[pi].toFixed(1)} vs ${show(s, c.actions[i2])} ${c.values[i2].toFixed(1)}; tag ${out[out.length - 1].tag?.toFixed(2)}; runner credits ${s.runner.credits}, tags ${s.runner.tags}`);
    }
  }
  writeFileSync(process.env.OUT ?? '/tmp/fw/boards.json', JSON.stringify(out));
} else if (mode === 'forward') {
  const boards: Board[] = JSON.parse(readFileSync(process.env.BOARDS ?? '/tmp/fw/boards.json', 'utf8'));
  const seeds = Number(process.env.SEEDS ?? 4);
  const [k, n] = (process.env.SHARD ?? '0/1').split('/').map(Number);
  const jobs = boards.flatMap((b, bi) => (['pick', 'support'] as const).flatMap(which => Array.from({ length: seeds }, (_, sd) => ({ bi, which, sd }))));
  for (const [j, job] of jobs.entries()) {
    if (j % n !== k) continue;
    const b = boards[job.bi];
    let s = executeAction(structuredClone(b.state), job.which === 'pick' ? b.pick : b.support);
    s = structuredClone(s);
    const rng = createRng(1000 + job.sd);
    shuffleInPlace(rng, s.corp.rd);
    shuffleInPlace(rng, s.runner.stack);
    const gr = new GameRunner(s, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    let next: { corp: number; runner: number; credits: number } | null = null;
    const nextTurn = b.turn + 1;
    for (let m = 0; m < 6000 && !gr.state.winner && gr.state.turnNumber <= b.turn + 30; m++) {
      if (!next && gr.state.turnNumber > nextTurn) next = { corp: gr.state.corp.score, runner: gr.state.runner.score, credits: gr.state.corp.credits };
      if (!gr.step()) break;
    }
    next ??= { corp: gr.state.corp.score, runner: gr.state.runner.score, credits: gr.state.corp.credits };
    console.log(JSON.stringify({ board: job.bi, which: job.which, seed: job.sd, winner: gr.state.winner ?? null, next }));
  }
}
