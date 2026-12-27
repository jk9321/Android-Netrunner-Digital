/**
 * The R-D checkpoint fix round, the Runner's fixes (brief netrunner-ai/runner-rework/briefs/rd-cp-fix.md rev 1; red team
 * adversarial/2026-12-03-rd-cp-fix/findings.md). Section A: R-239. Sections B and E add their pins below.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { type GameAction, type GameState, activePrompt, createCardInstance, executeAction, getCardDefinition, getLegalActions } from '../src/core';
import { simulate } from '../src/ai/promptOutcome';
import { runLine } from '../src/ai/runner/runLine';
import { gatherRun } from '../src/ai/runner/walkView';
import { inRunOptions } from '../src/ai/runner/inRun';
import { serverValueWin } from '../src/ai/breachWorth';
import { type BreachPurse } from '../src/ai/accessPrices';
import { stealWinWorth } from '../src/ai/valueModel';
import { newGame } from './helpers';
import { inDecision } from './helpers/pricing';
import { asSide } from '../src/ai/pricing';

type Ranked = { action: GameAction; score: number }[];
const load = <T>(name: string): T => JSON.parse(readFileSync(new URL(`./fixtures/rd-cp/${name}.json`, import.meta.url), 'utf8'));
const rank = (s: GameState): Ranked => asSide('runner', () => (createAgent('runner', 'normal') as unknown as { rankMainActions(s: GameState): Ranked }).rankMainActions(s));
const same = (a: GameAction, b: GameAction) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A, R-239 (tracker R-239; the A7 ruling, R-C1 CP2 O rev 1 S3): NRDB g3 deal 1183 (Totes Undefeated Leo v Trick Shot
 * Zahya) at 0176074, T6, 1 click, 8 credits. remote-2 is iceless, its root a rezzed Regolith Mining License with 3 credits.
 * Hannah "Wheels" Pilintra's "[click]: Gain [click]. Run a remote server" spends no net click, and the breach nets 0 (the
 * trash's 2.75 against its 3), so its row scored exactly 0 and topped a board where every click action is below 0.
 * No rules change: AI scoring only (a card's "run a server", 6.1.4).
 */
describe('R-239: a free card-begun run that buys nothing is not offered', () => {
  const board = load<{ action: GameAction; state: GameState }>('r239-1183-t6');
  const hannah = board.action;
  // R-D Part 5 (R-193): Clean Getaway's 6 now sits on its success end board, and at 8 credits with 1 click it is the board's
  // pick (it nets 4 for the click). These pins are about Hannah's free run, so they read the grip without it; the full grip's
  // pick is pinned below as Part 5's
  const CLEAN_GETAWAY = '35014';
  const noGetaway = (s: GameState): GameState => ({ ...s, runner: { ...s.runner, grip: s.runner.grip.filter(c => c.cardCode !== CLEAN_GETAWAY) } });
  const withRegolith = (credits: number): GameState => {
    const s = structuredClone(board.state);
    for (const c of s.corp.servers['remote-2'].root) if (c.tokens?.credit !== undefined) c.tokens.credit = credits;
    return noGetaway(s);
  };

  it('1183 T6: Hannah\'s run is -Infinity, and the pick is a click action', () => {
    const ranked = rank(noGetaway(structuredClone(board.state)));
    expect(ranked.find(r => same(r.action, hannah))?.score).toBe(-Infinity);
    // A basic click action (one card fewer in the grip, the draw is now the pick over the credit; both below 0)
    expect(['GAIN_CREDIT', 'DRAW_CARD']).toContain(ranked[0].action.type);
    // Learned round 1 part 7 (pin-gate triage V #21): under the Runner's shipped round 1 table the click action scores 0.43
    // (hand group x1.41), above 0 (below 0 at round 0); the pin is Hannah's run cut, and a click action the pick. Learned
    // round 2 (triage V): 0.87 under the round 2 table. Zone odds (hiddenPool.ts zoneAgendas): 0.53; re-counted run
    // pace: 0.07; the played cards weighing in the HQ count (hiddenPool.ts PLAYED_CARDS_WEIGHT): 0.20; R-476 (the pool's
    // odds for HQ and R&D, hiddenPool.ts zoneAgendaOdds; HQ's one card is in truth no agenda): 0.83
    expect(ranked[0].score).toBeCloseTo(0.8300, 3);
    // The full grip (R-D Part 5): Hannah's run stays cut, and Clean Getaway is the pick, above 0
    const full = rank(structuredClone(board.state));
    expect(full.find(r => same(r.action, hannah))?.score).toBe(-Infinity);
    const top = full[0].action as { type: string; cardInstanceId?: string };
    expect(board.state.runner.grip.find(c => c.instanceId === top.cardInstanceId)?.cardCode).toBe(CLEAN_GETAWAY);
    // Learned round 1 part 7 (triage V #21): still the pick, scoring -0.48 under the shipped round 1 table (above 0 at round 0);
    // learned round 2 (triage V): -0.04; zone odds: -0.38; re-counted run pace: -0.84; the played cards weighing in the HQ
    // count (hiddenPool.ts PLAYED_CARDS_WEIGHT): -0.71; R-476 (the pool's odds for HQ and R&D): -0.08; R-472 (every unseen
    // Archives card at the open Archives share): 0.06
    expect(full[0].score).toBeCloseTo(0.0645, 3);
  });

  // The rezzed Regolith is worth what it still pays the Corp at the wait (corpCardWorth reads payoutWorth): three takes
  // left (9 credits) are the fewest that pay for the 3-credit trash. At 9 the run is kept and worth its 0.825, but under
  // the pool's odds for HQ and R&D (hiddenPool.ts zoneAgendaOdds) the draw prices 0.830 and edges it: a near tie the cut
  // does not decide
  it('the twin with a breach worth something keeps the run: the pick at Regolith 12, kept second at 9 a hair under the draw', () => {
    const ranked = rank(withRegolith(12));
    expect(same(ranked[0].action, hannah), 'Regolith 12').toBe(true);
    expect(ranked[0].score).toBeGreaterThan(0);
    const at9 = rank(withRegolith(9));
    expect(at9[0].action.type, 'Regolith 9').toBe('DRAW_CARD');
    expect(same(at9[1].action, hannah), 'Regolith 9').toBe(true);
    expect(at9[1].score).toBeCloseTo(0.825, 3);
  });

  it('the control: a card-begun run that spends a click keeps its negative score (the cut reads spendsClick)', () => {
    const ranked = rank(structuredClone(board.state));
    const s = board.state;
    const bahia = ranked.find(r => 'cardInstanceId' in r.action && s.runner.grip.some(c => c.instanceId === (r.action as { cardInstanceId: string }).cardInstanceId && getCardDefinition(c.cardCode).title === 'Bahia Bands'));
    expect(bahia, 'Bahia Bands in the grip').toBeDefined();
    expect(bahia!.score).toBeLessThan(0);
    expect(Number.isFinite(bahia!.score)).toBe(true);
  });
});

/**
 * B (audit AI-RD2B-ARCHIVES-WIN-SET; red team R5): the Archives set through the steal set's owner (stealSet). Each step reads
 * the purse and the grip the steps before it left (1.16.10, 10.4.4), only the steal that reaches 7 wins (10.3.1c) before its
 * damage (10.3.1a), and the Runner picks the order (7.3.2) and may decline a payable cost (1.16.10a).
 * Méliès City Luxury Line (36026, 3 points, "spend [click]" to steal); Fujii Asset Retrieval (34040, 3 points, 2 net damage
 * when stolen).
 */
describe('B: the Archives steal set', () => {
  const MELIES = '36026';
  const FUJII = '34040';
  const archives = (score: number, codes: string[], grip: number, clicks: number) => {
    const s = newGame(7);
    s.runner.score = score;
    s.corp.score = 0;
    s.runner.grip = s.runner.grip.slice(0, grip);
    const cards = codes.map(c => Object.assign(createCardInstance(s, c), { faceUp: true }));
    s.corp.archives.faceUp = cards;
    s.corp.archives.faceDown = [];
    s.corp.servers.archives.root = [];
    const purse: BreachPurse = { pool: 3, runOnly: 0, fund: 0, clicks, keptRates: [] };
    return inDecision(s, 'runner', () => ({ s, ...serverValueWin(s, 'archives', 0, undefined, { purse }, grip), win7: stealWinWorth(s, 'runner') }));
  };

  it('two Méliès with 1 click: one steal, no win; with 2 clicks the win, less the first steal\'s click', () => {
    const one = archives(3, [MELIES, MELIES], 5, 1);
    expect(one.win).toBe(0);
    expect(one.value).toBeGreaterThan(0);
    expect(one.value).toBeCloseTo(archives(3, [MELIES], 5, 1).value, 9); // one steal's worth, the second unpaid
    const two = archives(3, [MELIES, MELIES], 5, 2);
    expect(two.win).toBe(1);
    expect(two.value).toBeLessThan(two.win7);
    expect(two.value).toBeGreaterThan(two.win7 - 3);
  });

  it('two Fujii from 1 point: grip 1 flatlines on the first steal (no win); grip 3 wins, less the first steal\'s damage', () => {
    const one = archives(1, [FUJII, FUJII], 1, 1);
    expect(one.win).toBe(0);
    expect(one.value).toBeLessThan(0); // the forced first steal's flatline, priced by the steal's owner (damageWorth)
    const three = archives(1, [FUJII, FUJII], 3, 1);
    expect(three.win).toBe(1);
    expect(three.value).toBeLessThan(three.win7);
  });

  it('Fujii + Méliès from 1 point, grip 1: Méliès first (its click paid), then Fujii wins (R5); with no click, Fujii alone flatlines', () => {
    expect(archives(1, [FUJII, MELIES], 1, 1).win).toBe(1);
    expect(archives(1, [FUJII, MELIES], 1, 0).win).toBe(0);
  });

  it('a one-agenda set at match point is the win (control)', () => {
    const one = archives(4, [FUJII], 1, 1);
    expect(one.win).toBe(1);
    expect(one.value).toBeCloseTo(one.win7, 9);
  });
});

/**
 * E (the joint hunt's finding 1, adversarial/2026-12-03-joint-rd-hunt/findings.md; the hunt's fix (b); red team R1-R4): the
 * rerun after a stopper's end (2e's C1) after a card-begun run too, as a new run (5.2.7f) with none of the first run's
 * facts. Alarm Clock (34078): "When your turn begins, you may run HQ. The first time you encounter a piece of ice during that
 * run, you may bypass it." LEO Construction: Labor Solutions (the Corp's identity, inst-1) ends a run by trashing a bioroid
 * once a turn. Boards: the hunt's states (its turn-start Alarm prompt open), with the Runner's saved memory.
 * Rules: 5.2.7f (a run is a new action), 6.9.4e, 6.9.4g, 9.2.8, 6.1.4, 10.6.3b (the fund).
 */
describe('E: Alarm Clock against LEO, the rerun after a card-begun run', () => {
  type Hunt = { state: GameState; memory?: [string, unknown][] };
  const LEO = 'ability:inst-1:0';
  const DOCKLANDS = '30013';
  const answer = (f: Hunt): string => {
    const agent = createAgent('runner', 'normal') as unknown as { memory?: Map<string, unknown>; chooseAction(s: GameState): GameAction };
    for (const [k, v] of f.memory ?? []) agent.memory?.set(k, v);
    const a = agent.chooseAction(structuredClone(f.state)) as { choice?: { optionId?: string } };
    return a.choice?.optionId ?? '';
  };
  /** The yes answer's begun run, and its line on HQ (the run under way's question). */
  const yesLine = (s: GameState) => {
    const p = activePrompt(s)!;
    const after = simulate(s, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'effect_choice', optionId: 'yes' } } as GameAction)!;
    return inDecision(after, 'runner', () => runLine(after, 'hq', {}));
  };
  const steps = (l: { line: { kind: string }[] }) => l.line.map(x => x.kind);

  // Learned round 1 part 2 (rev 1 S4 (i)): the walk reads LEO's trashed bioroid at its iceWorth in the Runner's view (Brân
  // 4.75, was a flat 1), so with the rerun to come LEO's end is the Corp's loss and its worst case for the Runner is to let
  // the run go (as the Corp's own rerun gate keeps LEO, F195). The rerun after a card-begun run stays pinned by 6b and
  // rdPart5Payoff P3, on boards where LEO's end is still the worst case
  const letGo = (l: { line: { kind: string; what?: string; choice?: unknown }[] }) => l.line.some(x => x.kind === 'corp' && x.what === 'stop' && x.choice === 'x');
  // Learned round 2 (pin-gate triage D): under the Runner's round 2 table Alarm Clock's free HQ run is taken on this board
  // again (round 0's answer; round 1 declined it: clicks and access were worth less than draws); the yes line's shape
  // stays pinned. R-476 (HQ at the pool's odds, hiddenPool.ts zoneAgendaOdds, 0.30 a card): the yes line's breach
  // (2.80) no longer pays for its click (2.81), so the answer is no by 0.008; the line's shape is unchanged. In truth HQ
  // holds 3 agendas in its 5 cards here (R&D 2 of 12), so yes is the better answer, in 1 and in its twin 2: a change that
  // brings it back is an improvement, not a failure
  it('1. aln815-T14 (Brân alone on HQ): no by a hair at the pool\'s odds, and the yes line is bypass, the Corp lets the run go (part 2), the breach', () => {
    const f = load<Hunt>('aln815-T14-n');
    expect(answer(f)).toBe('no');
    const l = yesLine(f.state);
    expect(l.reaches).toBe(true);
    expect(l.end?.reran).toBeUndefined();
    expect(steps(l)).toEqual(['bypass', 'corp']);
    expect(letGo(l)).toBe(true);
  }, 300_000);

  it('2. its twin with LEO spent: no as in 1 (R-476), and the yes line is the line with no stoppers read', () => {
    const f = load<Hunt>('aln815-T14-n');
    const s = { ...f.state, turnFlags: { ...f.state.turnFlags, [LEO]: 1 } };
    expect(answer({ ...f, state: s })).toBe('no');
    const p = activePrompt(s)!;
    const after = simulate(s, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'effect_choice', optionId: 'yes' } } as GameAction)!;
    const a = inDecision(after, 'runner', () => runLine(after, 'hq', {}));
    const none = inDecision(after, 'runner', () => runLine(after, 'hq', { noStoppers: true }));
    expect(a.end?.stop).toBeUndefined();
    expect(a.worth).toBe(none.worth);
    expect(a.line).toEqual(none.line);
  }, 300_000);

  it('3. aln859-T13 (Bumi rezzed, Brân unrezzed): yes', () => {
    expect(answer(load<Hunt>('aln859-T13-n'))).toBe('yes');
  }, 300_000);

  // Red team R4: the reason, not the answer. Two rezzed bioroids and no breaker: after the break and the rerun's click no
  // click is left for the other bioroid, so the yes line cannot reach HQ this turn. The answer then rests on fix (a)'s price
  // of a bioroid LEO trashes (corpCardValue), which learned round 1 revisits. With the played cards weighing in the HQ count
  // (hiddenPool.ts PLAYED_CARDS_WEIGHT) the Runner reads 0.22 agendas in HQ's 2 unseen cards (0.47 at weight 0), so the
  // breach is priced below LEO's end with a bioroid trashed (line worth -0.59 v 0.28): the Corp's worst case for the Runner
  // is to let the run go (as in 1), the line reaches, and the free run was declined. R-476 (HQ at the pool's odds,
  // hiddenPool.ts zoneAgendaOdds: 0.17 a card, 0.34 in the 2 unseen): the breach now prices above LEO's end, the Corp's
  // worst case for the Runner is LEO's stop (as in 4b), and the free run is taken (line 0.08). In truth HQ's 2 cards hold
  // no agenda (R&D 4 of 25), so no is the better answer: a change that brings it back is an improvement, not a failure
  // The control's board without its Docklands Pass: the bioroid price above is what it pins
  const withoutDocklands = (f: Hunt): Hunt => {
    const s = structuredClone(f.state);
    s.runner.rig.hardware = s.runner.rig.hardware.filter(c => c.cardCode !== DOCKLANDS);
    return { ...f, state: s };
  };
  it('4. control, aln859-T14 (Bumi and Brân rezzed, no breaker): the Corp stops the run with LEO, and the answer is yes', () => {
    const f = withoutDocklands(load<Hunt>('aln859-T14-n'));
    const l = yesLine(f.state);
    expect(l.reaches).toBe(false);
    expect(steps(l)).toEqual(['bypass', 'break', 'corp']);
    expect(letGo(l)).toBe(false);
    expect(l.worth).toBeCloseTo(0.0842, 3);
    expect(answer(f)).toBe('yes');
  }, 300_000);

  // The same board as recorded, with the Runner's Docklands Pass: this turn's first HQ breach accesses 1 more card (rules
  // 7.3.5b; accessPrices.ts breachAccesses reads the engine's count), so the breach is priced above LEO's end, the Corp's
  // worst case for the Runner is to stop the run with LEO, and the free run is taken
  it('4b. aln859-T14 as recorded (Docklands Pass in the rig): the Corp stops the run with LEO, and the answer is yes', () => {
    const f = load<Hunt>('aln859-T14-n');
    const l = yesLine(f.state);
    expect(l.reaches).toBe(false);
    expect(steps(l)).toEqual(['bypass', 'break', 'corp']);
    expect(letGo(l)).toBe(false);
    expect(answer(f)).toBe('yes');
  }, 300_000);

  // Red team R1: the Runner's half only, on the board the Corp's rez would make (Bumi rezzed). Whether the Corp rezzes there
  // is the Corp brief's question (its C1)
  it('5. xn859-T4 with Bumi rezzed: yes, and the line is bypass Bumi, the Corp lets the run go (part 2), the breach', () => {
    const f = load<Hunt>('xn859-T4-hq-alarm');
    const s = structuredClone(f.state);
    const bumi = s.corp.servers.hq.ice.find(c => getCardDefinition(c.cardCode).title === 'Bumi 1.0')!;
    bumi.isRezzed = true;
    expect(answer({ ...f, state: s })).toBe('yes');
    const l = yesLine(s);
    expect(l.reaches).toBe(true);
    expect(l.end?.reran).toBeUndefined();
    expect(steps(l)).toEqual(['bypass', 'corp']);
    expect(letGo(l)).toBe(true);
  }, 300_000);

  // Red team R2: the rerun's breach is priced with none of the first run (its activeRun), on a live run of a card that puts
  // facts on it: Jailbreak (30028, extraAccesses), Beatriz Friere Gonzalez (34028, breachInstead R&D)
  it.each([['Jailbreak', '30028'], ['Beatriz', '34028']])('6b. a live %s run into LEO reruns, and its breach is the one with the first run\'s facts cleared', (_, code) => {
    const f = load<Hunt>('aln815-T14-n');
    const s0 = structuredClone(f.state);
    const p = activePrompt(s0)!;
    const s = structuredClone(simulate(s0, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'effect_choice', optionId: 'no' } } as GameAction)!);
    s.runner.clicks = 8; // enough to click through Brân's subroutines, so LEO's stop is the Corp's answer
    const card = createCardInstance(s, code);
    if (code === '34028') s.runner.rig.resources.push({ ...card, isRezzed: true });
    else s.runner.grip.push(card);
    const begin = getLegalActions(s, 'runner').find(a => 'cardInstanceId' in a && a.cardInstanceId === card.instanceId)!;
    let at = executeAction(s, begin);
    const ask = activePrompt(at);
    if (ask?.kind === 'effect_choice' && ask.options.some(o => o.id === 'hq')) at = executeAction(at, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: ask.id, choice: { kind: 'effect_choice', optionId: 'hq' } } as GameAction);
    expect(at.activeRun?.server).toBe('hq');
    const cleared = structuredClone(at);
    cleared.activeRun = { ...cleared.activeRun!, extraAccesses: 0, breachInstead: undefined };
    const o = inDecision(at, 'runner', () => inRunOptions(at, undefined));
    const live = inDecision(at, 'runner', () => runLine(at, 'hq', o));
    const plain = inDecision(cleared, 'runner', () => runLine(cleared, 'hq', o));
    // Zone odds (hiddenPool.ts zoneAgendas): Beatriz's breach is R&D's, read below the pool's odds on this board, and the
    // Corp lets it in (no LEO stop, no rerun); live and cleared still agree. Jailbreak's HQ breach is still stopped and rerun.
    // R-476 (R&D at the pool's odds, hiddenPool.ts zoneAgendaOdds): Beatriz's breach is stopped and rerun too; live and
    // cleared still agree
    expect(live.end?.reran).toBe(true);
    expect(live.end).toEqual(plain.end);
    expect(live.parts?.breach).toBe(plain.parts?.breach);
  }, 300_000);

  // The rez tax row (Tread Lightly, 30012: "the rez cost of each piece of ice is increased by 3 credits"): the question
  // carries the run's tax on the target, which the walk takes off a known ice's rez cost on the rerun (a new run)
  it('7. a Tread Lightly question carries its rez tax on the target for the rerun to drop; a plain one has none', () => {
    const f = load<Hunt>('aln859-T13-n');
    const p = activePrompt(f.state)!;
    const s = simulate(f.state, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'effect_choice', optionId: 'no' } } as GameAction)!;
    const tread = inDecision(s, 'runner', () => gatherRun(s, 'hq', { rezTax: 3 }));
    const plain = inDecision(s, 'runner', () => gatherRun(s, 'hq', {}));
    expect(typeof tread === 'object' && tread.target.rezTax).toBe(3);
    expect(typeof plain === 'object' && plain.target.rezTax).toBeUndefined();
  }, 300_000);
});
