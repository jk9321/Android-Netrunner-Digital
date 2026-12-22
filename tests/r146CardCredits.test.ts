/**
 * R-C1 CP2 R-146 bar 1 (brief netrunner-ai/runner-rework/briefs/rc1-cp2-r146-card-credits.md; ruling 2026-11-30 15:10Z and
 * addendum 15:15Z; trace r-c1/cp2/r146/trace.md): a card credit spent in a run is priced at its own card's counterWorth
 * (the registry's owner of a hosted credit), off the pool's slide; a run credit host's credits that go back as the run
 * ends (Aircheck, Trick Shot: an event's) are priced as the fund, free, and keep their kind for what they may pay. Rules
 * 10.6.3a (credits that may be spent during a run), 1.10.3c (the payment's sources). Boards from the counts' deals (NRDB
 * pool, record 45800011213), played on beta fc5c69a by scripts/runner-rework/cp2/r146-boards.ts; red on fc5c69a.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai'; // the walk's gathering is registered by src/ai/corp/hold.ts
import { GameState, cardDef, createCardInstance, findCardAnywhere } from '../src/core';
import { counterWorth, countersWorth } from '../src/ai/counterValues';
import { corpCardValue } from '../src/ai/evaluate';
import { cardSpendWorth, cardTakes, leftAfter, runPayers } from '../src/ai/runner/cardCredits';
import { inRunOptions } from '../src/ai/runner/inRun';
import { runOutcome } from '../src/ai/runner/read';
import { runLine } from '../src/ai/runner/runLine';
import { serverValue } from '../src/ai/breachWorth';
import { type BreachPurse } from '../src/ai/accessPrices';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const TOUCHSTONE = '36021', METHUSELAH = '36020', MANEGARM = '30042', REGOLITH = '30071', ANTHILL = '35072';
const fixture = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/r146/${name}.json`, import.meta.url), 'utf8'));
const ask = (s: GameState) => inDecision(s, 'runner', () => runLine(s, s.activeRun!.server, inRunOptions(s, undefined)));
const rigCard = (s: GameState, code: string) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find(c => c.cardCode === code)!;
const worthOf = (s: GameState, code: string) => inDecision(s, 'runner', () => counterWorth(s, rigCard(s, code), 'credit'));

describe('R-146: a card credit spent in a run, priced at its card (bar 1)', () => {
  it('Aircheck board (NRDB 1101 T11, HQ, Flyswatter): the break is paid from Aircheck, whose credits go back as the run ends: free, as the fund', () => {
    const s = fixture('aircheck-1101');
    const a = ask(s);
    // The walk's stealth sum on a live run: Aircheck's 4 (a Stealth event, the run's credit host) and Touchstone's 2
    expect(a.startCards).toEqual({ hosted: 0, stealth: 6, programs: 0 });
    expect(a.line[0]).toMatchObject({ kind: 'break', broken: [0] });
    expect(a.end).toMatchObject({ kind: 'breach', stealth: 5 });
    // The engine pays the credit host first (autoSpendCredits; the trace's table 2): Aircheck's credit, worth nothing
    const host = findCardAnywhere(s, s.activeRun!.creditHosts![0])!;
    expect(cardDef(host).title).toBe('Aircheck');
    expect(inDecision(s, 'runner', () => cardTakes(runPayers(s), 0, 1)).map(t => [t.card?.instanceId, t.n, t.kept])).toEqual([[host.instanceId, 1, false]]);
    expect(a.parts!.money + a.parts!.counters).toBe(0);
    // At the access: Aircheck's 3 left join the fund (free), Touchstone's 2 each at its counterWorth
    const left = inDecision(s, 'runner', () => leftAfter(s, runPayers(s), 0, 1));
    expect(left.vanishing).toBe(3);
    expect(left.rates).toEqual([worthOf(s, TOUCHSTONE), worthOf(s, TOUCHSTONE)]);
  });

  it('Touchstone board (NRDB 1101 T12, HQ, Flyswatter): the break is paid from Touchstone, priced at its counterWorth, the pool untouched', () => {
    const s = fixture('touchstone-1101');
    const a = ask(s);
    expect(a.startCards).toEqual({ hosted: 0, stealth: 2, programs: 0 });
    expect(a.line[0]).toMatchObject({ kind: 'break', broken: [0] });
    expect(a.end).toMatchObject({ kind: 'breach', stealth: 1, pool: s.runner.credits });
    expect(a.parts!.money).toBe(0);
    expect(a.parts!.counters).toBeCloseTo(worthOf(s, TOUCHSTONE), 9);
  });

  it('Trick Shot\'s second run (NRDB 1071 T10, remote-1): its carried credits are a hosted credit host\'s, priced as the fund (they go back as that run ends)', () => {
    const s = fixture('trickshot-1071');
    const host = findCardAnywhere(s, s.activeRun!.creditHosts![0])!;
    expect(cardDef(host).title).toBe('Trick Shot');
    // The second run (trickShotFlow.remote: a remote server), Trick Shot's credits carried (4 placed, 2 more as R&D succeeded)
    expect(s.activeRun!.server).toBe('remote-1');
    expect(host.tokens.credit).toBe(6);
    expect(ask(s).startCards).toEqual({ hosted: 6, stealth: 0, programs: 0 });
    const payers = inDecision(s, 'runner', () => runPayers(s));
    expect(payers.map(p => [p.card.instanceId, p.kind, p.n, p.kept])).toEqual([[host.instanceId, 'hosted', 6, false]]);
    expect(inDecision(s, 'runner', () => cardSpendWorth(s, payers, 3, 0))).toBe(0);
    expect(inDecision(s, 'runner', () => leftAfter(s, payers, 3, 0))).toEqual({ rates: [], vanishing: 3 });
  });

  /**
   * The guard (S5 reworded, addendum 15:15Z): the walk carries one sum per kind, so its price of a kind's spend is each
   * card's credits at that card's own counterWorth, in the engine's order (rig order), and it equals the leaf's
   * difference on the board the playout writes. Touchstone and Methuselah, both Stealth, on one rig (NRDB's Sourdough
   * deck holds both): today both at 0.9, so the order moves no price; priced card by card, a different rate on either
   * stays right. The attribution order is R-165's: if the line ever chooses the split (1.10.3c), this follows the line.
   */
  it('guard: Touchstone 1 and Methuselah 5 pay a toll; the walk\'s price is each card\'s credits at its own rate, equal to the leaf\'s difference', () => {
    const s = newGame();
    installCorpForTest(s, MANEGARM, 'remote-9', true);
    // A full Anthill: worth the toll and the trash to the Runner (a full Regolith is not at this bank)
    const hill = installCorpForTest(s, ANTHILL, 'remote-9', true);
    s.corp.servers['remote-9'].root.find(c => c.instanceId === hill)!.tokens.credit = 8;
    startRunnerTurn(s);
    s.runner.clicks = 2;
    s.runner.credits = 3;
    s.id = 'r146-guard';
    for (const [code, n] of [[TOUCHSTONE, 1], [METHUSELAH, 5]] as const) {
      const c = createCardInstance(s, code);
      c.isRezzed = true;
      c.tokens.credit = n;
      s.runner.rig.hardware.push(c);
    }
    const t = worthOf(s, TOUCHSTONE);
    const m = worthOf(s, METHUSELAH);
    const a = inDecision(s, 'runner', () => runLine(s, 'remote-9'));
    expect(a.startCards).toEqual({ hosted: 0, stealth: 6, programs: 0 });
    const spent = a.startCards!.stealth - a.end!.stealth;
    expect(spent).toBeGreaterThan(1);
    expect(a.end!.pool).toBe(3);
    // Rig order: Touchstone's 1 first, then Methuselah's
    expect(a.parts!.counters).toBeCloseTo(t + (spent - 1) * m, 9);
    const out = inDecision(s, 'runner', () => runOutcome(s, 'remote-9'))!;
    const leaf = (x: GameState) => inDecision(s, 'runner', () => countersWorth(s, rigCard(x, TOUCHSTONE), 'credit') + countersWorth(s, rigCard(x, METHUSELAH), 'credit'));
    expect(rigCard(out.after, TOUCHSTONE).tokens.credit ?? 0).toBe(0);
    expect(rigCard(out.after, METHUSELAH).tokens.credit).toBe(5 - (spent - 1));
    expect(a.parts!.counters).toBeCloseTo(leaf(s) - leaf(out.after), 9);
  });
});

describe('R-146: V3\'s purse follows (kept credits at the access, each at its card\'s rate)', () => {
  it('Regolith (trash 3) on a purse of 4 in the pool and 3 kept credits at 0.9: priced as the card less 2.7, none on the slide', () => {
    const s = newGame(1);
    startRunnerTurn(s);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.credits = 4;
    s.runner.clicks = 2;
    installCorpForTest(s, REGOLITH, 'remote1', true);
    s.corp.servers.remote1.root[0].tokens = { credit: 15 };
    const purse: BreachPurse = { pool: 4, runOnly: 3, fund: 0, clicks: 2, keptRates: [0.9, 0.9, 0.9] };
    const v = inDecision(s, 'runner', () => serverValue(s, 'remote1', 0, undefined, { purse }));
    const card = s.corp.servers.remote1.root[0];
    expect(v).toBeCloseTo(inDecision(s, 'runner', () => corpCardValue(card, s, 'runner', true)) - 2.7, 6);
  });
});
