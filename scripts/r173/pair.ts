/**
 * R-173: whole games on fresh Standard deals, the deciding Runner's breach-level prompts answered on the mean of
 * STEAL.judged deals instead of its one dealt view. Measurement only: the Runner agent is wrapped here, src is beta's.
 *   arm=off:    beta's Runner (the wrapper passes every answer through)
 *   arm=on:     the averaged answer where the rule holds
 *   arm=shadow: the averaged answer is worked out where the rule holds, today's is played (leak check: must equal off)
 *   arm=closed: the rule never holds (must equal off)
 *   arm=plain:  no wrapper at all (must equal off)
 *   ARGS="arm=on from=44300000 per=10" SHARD=0/256 bun scripts/r173/pair.ts
 * The rule (one rule, no card list): the Runner's own prompt with 2+ legal answers, asked while the run is successful
 * and no card is being accessed (no access_trash prompt, no access paused for an on-access decision, the prompt's source
 * is not the card under access), and today's answer is the generic scorer's (the argmax on the one dealt view). Inside it,
 * deals 0 and 1 scoring every answer the same keeps today's path. Otherwise the answer with the strictly highest mean
 * over the deals replaces today's (a tie keeps today's).
 * Deal 0 is runnerDecisionView; deal j >= 1 is guessRunnerView under decisionSeed mix(seed, 100 + j), as
 * runner/stealLine.ts deals its boards; each is made honest as the deciding Runner's view is (runner/prompt.ts
 * honestPromptView). Each answer is scored as prompts.ts scoredAnswer scores it (answerBoard, promptChain scoreAnswer).
 */
import { activePrompt, createInitialGameState, type GameAction, type GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import type { Agent } from '../../src/ai/agent';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { averaged, inRule, klass } from './lib';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const arm = arg('arm', 'off');
if (!['off', 'on', 'shadow', 'closed', 'plain'].includes(arm)) throw new Error(`no arm ${arm}`);
const pool = STANDARD_POOL_DECKS as Any[];
const runners = pool.filter(d => d.side === 'runner'), corps = pool.filter(d => d.side === 'corp');
const per = Number(arg('per', '10')), from = Number(arg('from', '44300000'));
const n = runners.length * corps.length * per;
const only = arg('seeds', '');
function shuffled(count: number, seed: number): number[] {
  const order = Array.from({ length: count }, (_, i) => i);
  let x = seed >>> 0 || 1;
  const next = () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}
const deals = only ? only.split(',').map(x => Number(x) - from) : shuffled(n, from).filter((_, k) => k % shards === shard);

for (const i of deals) {
  const corp = corps[i % corps.length], runner = runners[Math.floor(i / corps.length) % runners.length];
  const seed = from + i;
  const t0 = performance.now();
  const start = { ...createInitialGameState(deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } } as GameState;
  const r = createAgent('runner', 'normal');
  const tally: Record<string, number> = { asked: 0, gated: 0, order: 0, spend: 0, bahia: 0, rest: 0, runnerMs: 0 };
  const slots: { n: number; today: number; pick: number; changed: boolean }[] = [];
  let hash = 0;
  const seen = (a: GameAction) => { for (const ch of JSON.stringify(a)) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) | 0; };
  const runnerAgent: Agent = arm === 'plain' ? r : {
    side: 'runner',
    chooseAction: (s: GameState) => {
      const t = performance.now();
      let a = r.chooseAction(s) as GameAction;
      const p = activePrompt(s) as Any;
      if (p?.side === 'runner' && a.type === 'RESOLVE_PROMPT' && arm !== 'off' && arm !== 'closed' && inRule(s)) {
        const pick = averaged(s, (r as Any).memory, a);
        if (pick.asked) tally.asked++;
        if (pick.gated) tally.gated++;
        if (pick.changed) tally[klass(s)]++;
        // The face-down root cards' slots (install order) of today's pick and the played one, when every option is one
        if (p.kind === 'access_order' && p.options.every((o: Any) => o.id.startsWith('root:') && /^Unrezzed/.test(o.label))) {
          const srv = s.corp.servers[s.activeRun!.breachInstead && s.activeRun!.breachInstead !== 'none' ? s.activeRun!.breachInstead : s.activeRun!.server];
          const order = p.options.map((o: Any) => srv.root.findIndex(c => c.instanceId === o.id.slice(5)));
          const rank = (id: string) => order.filter((x: number) => x < srv.root.findIndex(c => c.instanceId === id.slice(5))).length;
          slots.push({ n: p.options.length, today: rank((a as Any).choice.optionId), pick: rank((pick.action as Any).choice.optionId), changed: pick.changed });
        }
        if (arm === 'on') a = pick.action;
      }
      tally.runnerMs += performance.now() - t;
      seen(a);
      return a;
    },
    ...((r as Any).chooseOffTurn && { chooseOffTurn: (s: GameState) => (r as Any).chooseOffTurn(s) }),
    ...((r as Any).chooseRez && { chooseRez: (s: GameState, c: Any) => (r as Any).chooseRez(s, c) }),
  } as Agent;
  if (arm === 'plain') {
    const inner = r.chooseAction.bind(r);
    (r as Any).chooseAction = (s: GameState) => { const a = inner(s); seen(a); return a; };
  }
  const g = new GameRunner(start, { corp: createAgent('corp', 'normal'), runner: runnerAgent });
  for (let step = 0; step < 20000 && !g.state.winner && g.step(); step++);
  const s = g.state as Any;
  console.log(JSON.stringify({
    seed, corp: corp.name, runner: runner.name, held_back: STANDARD_HELD_BACK.includes(runner.id) || STANDARD_HELD_BACK.includes(corp.id), arm,
    won: s.winner === 'runner' ? 1 : 0, flatline: /flatline/i.test(s.winReason ?? '') ? 1 : 0, turns: s.turnNumber,
    rpts: s.runner.score, cpts: s.corp.score, ...tally, runnerMs: Math.round(tally.runnerMs), slots, moves: hash, ms: Math.round(performance.now() - t0),
  }));
}
