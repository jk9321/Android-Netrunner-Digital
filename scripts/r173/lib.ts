/** R-173's rule and averaged answer (scripts/r173/pair.ts says what they are); shared by pair.ts and time.ts. */
import { activePrompt, cardDef, isLegalAction, type GameAction, type GameState } from '../../src/core';
import { answerBoard, promptAnswers } from '../../src/ai/prompts';
import { scoreAnswer, withChainWork } from '../../src/ai/promptChain';
import { modelling, withPricing } from '../../src/ai/pricing';
import { guessRunnerView, runnerUnknownSlots } from '../../src/ai/runnerReply';
import { honestPromptView, todayPathKind } from '../../src/ai/runner/prompt';
import { STEAL } from '../../src/ai/runner/stealLine';
import { decisionSeedFor, HIDDEN_DRAW_SAMPLE, runnerDecisionView } from '../../src/ai/turnPlanner';
import { freezeAsked } from '../../src/ai/valueModel';
import { CARDS } from '../../src/ai/cards';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const N = STEAL.judged;
const mix = (seed: number, j: number) => (Math.imul(seed ^ (j * 0x9e3779b9), 0x85ebca6b) ^ (j * 0xc2b2ae35)) >>> 0;
const key = (a: GameAction) => JSON.stringify((a as Any).choice);

/** A card is under access: its mid-access prompt, an access paused for an on-access decision, or a prompt it raised. */
export function accessing(s: GameState): boolean {
  const run = s.activeRun!, p = activePrompt(s) as Any;
  if (p.kind === 'access_trash') return true;
  if (run.accessQueue.some(id => id.startsWith('resume:'))) return true;
  const last = run.accessed[run.accessed.length - 1]?.id;
  return !!last && p.source?.instanceId === last;
}
export const inRule = (s: GameState) => !!s.activeRun?.isSuccessful && !accessing(s) && !todayPathKind(s);

export function klass(s: GameState): string {
  const p = activePrompt(s) as Any;
  if (p.kind === 'access_order') return 'order';
  const code = p.source?.cardCode;
  if (code && CARDS[code]?.breachAccess) return 'spend';
  if (code && cardDef({ cardCode: code } as never).title === 'Bahia Bands') return 'bahia';
  return 'rest';
}

export interface Pick { action: GameAction; asked: boolean; changed: boolean; gated: boolean }
/** The averaged answer (or today's), on the real state `s`, for the agent whose answer was `today`. */
export function averaged(s: GameState, memory: Any, today: GameAction): Pick {
  const legal = promptAnswers(s, 'runner').filter(a => isLegalAction(s, a));
  if (legal.length < 2) return { action: today, asked: false, changed: false, gated: false };
  const seed = decisionSeedFor(freezeAsked(s), 'runner');
  const ports = (view: GameState) => ({ view, slots: (x: GameState) => runnerUnknownSlots(x, memory), memory, answer: () => today });
  const scores = (j: number): Map<string, number> => {
    const deal = j === 0 ? runnerDecisionView(s, memory) : freezeAsked(withPricing({ decisionSeed: mix(seed, 100 + j) }, () => guessRunnerView(s, HIDDEN_DRAW_SAMPLE, memory)));
    const view = honestPromptView(s, ports(deal)).view;
    const p = activePrompt(view)!;
    const out = new Map<string, number>();
    modelling('runner', () => withChainWork(view, at => {
      for (const a of promptAnswers(view, 'runner')) {
        if (!legal.some(b => key(b) === key(a))) continue;
        const after = answerBoard(view, a);
        out.set(key(a), after ? scoreAnswer(view, p, a, after, 'runner', memory, at) : -Infinity);
      }
    }));
    return out;
  };
  const s0 = scores(0);
  // Today's answer must be the generic scorer's (first highest on deal 0): a card rule's answer stays
  let first: string | undefined;
  for (const [k, v] of s0) if (first === undefined || v > s0.get(first)!) first = k;
  if (first !== key(today)) return { action: today, asked: true, changed: false, gated: false };
  const s1 = scores(1);
  if ([...s0].every(([k, v]) => Object.is(v, s1.get(k)))) return { action: today, asked: true, changed: false, gated: true };
  const sum = new Map([...s0].map(([k, v]) => [k, v + (s1.get(k) ?? -Infinity)]));
  for (let j = 2; j < N; j++) for (const [k, v] of scores(j)) sum.set(k, (sum.get(k) ?? 0) + v);
  let best = key(today);
  for (const [k, v] of sum) if (v > sum.get(best)!) best = k;
  if (best === key(today)) return { action: today, asked: true, changed: false, gated: false };
  return { action: legal.find(a => key(a) === best)!, asked: true, changed: true, gated: false };
}

