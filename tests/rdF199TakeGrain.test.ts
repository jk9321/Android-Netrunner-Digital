/**
 * F199 option 3c (tracker F199; brief runner-rework/briefs/rd-f199-opt3-take-grain.md rev 0 + rulings; red team
 * adversarial/2026-12-04-rd-f199-opt3 B1, B2, M1, M3): a declared approximation, folded 2026-12-04. At a Corp trash take in the
 * Runner's walk ("Trash 1 installed Runner card", Ansel; "trash 1 installed program", Bumi, Ballista) the cards the walk
 * reads (breakers, counter and host cards) are all walked; the free cards (read only as gone) one per scope class, the
 * highest by loss price. No rules change: the take is still the Corp's choice of the card worst for the Runner (row 2 off,
 * ruling 6), read at a coarser grain. The pins: the saved board of deal 1142 T13 (the trace's), and the red team's boards
 * where the take decides the line or the Corp's rez, each with free cards added so the grain fires: 3c gives beta's answer.
 * Beta's answers (every card walked, beta 6c659d72 with the switch off, before the fold) are written constants in
 * fixtures/rdF199/beta-answers.json: worth, line, end board and the walk's end boards per board. savedRemote2 recorded again at
 * learned round 1 part 2 (the walk reads LEO's trashed bioroid at iceWorth, not a flat 1: the line breaks all three
 * subroutines and the Corp lets the run go, worth -2.23 to -1.73); its end boards as before.
 * Learned round 1 part 7 (pin-gate triage V; Corp triage, R-D's file): every board's worth recorded again under the Runner's
 * shipped round 1 table (the grain's walk; its line and end board are the fixture's on every board, so only the worths move:
 * savedHq -3.08 to -3.76, savedRemote2 -1.73 to -2.63, A1, C1, D1, ballista1/2, M1); lines, ends and end boards as before.
 * Learned round 2 (pin-gate triage V): every board's worth recorded again under the Runner's round 2 table (savedHq -3.76 to
 * -3.07, savedRemote2 -2.63 to -1.72, A1 -5.54 to -7.5, C1, D1, ballista1/2, M1); lines, ends and end boards as before.
 * The damage clock on the Corp's hand chance: D1 -8.544 to -8.282; every other board, line, end and end-board count as before.
 * runSuccess on the Runner's own way past (effectValues.ts passOdds on runs.ts runPrices): D1 -8.282 to -8.310 (the rig's
 * run cards read the servers' new odds); every other board, line, end and end-board count as before.
 * R-400 (the trap share is the access traps; the core deck's Clearinghouse is an asset to trash): D1 -8.310 to -8.199;
 * every other board, line, end and end-board count as before.
 * The trashed breaker at the coverage the rig loses with it (subroutineCosts.ts trashedCardCost, the walk's breaker): ballista1/2
 * -8.25 to -16.81 (Cleaver, the sole fracter, taken); every other board, line, end and end-board count as before.
 * A rezzed payout card at payoutWorth (corpCardWorth): savedRemote2 -1.72 to -2.72, its root a rezzed Regolith with 15 credits;
 * every other board, line, end and end-board count as before.
 * Damage "when your turn begins" out of the Runner's own turn (answers.ts turnStartDamage; the core deck's Clearinghouse):
 * D1 -8.199 to -8.104; every other board, line, end and end-board count as before.
 * Botulus priced once, by its host's ice (iceValues.ts standingCost, trojanRelief); on the saved board its host is on a server
 * the Runner has little to run for): savedHq -3.072 to -3, savedRemote2 -2.722 to -2.625, D1 -16.595 to -15.893; every other
 * board, line, end and end-board count as before.
 * The Runner's own run averages (effectValues.ts RUNNER_PACE): D1 -15.893 to -15.988; every other board, line, end and
 * end-board count as before.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cardDef, createCardInstance, executeAction, type GameState } from '../src/core';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { asSide, withParams } from '../src/ai/pricing';
import { ROUND_0_TABLE } from '../src/ai/params';
import { runLine } from '../src/ai/runner/runLine';
import { walkTakes, walkWork } from '../src/ai/walk/traversal';
import { installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';

const BETA: Record<string, { worth: number; endBoards: number; line: unknown; end: unknown }> = JSON.parse(
  readFileSync(new URL('./fixtures/rdF199/beta-answers.json', import.meta.url), 'utf8'),
);
const saved = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/rdF199/leo-1142-t13.json', import.meta.url), 'utf8'));
const ANSEL = '30038', BUMI = '35041', BALLISTA = '30062', PALISADE = '30072';
const UNITY = '30026', CLEAVER = '30006', MAYFLY = '30032', DZMZ = '30022', COOKBOOK = '30009', VERBAL = '30034', GOURMAND = '35007', LEECH = '30008';

/** A remote (agenda root) behind `ice` (inner first), the Runner's rig `rig` in order (the red team's probes/boards.ts). */
function board(ice: string[], rig: string[], set: (s: GameState) => void): GameState {
  const s = newGame();
  const hqIce = s.corp.hq.filter(c => cardDef(c).type_code === 'ice');
  s.corp.hq = s.corp.hq.filter(c => cardDef(c).type_code !== 'ice');
  s.corp.rd.push(...hqIce);
  for (const code of ice) {
    const id = installIceForTest(s, code, 'remote-9');
    s.corp.servers['remote-9'].ice.find(x => x.instanceId === id)!.runnerKnows = true;
  }
  installCorpForTest(s, '30036', 'remote-9');
  startRunnerTurn(s);
  for (const code of rig) {
    const c = createCardInstance(s, code);
    c.isRezzed = true;
    const t = cardDef(c).type_code;
    (t === 'program' ? s.runner.rig.programs : t === 'hardware' ? s.runner.rig.hardware : s.runner.rig.resources).push(c);
    if (t === 'program') s.runner.memoryUnitsUsed += cardDef(c).memory_cost || 0;
  }
  set(s);
  return s;
}
const short = (s: GameState) => {
  s.runner.clicks = 2;
  s.runner.credits = 5;
};
const advanced = (s: GameState) => {
  short(s);
  s.corp.servers['remote-9'].root[0].advancementCounters = 3;
};

function ask(s: GameState, server: string) {
  const d0 = walkTakes.dropped;
  const w0 = walkWork.w;
  const a = asSide('runner', () => runLine(structuredClone(s), server));
  return { a, dropped: walkTakes.dropped - d0, w: walkWork.w - w0 };
}
/** The grain gives beta's worth, line and end board (`BETA[name]`); returns the grain's count of cards not walked. */
function same(name: string, s: GameState, server = 'remote-9'): number {
  const on = ask(s, server);
  const beta = BETA[name];
  expect(on.a.worth).toBe(beta.worth);
  expect(on.a.line).toEqual(beta.line);
  expect(on.a.end).toEqual(beta.end);
  expect(on.w).toBeLessThanOrEqual(beta.endBoards);
  return on.dropped;
}

describe('F199 option 3c: the Corp take walks the free cards at a coarser grain', () => {
  it('the saved board (deal 1142 T13): HQ keeps worth and line to the bit, 10,311 end boards against 26,968', () => {
    expect(BETA.savedHq.endBoards).toBe(26968);
    expect(BETA.savedHq.worth).toBe(-3);
    const on = ask(saved(), 'hq');
    expect(on.w).toBeLessThanOrEqual(11000);
    expect(on.dropped).toBeGreaterThan(0);
    expect(on.a.worth).toBe(BETA.savedHq.worth);
    expect(on.a.line).toEqual(BETA.savedHq.line);
    expect(on.a.end).toEqual(BETA.savedHq.end);
    expect(same('savedRemote2', saved(), 'remote-2')).toBeGreaterThan(0);
  }, 60_000); // 10,311 end boards on the saved board

  it("red team B1's boards, free cards added: beta's answer where the breaker taken decides the run (A1, C1, D1, B1)", () => {
    // A1: Ansel 1.0 outside Palisade, [Unity, Cleaver] first in the rig (3b took Unity by install order and got in)
    expect(same('A1', board([PALISADE, ANSEL], [UNITY, CLEAVER, DZMZ, COOKBOOK, VERBAL], advanced))).toBeGreaterThan(0);
    // C1: Mayfly first (3b "took" Mayfly)
    expect(same('C1', board([PALISADE, ANSEL], [MAYFLY, CLEAVER, UNITY, DZMZ, COOKBOOK], advanced))).toBeGreaterThan(0);
    // D1: Bumi 1.0 takes a program; the free cards are no programs, so nothing is dropped and the answer is beta's
    expect(same('D1', board([PALISADE, BUMI], [UNITY, CLEAVER, DZMZ, COOKBOOK], advanced))).toBe(0);
  });

  it('the deciding line holds the take (Ballista: the Corp trashes Cleaver), a free program dropped, the answer beta\'s', () => {
    for (const [name, rig] of [['ballista1', [UNITY, CLEAVER, GOURMAND, LEECH]], ['ballista2', [CLEAVER, UNITY, LEECH, GOURMAND]]] as const) {
      const s = board([PALISADE, BALLISTA], [...rig], short);
      expect(same(name, s)).toBeGreaterThan(0);
      const line = ask(s, 'remote-9').a.line;
      const take = line.find(x => x.kind === 'corp' && x.what === 'takes');
      expect(take && take.kind === 'corp' && cardDef(s.runner.rig.programs[take.choice as number]).title).toBe('Cleaver');
    }
  });

  it('M1: one free card per scope class (Ansel takes any card, Bumi a program): a free program stays beside a free resource', () => {
    expect(same('M1', board([PALISADE, BUMI, ANSEL], [UNITY, CLEAVER, GOURMAND, COOKBOOK, DZMZ], advanced))).toBeGreaterThan(0);
  });

  // Red team B2's board R1, free cards added
  const boardR1 = () => board([PALISADE, ANSEL], [UNITY, CLEAVER, GOURMAND, LEECH, DZMZ], st => {
    advanced(st);
    st.corp.credits = 10;
    // Re-counted run pace: at the red team's 5 credits the Runner makes no run on this board (either table),
    // so the Corp's rez is never asked; at 8 credits it runs, and the Corp's answers are the ones recorded below
    st.runner.credits = 8;
    const sv = st.corp.servers['remote-9'];
    sv.ice[1].isRezzed = false;
    sv.ice[1].runnerKnows = false;
    for (const id of ['hq', 'rd']) st.corp.servers[id].ice.push(...[0, 1].map(k => ({ ...structuredClone(sv.ice[0]), instanceId: `${sv.ice[0].instanceId}-${id}${k}` })));
  });
  const turnR1 = (s: GameState) => {
    const d0 = walkTakes.dropped;
    const g = new GameRunner(structuredClone(s), { runner: createAgent('runner', 'normal'), corp: createAgent('corp') });
    const log: string[] = [];
    for (let k = 0; k < 3000 && g.state.turnNumber === s.turnNumber && !g.state.winner; k++) {
      const before = g.state;
      if (!g.step()) break;
      if (before.corp.credits !== g.state.corp.credits || before.runner.score !== g.state.runner.score) log.push(`${g.state.corp.credits}/${g.state.runner.score}`);
    }
    return { log, programs: g.state.runner.rig.programs.map(c => c.cardCode), dropped: walkTakes.dropped - d0 };
  };

  it("red team B2's board R1, free cards added: the Corp's rez of Ansel and the Runner's turn are beta's", () => {
    // Under the shipped tables the Corp rezzes Ansel to protect the agenda, Ansel trashes Cleaver, the take grain fires,
    // and nothing is stolen. The Runner draws, then plays Tread Lightly into the run (since R-333's HQ count, and still at
    // the pool's odds, hiddenPool.ts zoneAgendaOdds; it clicked for a credit and ran before), so the rez costs 9: 10 -> 1
    const r1 = turnR1(boardR1());
    expect(r1.log).toEqual(['1/0']);
    expect(r1.programs).toEqual([UNITY, GOURMAND, LEECH]);
    expect(r1.dropped).toBeGreaterThan(0);
  }, 60_000); // a whole Runner and Corp turn

  // F311 (the Corp missed rezzes that stop a steal): read at round 0 (withParams), the Runner runs the remote without Tread
  // Lightly (the run is made here: at round 0 the Runner installs Docklands Pass and runs HQ on this board) and the Corp rezzes Ansel (10 -> 4), so nothing is stolen and the Runner keeps its programs. It passed Ansel before:
  // its run-ending subroutine costs the Runner no credits (a bioroid's click break), which simpleCorp.ts runRez now
  // counts as a toll.
  it('F311: at round 0 the Corp rezzes Ansel (10 -> 4) and the Runner steals nothing', () => {
    const run = (s: GameState) => executeAction(s, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote-9' });
    const r0 = withParams(ROUND_0_TABLE, () => turnR1(run(boardR1())));
    expect(r0.log).toEqual(['4/0']);
    expect(r0.programs).toEqual([UNITY, CLEAVER, GOURMAND, LEECH]);
    expect(r0.dropped).toBeGreaterThan(0);
  }, 60_000);
});
