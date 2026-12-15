// R-D 2c-2 (R-211; brief netrunner-ai/runner-rework/briefs/rd-2c2-redirect.md rev 1; red team
// adversarial/2026-12-03-rd-2c2/findings.md; Corp co-read r-d/2c/corp-coread-2c2-rev0.md). A redirect at the server's
// approach is the walk's node (Traversal.arrive), its one owner: Maintenance Access's forced ("approach HQ instead"),
// Baker's chosen ("When you would approach Archives (after passing all ice), you may pay 1 credit to instead change the
// attacked server to HQ or R&D and approach that server. Spend credits only from stealth cards to pay this cost."). The
// attacked server changes before the approach (rules 6.9.4d-g), so the new server's approach tolls apply, not Archives'.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_CARDS, GameState, createCardInstance, executeAction, getLegalActions } from '../src/core';
import { createAgent } from '../src/ai';
import { runEventOptions } from '../src/ai/prompts';
import { asSide } from '../src/ai/pricing';
import { runLine } from '../src/ai/runner/runLine';
import { inRunOptions, rezLine } from '../src/ai/runner/inRun';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { serverHold } from '../src/ai/corp/hold';
import { breachedServer, creditsAhead, runRestWorth, type RunOptions } from '../src/ai/runs';
import { answer, giveCard, installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const BAKER = '36015';
const METHUSELAH = '36020';
const MAINTENANCE_ACCESS = '35016';
const MANEGARM = '30042';
const GRUBBER = '36050'; // barrier, strength 5
const AGENDA_3 = ALL_CARDS.find(d => d.type_code === 'agenda' && d.agenda_points === 3 && d.pack_code === 'sg')!.code;

/** Baker installed and `stealth` credits on a Methuselah; `hqAgendas` 3-point agendas make up HQ (0: HQ empty). */
function board(stealth: number, hqAgendas: number): GameState {
  let s = newGame();
  startRunnerTurn(s);
  s = structuredClone(s); // asked boards are frozen (askedFreeze): edit a copy
  const baker = createCardInstance(s, BAKER);
  baker.isRezzed = true;
  s.runner.rig.programs.push(baker);
  if (stealth) {
    const m = createCardInstance(s, METHUSELAH);
    m.isRezzed = true;
    m.tokens.credit = stealth;
    s.runner.rig.hardware.push(m);
  }
  s.corp.hq = Array.from({ length: hqAgendas }, () => createCardInstance(s, AGENDA_3));
  return s;
}

/** Baker's ability run's options, its redirect narrowed to `to` (the S1 pin's one-destination walks). */
const baker = (s: GameState, to?: string[]): RunOptions => {
  const o = runEventOptions(BAKER, s);
  return to ? { ...o, redirect: { ...o.redirect!, to } } : o;
};
const ask = (s: GameState, server: string, o: RunOptions) => asSide('runner', () => inDecision(s, 'runner', () => runLine(s, server, o)));

describe('R-D 2c-2: the redirect is the walk\'s node', () => {
  it('S1: Baker\'s HQ and R&D branches are priced apart (dest in endKey and breachMemoKey), the best of the two taken', () => {
    // R&D is better (HQ empty): the second destination's end board, the same as the first's but for dest, is its own
    const rd = board(1, 0);
    const both = ask(rd, 'archives', baker(rd));
    const onlyHq = ask(rd, 'archives', baker(rd, ['hq']));
    const onlyRd = ask(rd, 'archives', baker(rd, ['rd']));
    expect(onlyRd.worth).toBeGreaterThan(onlyHq.worth);
    expect(both.worth).toBe(Math.max(onlyHq.worth, onlyRd.worth));
    expect(both.end?.dest).toBe('rd');
    expect(both.line).toContainEqual({ kind: 'redirect', server: 'rd' });
    // HQ is better (three 3-point agendas in it)
    const hq = board(1, 3);
    const both2 = ask(hq, 'archives', baker(hq));
    expect(both2.end?.dest).toBe('hq');
    expect(both2.worth).toBe(Math.max(ask(hq, 'archives', baker(hq, ['hq'])).worth, ask(hq, 'archives', baker(hq, ['rd'])).worth));
  });

  it('M6: a toll in one destination\'s root; 1 stealth credit pays the redirect (0 left), with none the run stays', () => {
    // Manegarm Skunkworks in HQ's root: "Whenever the Runner approaches this server, end the run unless they either spend
    // [click][click] or pay 5[credit]" (6.9.4g, HQ's approach after the redirect)
    const s = board(1, 3);
    installCorpForTest(s, MANEGARM, 'hq', true);
    const a = ask(s, 'archives', baker(s, ['hq']));
    expect(a.end?.dest).toBe('hq');
    expect(a.end?.stealth).toBe(0);
    const at = a.line.findIndex(x => x.kind === 'redirect');
    const toll = a.line.findIndex(x => x.kind === 'toll' && x.ice === 'hq^0');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(toll).toBeGreaterThan(at);
    // Paid in clicks: Baker's run took 1 of 4, the toll 2 of the 3 left (or 5 credits from the pool)
    const answer = a.line[toll];
    if (answer.kind === 'toll' && answer.answer === 'clicks') expect(a.end?.clicks).toBe(1);
    const dry = board(0, 3);
    installCorpForTest(dry, MANEGARM, 'hq', true);
    const d = ask(dry, 'archives', baker(dry, ['hq']));
    expect(d.end?.dest).toBeUndefined();
    expect(d.line).toContainEqual({ kind: 'redirect', server: null });
    expect(d.line.some(x => x.kind === 'toll' && x.ice.startsWith('hq^'))).toBe(false);
  });

  it('Maintenance Access: forced to HQ (no stay, no step), HQ\'s tolls charged, Archives\' never (6.9.4g)', () => {
    const s = board(0, 3);
    installCorpForTest(s, MANEGARM, 'hq', true);
    const o = runEventOptions(MAINTENANCE_ACCESS, s);
    expect(o.redirect).toEqual({ at: 'archives', to: ['hq'], forced: true });
    expect(o.breachAs).toBeUndefined();
    const a = ask(s, 'archives', o);
    expect(a.end?.dest).toBe('hq');
    expect(a.line.some(x => x.kind === 'redirect')).toBe(false);
    expect(a.line.some(x => x.kind === 'toll' && x.ice === 'hq^0')).toBe(true);
    // The toll in Archives' root instead: the run never approaches Archives, so none is charged
    const t = board(0, 3);
    installCorpForTest(t, MANEGARM, 'archives', true);
    const b = ask(t, 'archives', runEventOptions(MAINTENANCE_ACCESS, t));
    expect(b.end?.dest).toBe('hq');
    expect(b.line.some(x => x.kind === 'toll')).toBe(false);
  });

  it('K2: rezLine on a Baker run the walk redirects to R&D breaches R&D (the Corp\'s port reads gotIn there)', () => {
    let s = board(1, 0);
    const use = getLegalActions(s, 'runner').find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === s.runner.rig.programs.find(c => c.cardCode === BAKER)!.instanceId)!;
    s = executeAction(s, use);
    // Methuselah's run-begin offer (6.9.1c): no hardware trashed
    s = answer(s, { kind: 'effect_cards', cardInstanceIds: [] });
    expect(s.activeRun?.server).toBe('archives');
    expect(s.pendingPrompts).toHaveLength(0);
    const l = inDecision(s, 'corp', () => rezLine(s));
    if (!('line' in l)) throw new Error(`refused: ${l.refused}`);
    expect(l.end.dest).toBe('rd');
    expect(l.breachAs).toBe('rd');
  });

  // M4 (commit 2): Baker's prompt is answered by the walk's line, asked at the redirect's node (walkView's `redirect` entry,
  // Traversal.fromRedirect; walkTranslate maps the line's redirect step to the option by id), not by the prompt chain's
  // dealt sample. NRDB 2001 T12 (Sourdough Starter, saved on ad1428e5 by scripts/runner-rework/rd2c2/baker-prompt.ts):
  // 1 stealth credit, Archives' face-up cards hold no agenda. The walk: R&D 3.04, HQ 1.81, stay on Archives 1.00, so R&D
  // (asked not-wary; the wary walk play asks, the only one since tuning.wary folded in cleanup lane 1, reads R&D 2.63).
  // Before 2c-2 the chain answered "no" from one dealt R&D (Archives 25.27, R&D 21.96, HQ 21.77 on its board scale;
  // r-d/2c2/baker-prompt-2001-t12.txt): R-230's Baker case
  // Zone odds (hiddenPool.ts zoneAgendas): the Corp at 5 points with 3 cards in HQ, 0.77 of HQ's 2 unseen cards are
  // agendas by the count (0.38 a card, R&D 0.15, pooled 0.16), and the walk's line is HQ; the prompt is answered from it.
  // HQ's seen-not-sure card conditioned on its seen code (hiddenPool.ts zoneAgendas over hqMaybe; the Runner saw Tatu-Bola
  // there, still there at 0.6): HQ's 2 unseen cards hold 0.41 agendas (0.20 a card, R&D 0.16; HQ really holds none), so
  // the walk's line is R&D again and the prompt is answered from it
  it('M4: Baker\'s prompt on NRDB 2001 T12 is answered from the walk\'s line: R&D', () => {
    const s = JSON.parse(readFileSync(new URL('./fixtures/rd2c2/baker-2001-t12.json', import.meta.url), 'utf8')) as GameState;
    const view = runnerDecisionView(s);
    const a = asSide('runner', () => inDecision(view, 'runner', () => runLine(view, 'archives', inRunOptions(view, undefined))));
    expect(a.line).toEqual([{ kind: 'redirect', server: 'rd' }]);
    // Learned round 1 part 7 (pin-gate triage V #15): still R&D; the line's worth under the Runner's shipped round 1 table is
    // 1.32 (2.63 at round 0). Learned round 2 (triage V): still R&D, 1.33 under the round 2 table
    // Zone odds: HQ's line is worth 3.03. The damage clock's certain hits: 2.97, the Runner knows the advanced Clearinghouse
    // (1 net damage when the Corp's turn begins) and the line's damage is priced on the grip less that hit. The played cards
    // weighing in the HQ count (hiddenPool.ts PLAYED_CARDS_WEIGHT): 1.75, still the redirect to HQ. The clock
    // on the Corp's hand chance: 1.87, still the redirect to HQ. HQ cards seen but no longer sure in the clock (hiddenPool.ts
    // hqMaybe): 1.90, still the redirect to HQ. HQ's seen-not-sure card conditioned on its code (zoneAgendas over hqMaybe):
    // the redirect to R&D, 1.50
    expect(a.worth).toBeCloseTo(1.4967, 3);
    const pick = createAgent('runner', 'normal').chooseAction(structuredClone(s));
    expect(pick).toMatchObject({ type: 'RESOLVE_PROMPT', choice: { kind: 'effect_choice', optionId: 'rd' } });
  });

  // Commit 3 (red team S4): in the run, the server it breaches is breachedServer's (runs.ts: breachInstead, else the
  // engine's runDestination, HQ while Maintenance Access's redirect is ahead), read by runRestWorth, accessCredits and
  // creditsAhead's toll, so the in-run readers agree with the walk's planned destination
  it('breachSeam: a Maintenance Access run on its Archives ice breaches HQ, and pays HQ\'s toll, not Archives\'', () => {
    const maRun = (tollAt: string): GameState => {
      let s = board(0, 3);
      installIceForTest(s, GRUBBER, 'archives', false);
      installCorpForTest(s, MANEGARM, tollAt, true);
      s = executeAction(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: giveCard(s, 'runner', MAINTENANCE_ACCESS) });
      s = structuredClone(s);
      s.activeRun!.phase = 'approach_ice';
      s.activeRun!.icePosition = 0;
      s.runner.clicks = 1; // Manegarm's [click][click] out of reach: its 5 credits are the toll
      return s;
    };
    const s = maRun('hq');
    expect(s.activeRun?.server).toBe('archives');
    expect(breachedServer(s.activeRun!)).toBe('hq');
    expect(creditsAhead(s)).toBe(5);
    expect(creditsAhead(maRun('archives'))).toBe(0);
    // The rest of the run is HQ's breach (three 3-point agendas), not Archives' (nothing in it)
    const rest = inDecision(s, 'runner', () => runRestWorth(s));
    const plain = structuredClone(s);
    plain.activeRun!.runFlags = {};
    expect(rest).toBeGreaterThan(inDecision(plain, 'runner', () => runRestWorth(plain)));
  });

  it("K1: the Corp's hold on a Baker board is the Corp's own walk (no redirect read): unchanged by 2c-2", () => {
    const s = board(1, 3);
    installIceForTest(s, GRUBBER, 'hq');
    installIceForTest(s, GRUBBER, 'rd');
    const holds = inDecision(s, 'corp', () => ['archives', 'hq', 'rd'].map(id => {
      const h = serverHold(s, id, { when: 'runnerTurn' });
      return [h.holds, h.rezCost, h.need, h.margin];
    }));
    expect(holds).toEqual(K1_BASE);
  });
});

// serverHold's answers on the K1 board at the commit before 2c-2's commit 1 (ad1428e5): [holds, rezCost, need, margin] for
// Archives, HQ, R&D (Grubber holds neither central against the Runner's 5 credits: need 5)
const K1_BASE = [[false, Infinity, 0, -8], [false, Infinity, 5, -3], [false, Infinity, 5, -3]];
