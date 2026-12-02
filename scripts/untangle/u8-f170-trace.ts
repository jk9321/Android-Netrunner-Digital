/**
 * Untangle U8, tracker F170 (Corp coordinator's ask after step 0): on an Anoetic Void prompt where runLoss is 0 (runAnswer
 * stands aside), which term of the fallback's one-step score (prompts.ts scoredAnswer: scoreAnswer = scoreOutcome after
 * followChain, plus freeRezSaving) makes "yes" beat "no". Scripts only: the patched copy of u8-lib.ts (hooks only).
 *
 * Replays a deal (u8-count.ts's pools) with the checkout's src to the step named, then asks the copy's fresh Normal Corp
 * on a copy of the state (as u8-count.ts does); at the top-level Anoetic Void answer, inside the same decision context,
 * each answer is scored again with the parts kept: the chain's stop and end board, evaluate's terms on that board (the
 * Corp's sideStrength parts less the Runner's), the hand term (score less evaluate), and freeRezSaving.
 *
 *   ARGS="POOL=stopper DEAL=8149 STEP=22" npx vite-node scripts/untangle/u8-f170-trace.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CardInstance, GameAction, GameState, createInitialGameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { Agent } from '../../src/ai/agent';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { U8_DECKS, stopperDeals } from './u8-decks';
import { AV_MSG, loadTree, makeTree } from './u8-lib';

for (const kv of (process.env.ARGS ?? '').split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const POOL = process.env.POOL ?? 'stopper';
const DEAL = Number(process.env.DEAL ?? 8149);
const STEP = Number(process.env.STEP ?? 22);
const r2 = (x: number) => Math.round(x * 100) / 100;

async function main() {
  const dir = makeTree(join('.u8-tree', 'f170'));
  const t = await loadTree(dir);
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const pr = await m('ai/prompts.ts');
  const ev = await m('ai/evaluate.ts');
  const vm = await m('ai/valueModel.ts');

  const deals: { seed: number; corpDeck: string; runnerDeck: string }[] =
    POOL === 'stopper' ? stopperDeals() : JSON.parse(readFileSync(POOL === 'batch' ? 'scripts/runner-rework/facts-deals-45444888753.json' : 'scripts/runner-rework/facts-deals-45458221138.json', 'utf8'));
  const d = deals.find(x => x.seed === DEAL)!;
  const c = U8_DECKS.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
  const r = U8_DECKS.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;

  /** evaluate's terms on a board, Corp view: the Corp's sideStrength parts, then the Runner's sideStrength (subtracted). */
  const parts = (b: GameState) => {
    const corp = {
      credits: ev.sideCreditValue ? ev.sideCreditValue(b, 'corp', 'corp') : vm.sideCreditValue(b, 'corp', 'corp'),
      handAndClicks: ev.handAndClicks(b, 'corp', 'corp'),
      board: ev.corpBoardValue(b, 'corp'),
    };
    const corpAll = ev.sideStrength(b, 'corp', 'corp');
    const runner = {
      credits: vm.sideCreditValue(b, 'runner', 'corp'),
      handAndClicks: ev.handAndClicks(b, 'runner', 'corp'),
      rig: ev.runnerRigValue(b),
      tags: ev.tagsWorth(b, 'corp'),
    };
    const runnerAll = ev.sideStrength(b, 'runner', 'corp');
    return {
      evaluate: r2(t.evaluate(b, 'corp')),
      corpSide: r2(corpAll),
      corp: Object.fromEntries(Object.entries(corp).map(([k, v]) => [k, r2(v as number)])),
      corpOther: r2(corpAll - corp.credits - corp.handAndClicks - corp.board),
      runnerSide: r2(runnerAll),
      runner: Object.fromEntries(Object.entries(runner).map(([k, v]) => [k, r2(v as number)])),
      facts: {
        corpCredits: b.corp.credits,
        hq: b.corp.hq.length,
        run: b.activeRun ? `${b.activeRun.server} ${b.activeRun.phase}` : 'none',
        prompt: (t.core.activePrompt(b) as any)?.message?.slice(0, 60) ?? 'none',
        runnerCredits: b.runner.credits,
        runnerClicks: b.runner.clicks,
      },
    };
  };

  let traced: any = null;
  const H: any = { busy: false };
  H.rez = () => {};
  H.prompt = (view: GameState, answer: GameAction, synergy: boolean, _ms: number, depth: number) => {
    const p: any = t.core.activePrompt(view);
    if (depth !== 0 || traced || !p || !String(p.message ?? '').startsWith(AV_MSG)) return;
    H.busy = true;
    try {
      const run = view.activeRun!;
      const breached = { ...view, activeRun: { ...run, server: t.runDestination(run), redirectToHq: false } };
      const out: any = { today: (answer as any).choice?.optionId, runLoss: t.runLoss(breached), synergy, before: parts(view), answers: {} };
      for (const optionId of ['yes', 'no']) {
        const action = { type: 'RESOLVE_PROMPT', player: 'corp', promptId: p.id, choice: { kind: 'effect_choice', optionId } } as any;
        if (!t.core.isLegalAction(view, action)) {
          out.answers[optionId] = 'not legal';
          continue;
        }
        const after = t.simulate(view, action);
        let board: GameState | null = null;
        let raw = NaN;
        const score = pr.withChainWork(view, (at: any) =>
          pr.scoreAnswer(view, p, action, after, 'corp', undefined, synergy, at, (s: number, b: GameState) => {
            board = b;
            raw = s;
            return s + pr.freeRezSaving(view, after);
          }),
        );
        const b = board as unknown as GameState;
        const evb = t.evaluate(b, 'corp');
        out.answers[optionId] = {
          score: r2(score),
          freeRezSaving: r2(score - raw),
          scoreOutcome: r2(raw),
          handTerm: r2(raw - evb),
          chainEndSameAsAfter: b === after,
          board: parts(b),
        };
      }
      traced = out;
    } catch (e) {
      traced = { err: (e as Error).stack };
    } finally {
      H.busy = false;
    }
  };
  (globalThis as any).__u8 = H;

  const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  for (let n = 0; n < STEP; n++) if (!g.step()) break;
  const s = g.state as GameState;
  const p: any = s.pendingPrompts[0];
  if (!p || !String(p.message ?? '').startsWith(AV_MSG)) throw new Error(`step ${STEP}: no Anoetic Void prompt (${p?.message ?? 'none'})`);
  t.clear();
  (t.createAgent('corp', 'normal') as Agent).chooseAction(structuredClone(s));
  console.log(JSON.stringify({ src: `${POOL}:${DEAL}`, step: STEP, T: s.turnNumber, server: s.activeRun?.server, root: (s.corp.servers[s.activeRun!.server]?.root ?? []).map((x: CardInstance) => `${t.core.cardDef(x).title}${x.isRezzed ? '' : ' (unrezzed)'}`), hq: s.corp.hq.map((x: CardInstance) => t.core.cardDef(x).title), ...traced }, null, 1));
}

main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  },
);
