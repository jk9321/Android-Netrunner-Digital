import { describe, expect, it } from 'vitest';
import { createCardInstance, GameState } from '../src/core';
import { detectTableFx, traceResultAtMs, PSI_RESULT_AT_MS } from '../src/ui/tableFx';
import { PromptPanel } from '../src/ui/components/PromptPanel';
import { renderAs } from './seatHelpers';
import { answer, cont, installCorpForTest, installIceForTest, keepGoing, newGame, rezForTest, run } from './helpers';

const LETHEIA = '26046'; // upgrade: psi game on approach
const TREBUCHET = '26060'; // ice: Trace[6] subroutine
const PALISADE = '30072';
const CLEAVER = '30006';

const choose = (s: GameState, optionId: string) => keepGoing(answer(s, { kind: 'effect_choice', optionId }));
const pick = (s: GameState, ids: string[]) => keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: ids }));
const step = (s: GameState) => {
  const p = s.pendingPrompts[0];
  return p && 'source' in p ? p.source.step : '';
};

/** A run onto Letheia Nisei: [before the Psi Game, the Corp's bid prompt]. */
function psiGame(): [GameState, GameState] {
  let s = newGame();
  s.corp.rd.push(...s.corp.hq.splice(0));
  s.corp.credits = 1;
  s.runner.credits = 10;
  installIceForTest(s, PALISADE, 'remote-1', false);
  installCorpForTest(s, LETHEIA, 'remote-1', true);
  s = cont(run(s, 'remote-1'));
  return [s, cont(s)];
}

/** Trebuchet's trace: [before it starts, the Corp's spend prompt]. */
function trace(): [GameState, GameState] {
  let s = newGame();
  const id = installIceForTest(s, TREBUCHET, 'hq', false);
  const program = createCardInstance(s, CLEAVER);
  program.isRezzed = true;
  s.runner.rig.programs.push(program);
  s.corp.credits = 10;
  s.runner.credits = 10;
  s = cont(cont(rezForTest(run(s, 'hq'), id)));
  return [s, pick(s, [program.instanceId])];
}

describe('Psi Game and trace effects', () => {
  it('a Psi Game opens on its start signal and reveals both bids only on resolve', () => {
    const [before, corpBid] = psiGame();
    expect(step(corpBid)).toMatch(/^psi-corp:/);
    expect(detectTableFx(before, corpBid).challenge).toEqual({ kind: 'psi', phase: 'open', sourceCode: LETHEIA });
    const runnerBid = choose(corpBid, '1');
    expect(detectTableFx(corpBid, runnerBid).challenge).toBeNull();
    const done = choose(runnerBid, '1');
    expect(detectTableFx(runnerBid, done).challenge).toEqual({ kind: 'psi', phase: 'reveal', sourceCode: LETHEIA, corpBid: 1, runnerBid: 1, match: true });
  });

  it('a trace opens with its base, shows the Corp boost, then resolves strength against link', () => {
    const [before, corpSpend] = trace();
    expect(step(corpSpend)).toMatch(/^trace-corp:/);
    expect(detectTableFx(before, corpSpend).challenge).toEqual({ kind: 'trace', phase: 'open', sourceCode: TREBUCHET, base: 6 });
    const runnerSpend = choose(corpSpend, '1');
    expect(detectTableFx(corpSpend, runnerSpend).challenge).toEqual({ kind: 'trace', phase: 'open', sourceCode: TREBUCHET, base: 6, strength: 7 });
    const done = choose(runnerSpend, '7');
    expect(detectTableFx(runnerSpend, done).challenge).toEqual({ kind: 'trace', phase: 'resolve', sourceCode: TREBUCHET, base: 6, strength: 7, link: 7, success: false });
    // The result lands after the signal has crossed every relay drawn (capped), after the psi reveal's
    expect(traceResultAtMs(7)).toBeGreaterThan(traceResultAtMs(2));
    expect(traceResultAtMs(50)).toBe(traceResultAtMs(8));
    expect(PSI_RESULT_AT_MS).toBeGreaterThan(0);
  });

  it('the bid prompt shows chips (an unaffordable bid disabled) and the other side face down', () => {
    const [, corpBid] = psiGame();
    const html = renderAs(corpBid, 'corp', seat => <PromptPanel state={seat.state} onAnswer={() => {}} />);
    expect(html).toContain('data-testid="psi-bid-picker"');
    expect(html).toMatch(/data-testid="psi-bid-0"/);
    // The Corp has 1 credit: bidding 2 is not offered (rules 10.14.3)
    expect(html).toMatch(/disabled=""[^>]*data-testid="psi-bid-2"|data-testid="psi-bid-2"[^>]*disabled=""/);
    expect(html).toContain('bids after you');
  });

  it("the trace spend prompt previews the route with the Runner's link", () => {
    const [, corpSpend] = trace();
    const html = renderAs(corpSpend, 'corp', seat => <PromptPanel state={seat.state} onAnswer={() => {}} />);
    expect(html).toContain('data-testid="trace-route-preview"');
    expect(html).toContain('LINK 0');
    expect(html).toContain('STRENGTH 6');
    const runnerHtml = renderAs(choose(corpSpend, '1'), 'runner', seat => <PromptPanel state={seat.state} onAnswer={() => {}} />);
    expect(runnerHtml).toContain('STRENGTH 7');
  });
});
