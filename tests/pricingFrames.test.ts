
import { describe, expect, it } from 'vitest';
import { GameAction } from '../src/core';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { anchorAt, inDecision } from '../src/ai/handValues';
import { asSide, frameChecks, frameKeys, installTop, plan, pricing, withPricing } from '../src/ai/pricing';
import { sideOff } from '../src/ai/synergy';
import { newGame } from './helpers';
import { dealState } from '../scripts/stage-a/harness';

describe('a pricing frame is never written (bar 2)', () => {
  it('runs with the checks on in the tests', () => expect(frameChecks.on).toBe(true));

  it('a field write throws, and the known record, leaves and anchor are frozen', () => {
    const s = newGame();
    asSide('corp', () =>
      inDecision(s, 'corp', () =>
        withPricing({ pricingIce: true, leaves: [{ side: 'corp', plan: plan() }] }, () => {
          const f = pricing() as unknown as Record<string, unknown>;
          expect(() => (f.pricingIce = false)).toThrow(TypeError);
          expect(() => ((f.known as Record<string, unknown>).runner = null)).toThrow(TypeError);
          expect(() => (f.leaves as unknown[]).push(1)).toThrow(TypeError);
          expect(() => ((f.anchor as Record<string, unknown>).credits = 99)).toThrow(TypeError);
        }),
      ),
    );
  });

  it('a write through each Set a frame holds throws (both known slots)', () => {
    const s = newGame();
    asSide('runner', () =>
      inDecision(s, 'runner', () =>
        asSide('corp', () =>
          inDecision(s, 'corp', () =>
            withPricing({}, () => {
              const c = pricing();
              for (const set of [c.known.corp!, c.known.runner!] as Set<string>[]) {
                expect(() => set.add('x')).toThrow(TypeError);
                expect(() => set.delete('inst-1')).toThrow(TypeError);
                expect(() => set.clear()).toThrow(TypeError);
              }
            }),
          ),
        ),
      ),
    );
    // A Set handed in a patch is sealed too, and the top-level frame's
    const mine = new Set(['inst-2']);
    withPricing({ known: { ...pricing().known, corp: mine } }, () => expect(() => (pricing().known.corp as Set<string>).add('y')).toThrow(TypeError));
  });

  it('a patch that changes nothing makes no frame; the old frame is current again after a throw', () => {
    const top = pricing();
    withPricing({ pricingIce: false, diagnostics: null }, () => expect(pricing()).toBe(top));
    expect(() => withPricing({ pricingIce: true }, () => {
      throw new Error('x');
    })).toThrow('x');
    expect(pricing()).toBe(top);
  });

  it('the anchor is never copied: a frame inside a decision keeps its object', () => {
    const s = newGame();
    asSide('corp', () =>
      inDecision(s, 'corp', () => {
        const a = pricing().anchor;
        expect(a?.root).toBe(s);
        withPricing({ pricingIce: true, frozen: true }, () => expect(pricing().anchor).toBe(a));
        // The ranking asked inside the decision opens no second frame (the re-note is gone)
        inDecision(s, 'corp', () => expect(pricing().anchor).toBe(a));
      }),
    );
  });

  it('an anchor made by hand with a root is refused by the key (anchorAt makes it)', () => {
    const s = newGame();
    expect(() => withPricing({ anchor: { id: s.id, credits: 0, root: s } }, () => frameKeys())).toThrow();
    expect(() => withPricing({ anchor: anchorAt(s, 'corp') }, () => frameKeys())).not.toThrow();
  });

  it('installTop sets a top-level frame, and throws inside a scope', () => {
    const top = pricing();
    try {
      installTop({ pricingIce: false });
      expect(pricing()).toBe(top);
      expect(() => withPricing({ pricingIce: true }, () => installTop({ planning: true }))).toThrow(/inside a pricing scope/);
    } finally {
      expect(pricing()).toBe(top);
    }
  });
});

describe("asSide's base plan is a frame field (the Corp side's condition 4)", () => {
  it("nested decisions build on the outermost decision's base plan, and nothing is left current", () => {
    const corp = [...sideOff.corp];
    const runner = [...sideOff.runner];
    try {
      sideOff.corp = ['winNow'];
      sideOff.runner = ['scoreNow'];
      const seen: string[] = [];
      const look = (who: string) => seen.push(`${who}: winNow ${String(plan().winNow)}, scoreNow ${String(plan().scoreNow)}`);
      asSide('corp', () => {
        look('corp');
        asSide('runner', () => {
          look('runner inside the corp');
          asSide('corp', () => look('corp inside that'));
        });
        look('corp again');
      });
      expect(seen).toEqual([
        'corp: winNow false, scoreNow true',
        'runner inside the corp: winNow true, scoreNow false',
        'corp inside that: winNow false, scoreNow true',
        'corp again: winNow false, scoreNow true',
      ]);
      expect(pricing().basePlan).toBeNull();
      expect(pricing().plan).toBeNull();
    } finally {
      sideOff.corp = corp;
      sideOff.runner = runner;
    }
  });

  it('two plans in one self-play game: each side ranks with its own plan, and no frame is left between decisions', () => {
    const corp = [...sideOff.corp];
    const runner = [...sideOff.runner];
    // The Corp's main-phase choice inside its decision frame (SimpleCorpAI.decide, private: read through the prototype)
    const corpProto = SimpleCorpAI.prototype as unknown as { decide: (...a: unknown[]) => GameAction };
    const corpRank = corpProto.decide;
    const runnerRank = HeuristicRunnerAI.prototype.rankMainActions;
    const seen = { corp: new Set<string>(), runner: new Set<string>() };
    try {
      sideOff.corp = ['winNow'];
      sideOff.runner = ['scoreNow'];
      corpProto.decide = function (...a) {
        seen.corp.add(`${String(plan().winNow)}/${String(plan().scoreNow)}/${pricing().side}`);
        return corpRank.apply(this, a);
      };
      HeuristicRunnerAI.prototype.rankMainActions = function (...a) {
        seen.runner.add(`${String(plan().winNow)}/${String(plan().scoreNow)}/${pricing().side}`);
        return runnerRank.apply(this, a);
      };
      const game = new GameRunner(dealState(1001), { corp: createAgent('corp'), runner: createAgent('runner', 'normal') });
      for (let i = 0; i < 40 && game.step(); i++) expect(pricing().depth, `after step ${i}`).toBe(0);
      // The Corp's ranking (and the Corp's planner rollouts) on the Corp's plan; the Runner's, and the Corp's model of
      // the Runner in its reply, on the Runner's
      expect([...seen.corp]).toEqual(['false/true/corp']);
      expect([...seen.runner]).toEqual(['true/false/runner']);
    } finally {
      corpProto.decide = corpRank;
      HeuristicRunnerAI.prototype.rankMainActions = runnerRank;
      sideOff.corp = corp;
      sideOff.runner = runner;
    }
  }, 120_000);
});
