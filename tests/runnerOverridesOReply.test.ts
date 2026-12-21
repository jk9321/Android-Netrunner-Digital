/**
 * R-C1 CP2 O (brief rc1-cp2-o-overrides.md rev 1a, bar item 2): hidden-information pins inside the Corp's reply sample for
 * the deleted discard override (A2): the Runner's discard to hand size is the prompt chain's now, and inside the reply
 * sample the Runner model discards from the grip the Corp dealt (runnerReply.ts guessHidden: the unseen grip and the
 * stack dealt again from their union), so the Corp's decision cannot read which unseen cards the Runner holds. And the
 * deleted access-order override (A3): the order is the chain's, asked on the Runner's honest view (runner/prompt.ts), so
 * the Runner's pick cannot read which unseen Corp card sits in the root it may access first (rules 7.3.4, 10.2.2a).
 */
import { describe, expect, it, vi } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { cardDef, type GameState } from '../src/core';
import { newGame, run, step } from './helpers';

const met = { runnerDiscards: 0 };
vi.mock('../src/ai/prompts', async importOriginal => {
  const orig = await importOriginal<typeof import('../src/ai/prompts')>();
  return {
    ...orig,
    answerPrompt: (...a: Parameters<typeof orig.answerPrompt>) => {
      const [s, side] = a;
      if (side === 'runner' && s.pendingPrompts?.[0]?.kind === 'discard') met.runnerDiscards++;
      return orig.answerPrompt(...a);
    },
  };
});
const { createAgent } = await import('../src/ai');

/** The Corp to act, the Runner holding 9 unseen cards over a hand size of 5; `swap` moves one grip card to the stack. */
function board(swap: boolean): GameState {
  const s = newGame(3);
  s.runner.knownToCorp = [];
  while (s.runner.grip.length < 9) s.runner.grip.push(s.runner.stack.shift()!);
  if (swap) {
    const a = s.runner.grip.findIndex(g => s.runner.stack.some(t => t.cardCode !== g.cardCode));
    const b = s.runner.stack.findIndex(t => t.cardCode !== s.runner.grip[a].cardCode);
    [s.runner.grip[a], s.runner.stack[b]] = [s.runner.stack[b], s.runner.grip[a]];
  }
  return s;
}

describe('R-C1 CP2 O: the reply sample\'s Runner discard reads the dealt grip, not the real one (A2)', () => {
  it('the Corp decides the same when only which unseen cards are in the grip differs', () => {
    const a = board(false);
    const b = board(true);
    expect(a.runner.grip.map(c => c.cardCode)).not.toEqual(b.runner.grip.map(c => c.cardCode));
    met.runnerDiscards = 0;
    const pa = new SimpleCorpAI().chooseAction(structuredClone(a));
    expect(met.runnerDiscards).toBeGreaterThan(0); // the reply sample met the Runner's discard
    const pb = new SimpleCorpAI().chooseAction(structuredClone(b));
    expect(pb).toEqual(pa);
  }, 120_000);
});

describe('R-C1 CP2 O: the access order is asked on the Runner\'s honest view (A3)', () => {
  /** HQ's root holds an unseen Corp card from R&D; `swap` trades its identity with another unseen R&D card (same pool). */
  function breach(swap: boolean): GameState {
    let s = newGame(5);
    const kinds = ['asset', 'upgrade', 'agenda'];
    const [x, y] = s.corp.rd.filter(c => kinds.includes(cardDef(c).type_code)).filter((c, i, all) => all.findIndex(d => d.cardCode === c.cardCode) === i);
    s.corp.rd.splice(s.corp.rd.indexOf(x), 1);
    s.corp.servers.hq.root.push(x);
    if (swap) [x.cardCode, y.cardCode] = [y.cardCode, x.cardCode];
    s.runner.credits = 0;
    s = step(run(s, 'hq'));
    return s;
  }

  it('the Runner picks the same next candidate whichever unseen card is in the root', () => {
    const a = breach(false);
    const b = breach(true);
    expect(a.pendingPrompts[0]?.kind).toBe('access_order');
    expect(a.corp.servers.hq.root[0].cardCode).not.toBe(b.corp.servers.hq.root[0].cardCode);
    const pa = createAgent('runner', 'normal').chooseAction(structuredClone(a));
    const pb = createAgent('runner', 'normal').chooseAction(structuredClone(b));
    expect(pb).toEqual(pa);
  });
});
