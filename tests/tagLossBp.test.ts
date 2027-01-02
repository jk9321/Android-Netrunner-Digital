/**
 * ai-tag-loss-bp (brief-tag-loss-bp.md rev 2; Jeff's go 2026-11-16 22:19Z): inside the tag clock (evaluate.ts tagLoss) a
 * resource the Corp could trash is priced by its own term in the rig (addRigCard, runnerRigValue's own loop body) plus its
 * share of the combo plans (boardPlansWorth without it), not by pricing the whole rig again without it. The Corp's basic
 * action "[click], 2[credit]: Trash 1 resource. Take this action only if the Runner is tagged" (Comprehensive Rules 5.2.6g)
 * is what the clock prices; nothing here changes what it models.
 *
 * - runnerRigValue is the same number, bit for bit, as on beta fddc803 on boards from Jeff's recorded games (the loop
 *   calls the moved body with its running total). The fixture was written on beta fddc803 with WRITE_RIG_VALUES=1.
 * - With no board plan in play no plan copy is made; with one in play the plans are priced once and once per resource.
 * - Knickknack O'Brian beside Principia: the combo is in the price (its plan), as in today's whole-rig difference.
 * - The report-21 T6 board of results.md section 7: what was left out was Read-Write Share's term moving when Knickknack
 *   leaves; since R-C1 CP2 O (the share's facedown cards are worth nothing in the rig) today's and the new number agree.
 * - R-C1 CP2 O rewrote the fixture twice (WRITE_RIG_VALUES=1; the hosted term, then the share's hosts left of 4): both
 *   times the 27 boards that moved (report-21, -52, -56) are the boards
 *   with cards hosted on Read-Write Share; the Madani boards (report-39, -40, -51) did not move.
 *   Untangle U5 V1 rewrote it once more: the tag punisher share over the one hidden-card pool moved 3 of 1,499 boards
 *   (report-34, -44), by at most 0.15%.
 *   V1-2 rewrote it again: 452 of 1,499 boards moved (by at most 44%), the rig's access cards priced by accessWorth on the
 *   agenda odds less the marks, by zone.
 *   V1-5 (arm Ab) rewrote it again: 711 of 1,499 boards moved (by at most 24%), installed ice and open root cards out of
 *   the central agenda count.
 *   Cleanup lane 6 brief A (F177) rewrote it again: 2 of 1,499 boards moved (report-34 boards 36 and 37, by at most 0.22%),
 *   the central tag punisher share with the facedown installed ice at the pool's ice share left over.
 *   R-D 2c c1b rewrote it again: 44 of 1,499 boards moved (by at most 77%; 14 reports), the rig cards' standing worths
 *   that read runSuccess (perTurn) now read the Runner's next turn, not the clicks left on a mid-turn board (red team S2).
 *   R-253 (count first) rewrote it again: 13 of 1,499 boards moved (by at most 4.7%; report-23, -27, -36, -56), the
 *   break plans' spends at their owners (counters at counterWorth, Audrey's discards at damageWorth, a bioroid's click
 *   at clickRate) moving the ice prices the rig's run worths read.
 *   X-05 rewrote it again: 69 of 1,499 boards moved (12 reports) and 3 were added, not by pricing: abilities that trigger
 *   together now resolve one at a time (rules 9.2.8d) and the rewritten replays answer an order question as an extra
 *   move, so the every-sixth-move boards are other boards; in report-32, -33 and -34 (no move added) one board each moved,
 *   the parked abilities resolving after the question that used to come first.
 *   The damage clock's certain hits rewrote it again: 3 of 1,883 boards moved (report-21 boards 17, 24 and 25, by at most
 *   16%), a Measured Response the Runner surely knows in HQ read as a certain 4 meat on the Corp's next turn.
 *   Support build 2 merged with build 1 rewrote it again: 14 of 1,883 boards moved (report-106 only, by at most 1.5%):
 *   Humanoid Resources' entry reads the owner's trash risk instead of its own 0.9 (value-net ledger class 2), and the
 *   odds re-count's readers price that deck's unseen root cards through it (with the 0.9 back the merge gives build 1's
 *   numbers exactly).
 *   F268 (one owner of a server's run share, effectValues.ts runShare) rewrote it again: 21 of 1,883 boards moved
 *   (report-21 boards 18-29, report-28 boards 13-21, by at most 27%): Stowaway on a remote's ice reads that remote's share
 *   of the runs (the remotes' share split over remotes with a root card), not the whole remotes' share.
 *   F273 (plan.assetRootOpen: an asset root keeps its iced remote's agenda stake) rewrote it again: 1 of 1,883 boards
 *   moved (report-106 board 18, by 6.9%).
 *   The agenda-chance owner b1 (R-318) rewrote it again: 112 of 1,883 boards moved (17 reports, by at most 20%): an
 *   advanced facedown root counts its belief in the zone count (not 1) and the unadvanced roots read the pool less it,
 *   so the rig's access cards price HQ, R&D and the remotes on the new zone odds.
 *   The agenda-chance owner b2 (L3) rewrote it again: 171 of 1,986 boards moved (17 reports, by at most 4.6%, 75 up and
 *   96 down): one random R&D access reads the marks place by place (effectValues.ts rdAgendaOddsKnown over runs.ts
 *   eachRdPlace), as rdWorth does, so the rig's R&D access cards price R&D on its marks.
 *   The played cards weighing in the HQ count (hiddenPool.ts PLAYED_CARDS_WEIGHT) rewrote it again: 724 of 1,986 boards
 *   moved (28 reports, 392 up and 332 down, median 0.9%, at most 25% on report-36): the rig's HQ and R&D access
 *   cards read the zones' new counts.
 *   R-476 (HQ and R&D at the pool's odds, hiddenPool.ts zoneAgendaOdds; the zone count deleted) rewrote it again: 913 of
 *   2,792 boards moved (32 of 74 reports, 510 up and 403 down, median 1.7%, at most 64% on report-36); the rewrite also
 *   added the three reports filed since (report-136 to report-138, 123 boards).
 *   Breakers that run on hosted counters covering what the counters still open (evaluate.ts counterUse), their counters no
 *   longer paid beside the cover, and Umbrella covering by its trojans rewrote it again: 415 of 3,035 boards moved (12 up,
 *   all on report-142 with Umbrella out; median 4.8%, at most 53% on report-108, a Propeller whose counters open 2 of 6.5
 *   barriers); the rewrite also added the two reports filed since (report-143 and report-144, 131 boards).
 * "Today's" number is the beta fddc803 text of tagLoss, kept below as the reference. Plan copies are counted through a
 * module mock of boardPlansWorth (side 'runner').
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CardInstance, GameAction, GameState, SideCode, cardDef, createCardInstance, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { newGame } from './helpers';
import { tuning } from '../src/ai/synergy';

// These pins read the flat punisher read (plan.tagUseWorth off); the priced read is pinned in tests/tagUseWorth.test.ts
const tagUseWorthWas = tuning.plan.tagUseWorth;
beforeAll(() => {
  tuning.plan.tagUseWorth = false;
});
afterAll(() => {
  tuning.plan.tagUseWorth = tagUseWorthWas;
});

const probe = { plans: 0 };
vi.mock('../src/ai/cardPlans', async importOriginal => {
  const orig = await importOriginal<typeof import('../src/ai/cardPlans')>();
  return { ...orig, boardPlansWorth: (s: GameState, side: SideCode) => (side === 'runner' && probe.plans++, orig.boardPlansWorth(s, side)) };
});
const { hqTrashCardsLoss, runnerRigValue, tagLossPerTurn } = await import('../src/ai/evaluate');
// The Corp's ports (corpPorts.ts) are filled as src/ai loads: after evaluate.ts, so its imports are the mocks
await import('../src/ai');
const { centralShare, onePool } = await import('../src/ai/hiddenPool');
const { BAKER, KNICKKNACK, PRINCIPIA, principiaFuel } = await import('../src/ai/cardPlans');
const { clearHandCaches } = await import('../src/ai/handValues');
const { plan, pricing, withPricing, P } = await import('../src/ai/pricing');
const { K } = await import('../src/ai/params');
const { creditsLessCost } = await import('../src/ai/valueModel');
const { clickPrice } = await import('../src/ai/handValues');
const { cardSynergy } = await import('../src/ai/synergyTags');
const { trashedCardCost } = await import('../src/ai/subroutineCosts');

/**
 * tagLoss as on beta fddc803 (arm 0 in, before BP): each resource priced by the whole rig less the rig without it. Its
 * owners follow tagLoss's since F114 + F110 (brief tag-clock-input rev 2, ruling 3): the trash's cost is the click's and
 * the credits' owners' price (part C, with N1's flat P(K.click) + 2 inside an open hold count), a punisher is the view's (part P).
 */
function tagLossToday(state: GameState, viewer: SideCode, skip: number): number {
  return withPricing({ pricingTagLoss: true }, () => {
    const corp = state.corp;
    const owned = state.runner.rig.resources;
    let trash = 0;
    if (owned.length > skip && corp.credits >= 2) {
      const rig = runnerRigValue(state);
      const resources = owned.map(r => rig - runnerRigValue({ ...state, runner: { ...state.runner, rig: { ...state.runner.rig, resources: owned.filter(c => c !== r) } } }));
      const extra = (r: CardInstance) => (plan().hqTrashCost ? hqTrashCardsLoss(state, r) : 0);
      const nets = resources.map((v, i) => v - extra(owned[i])).sort((a, b) => b - a);
      const cost = pricing().countingHold ? P(K.click) + 2 : clickPrice(state, 'corp', viewer) + creditsLessCost(state, 'corp', viewer, 2);
      trash = Math.max(0, nets[skip] ?? 0) - cost;
    }
    const flagged = (c: CardInstance) => cardSynergy(cardDef(c)).when?.includes('ifTagged') ?? false;
    // a damage tag use the damage clock carries (Orbital Superiority, Hypoxia, End of the Line) is not a punisher
    const damageClock = (c: CardInstance) => ['30068', '33101', '33125'].includes(c.cardCode);
    const punishes = (c: CardInstance) => flagged(c) && !damageClock(c) && (viewer === 'runner' || cardDef(c).type_code === 'operation');
    let held: number;
    if (viewer === 'corp') held = corp.hq.some(punishes) ? 1 : 0;
    else {
      const share = centralShare(onePool(state, 'runner'), code => punishes({ instanceId: '', cardCode: code } as CardInstance));
      held = 1 - (1 - share) ** corp.hq.length;
    }
    return Math.max(trash, 0) + held * trashedCardCost(state) + (punishes(corp.identity) ? 1 : 0);
  });
}

/** A tagged Runner with the Corp able to trash (10 credits), the given programs, hardware and resources. */
function board(programs: string[], hardware: string[], resources: string[]): GameState {
  const s = newGame();
  s.runner.tags = 1;
  s.runner.credits = 6;
  s.corp.credits = 10;
  s.runner.rig.programs = programs.map(code => createCardInstance(s, code));
  s.runner.rig.hardware = hardware.map(code => createCardInstance(s, code));
  s.runner.rig.resources = resources.map(code => createCardInstance(s, code));
  return s;
}

/** The per-turn loss now, the plan copies it made, and today's number on a copy of the same board. */
function measure(s: GameState, viewer: SideCode, skip = 0) {
  clearHandCaches();
  const today = tagLossToday(structuredClone(s), viewer, skip);
  clearHandCaches();
  probe.plans = 0;
  const now = tagLossPerTurn(s, viewer, skip);
  return { now, today, plans: probe.plans };
}

/** runnerRigValue on boards of Jeff's recorded games: every 6th move with a rig, caches cleared before each. */
function recordedRigValues(): Record<string, number[]> {
  const dir = new URL('./fixtures/human-games/', import.meta.url);
  const out: Record<string, number[]> = {};
  for (const file of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    const report = JSON.parse(readFileSync(new URL(file, dir), 'utf8'));
    if (!report.moves?.length) continue;
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    // A part of a split game (report-40b, 40c: scripts/stage-d/make-room-split.ts) starts from its state, its moves
    // numbered from the original file's index, so its boards are the ones the whole file gave
    if (report.startsAt === 'state') s = report.state;
    const first: number = report.firstMove ?? 0;
    const values: number[] = [];
    (report.moves as GameAction[]).every((move, i) => {
      const rig = s.runner.rig;
      if ((first + i) % 6 === 0 && rig.programs.length + rig.hardware.length + rig.resources.length > 0) {
        clearHandCaches();
        values.push(runnerRigValue(s));
      }
      try {
        s = executeAction(s, move);
        return true;
      } catch {
        return false; // a fixture recorded on an older engine: read up to here
      }
    });
    out[file] = values;
  }
  return out;
}

describe('ai-tag-loss-bp: a resource priced by its own term plus its share of the combo plans', () => {
  // The fixture is re-recorded (WRITE_RIG_VALUES=1) when a reader under the rig value moves on purpose; last: the re-counted
  // run pace (scripts/odds-recount.ts), then the bare-remote belief (hiddenPool.ts rootAgendaBelief: bare root cards hold
  // fewer of the agendas, so HQ and R&D hold more), and the damage clock's certain hits (damageClock.ts certainHit); no ice
  // bump (R-325): 5 of 1,883 boards move (report-103, by at most 1.23%), the rig's access cards reading an iced remote's
  // unseen card at the pool's share. The damage clock on the Corp's hand chance (damageClock.ts handThreatOdds): 63 of
  // 1,986 boards move (median 1.7%); report-38 board 8 23.7 -> 47.4 (Rotary 4.3 -> 25.7: HQ empty and R&D's top seen, so
  // the hand chance is 0)
  // runSuccess's pass odds on the Runner's own way past (effectValues.ts passOdds on runs.ts runPrices; canTank gone): 372 of
  // 1,986 boards move (median 3.2%); report-36 board 5 6.0 -> 27.8 (tag and damage ice the rig walks through no longer a wall)
  // F191 (iceValues.ts laterTurns: a Corp-turn board's run odds read on the Runner's next turn): 9 of 2,204 boards move (6
  // reports, median 0.23%); report-52 board 36 64.1 -> 53.3: R&D's N-Pot, priced free on the Corp's turn, costs its 3-credit
  // break on the Runner's (Funhouse 3 + N-Pot 3 over the Runner's 5), runSuccess(rd) 0.90 -> 0.10 (Conduit, Unity, Botulus,
  // Rising Tide read it)
  // R-397 (the clock pays drawn hits off from the credits the certain ones leave, payOff): 17 of 2,424 boards move
  // (median 1.8%); report-33 board 40 85.7 -> 81.0
  // R-390 S12 (subroutineCosts.ts corpGainPrice, corpDrawPrice: the Corp's gains and draws at creditsLessCost and cardRate outside the
  // hold count; tagLoss itself keeps the flats): 25 of 2,204 boards move (at most 8.1%), the rig's run cards reading gain and
  // draw ice at the owners
  // stealOdds' run gate on the Runner's view (passOdds `view`; the rig's agenda worths read it): 9 of 2,204 boards move
  // (report-112 only, all up, at most 1.0%)
  // The memory a card gives read once (effectValues.ts runnerEffect: modifiers.memory × muWorth): 298 of 2,424 boards move
  // (7 reports, all up, at most 33%): Aniccam (report-92, -94, -105, -118) and Marrow (report-112) gain the memory their
  // entries left out, LilyPAD (report-47, -101) its full 2 MU (0.6 dropped)
  // A tank the encounter's own tag ends (subroutineCosts.ts tankDamage `tagEnd`: Lamplighter's tag, then its end) is no way past:
  // 1 of 2,424 boards moves (report-35 board 19, -9.7%)
  // A trashed breaker priced at least at the coverage the rig loses (subroutineCosts.ts trashedCardCost; the rig's run cards
  // read the trash ice's price): 9 of 2,424 boards move (at most 1.8%)
  // One-ice breakers (evaluate.ts oneIceBreaker: Slap Vandal covers its rezzed host's subtypes, not every subtype): 98 of
  // 2,447 boards move, all in the four games whose Runner plays it (report-47 39, report-121 33, report-115 18,
  // report-101 8; at most 48%, report-121)
  // A breaker in the deck average priced by the rig's coverage (handValues.ts playedWorth on evaluate.ts coverageWorth): 148 of
  // 2,447 boards move; more than 1% only in games whose Runner plays Mayfly or Audrey v2 (report-103 up to 31%, -120 21%,
  // -99 11%, -92 9%, -20 6%, -47 4%); and report-51 board 6, 14.0 -> 19.1: a breaker hosted on Madani is no longer read as a spare
  // of itself while it is priced)
  // Bladderwort's keep reads its fire test only for a rezzed copy (cards/midnightSun.ts bladderwortFires; a copy not on
  // the board at the flat share): 2 of 2,332 boards move (report-99 boards 11 and 12, down 1.1% and 0.7%)
  // Audrey v2's counters by the step (counterValues.ts counterSteps: the first 10, later ones 0, was 1.5 each): 42 of 2,447
  // boards move, all report-22's
  // Damage "when your turn begins" out of the Runner's own turn (cards/answers.ts turnStartDamage): 8 of 2,447 boards move
  // (report-99 only, at most 0.02%)
  // Ice the Runner's trashers take is no longer priced as a break (iceCosts.ts iceTrashOn: Arruaceiras Crew, Devil Charm): 6 of
  // 2,447 boards move (report-99 only, all up, at most 0.13%)
  // A hand slot lost to core damage priced over the turns left, and Marrow's slots as the ones they win back (damageClock.ts
  // handSlots): 92 of 2,915 boards move: report-112 and -138, whose Runner plays Marrow (at most 119%), and report-99 (at most 0.3%)
  // A rezzed on-score damage card read at the chance the Corp scores (damageClock.ts scoreOdds): 2 of 2,915 boards move:
  // report-120 board 34 49.7 -> 29.2 (Eru 22.7 -> 2.3: its runs with 1 card in hand under a rezzed Djupstad Grid) and
  // report-136 board 30, up 1.0%
  // One score, one sum (damageClock.ts scoreKinds: the scored agenda's own damage and Neurospike after it): 6 of 2,946 boards
  // move, at most 9.3% (report-51, -103 and -106)
  // Botulus priced once, by its host's ice (iceValues.ts standingCost, trojanRelief): 276 of 3,166 boards move, all in the 13
  // games whose Runner plays it: 180 with it installed (median 49%; report-20 board 18 13.6 -> 0, a rig of one Botulus on
  // rezzed ice, whose price carries it), 96 with it in the deck (at most 16%, the average card)
  // report-114 holds 8 passes more (Simulchip can be used with no program in the heap, rules 9.5.7b-c, so its window opens):
  // from its board 50 on every sixth move is another board, no value moves
  // Ice under Chromatophores counted once, by its own subtypes (evaluate.ts iceToOpen, hostedShares, oneIceShares): 55 of 3,168
  // boards move, all with a Chromatophores on the ice: report-143 with Umbrella out (44 boards, down 4% to 11%), and report-101,
  // -121 and -144 with Propeller (up 4% to 8%: fewer barriers to open, so its counters open more of them); the
  // rewrite also added the two reports filed since (report-146 and report-147, 76 boards)
  // Chromatophores and Physarum Entangler priced once, by their host's ice (counterValues.ts openerWorth): 247 of 3,244 boards
  // move, all down by 1.3 to 8.1 (the most in report-143), in the 15 games with one of the two on an ice
  // report-106 holds 1 pass more (Botulus went with its host on the Corp's turn, so Simulchip can be used there: rules 1.13.13);
  // no value moves
  // Knickknack's loop starts a turn later beside an installed Principia, whose next burn the board plan pays (cards/elevation.ts
  // 35033, cardPlans.ts principiaFuel): 108 of 3,168 boards move, all down, at most 4.9%, only in the seven games with both
  // out (report-21, -28, -41, -42, -47, -49, -54); report-146 and -147 join the fixture
  // A breaker's own break limit read on its host (iceCosts.ts roomOf, limitedBreak): 9 of 3,244 boards move, all up, at most
  // 1.2%: report-47 boards 42 to 50, a Slap Vandal on an Event Horizon with a Conduit, which reads the odds a run gets in
  // Paladin Poemu paid until its upkeep first comes due (effectValues.ts turnsToDue), and DreamNet's credit with a digital
  // identity: 447 of 3,244 boards move, all in the 15 games whose Runner deck holds one of the two, all up but one, at most
  // 72%; reports 148 to 159 join the fixture
  // A facedown card that has sat a whole Corp turn behind two or more ice keeps the pool's agenda share (hiddenPool.ts hasSat): 4 of
  // 3,571 boards move, all report-103 (a La Costa Grid), down at most 1%: less to gain by the runs its rig opens; report-160 joins
  it('runnerRigValue is the same number, bit for bit, on boards of Jeff\'s recorded games', () => {
    const fixture = new URL('./fixtures/tag-loss-bp/rig-values.json', import.meta.url);
    const values = recordedRigValues();
    if (process.env.WRITE_RIG_VALUES) writeFileSync(fixture, JSON.stringify(values));
    const before: Record<string, number[]> = JSON.parse(readFileSync(fixture, 'utf8'));
    let n = 0;
    for (const [file, xs] of Object.entries(before)) {
      expect(values[file]?.length, file).toBe(xs.length);
      xs.forEach((x, i) => expect(Object.is(values[file][i], x), `${file} board ${i}: ${values[file][i]} vs ${x}`).toBe(true));
      n += xs.length;
    }
    expect(n).toBeGreaterThan(500);
  }, 120_000);

  for (const viewer of ['corp', 'runner'] as const) {
    it(`no board plan in play: no plan copy, and today's number on a board with no cross term (${viewer}'s view)`, () => {
      // Cleaver and Pennyshaver beside Smartware Distributor and Red Team: neither resource moves another card's term
      const r = measure(board(['30006'], ['30014'], ['30004', '30018']), viewer);
      expect(r.plans).toBe(0);
      expect(Math.abs(r.now - r.today)).toBeLessThan(1e-9);
    });

    it(`Baker in play beside a resource: the plans priced once and once per resource, the resource's share 0 (${viewer}'s view)`, () => {
      // No resource in the card pool is a stealth card, so a resource's share of Baker's plan (stealth credits) is 0;
      // Methuselah (stealth hardware) is not a resource the Corp can trash
      const r = measure(board([BAKER], ['36020'], ['30009']), viewer);
      expect(r.plans).toBe(1 + 1);
      expect(Number.isFinite(r.now)).toBe(true);
    });

    it(`Knickknack O'Brian beside Principia: the combo is in the price, as in today's whole-rig difference (${viewer}'s view)`, () => {
      const s = board([PRINCIPIA], [], [KNICKKNACK]);
      const fuel = principiaFuel(s, s.runner.rig.programs[0]);
      expect(fuel).toBeGreaterThan(0.5);
      const r = measure(s, viewer);
      expect(r.plans).toBe(1 + 1);
      expect(Math.abs(r.now - r.today)).toBeLessThan(1e-9);
    });

  }

  it('the report-21 T6 board (results.md section 7): Read-Write Share\'s term no longer moves when Knickknack leaves', () => {
    // A board from a playout of Jeff's report-21 game, T6 (the values pass's largest per-turn difference, dumped by
    // scripts/tag-loss-bp/measure.ts with TL_DUMP), as the clock saw it: Knickknack O'Brian is the one resource, Read-Write
    // Share beside it. Today's number is the whole-rig difference; the clock reads Knickknack's own term. The gap between
    // them (today 1.111340) was the share's facedown cards counted at their held worth, which moves with Knickknack's draw.
    // R-C1 CP2 O (brief rev 1b, evaluate.ts addRigCard playsHosted): a share's hosted cards are worth nothing in the rig, so
    // the two numbers agree and the share's presence does not move Knickknack's loss
    const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/tag-loss-bp/report21-t6.json', import.meta.url), 'utf8'));
    const rig = s.runner.rig;
    expect(rig.resources.map(c => c.cardCode)).toEqual([KNICKKNACK]);
    expect(rig.programs.map(c => c.cardCode)).toContain('36022');
    expect(rig.programs.find(c => c.cardCode === '36022')?.hostedCards?.length).toBeGreaterThan(0);
    const r = measure(structuredClone(s), 'runner');
    // 9.212026 before F110: the Runner view's trash cost on this board (part C); 8.768984 before untangle U5 V1 (the tag
    // punisher share over the one hidden-card pool, the cards the engine's marks hold certain taken out)
    // 9.309704 before R-D 2c c1b (Knickknack's term reads runSuccess on the Runner's next turn, not at this board's clicks)
    // 9.514525 before cleanup lane 6 brief A (F177: the central tag punisher share takes the facedown installed ice at the
    // pool's ice share left over, so the share falls on this board's hidden ice); 9.260839 before the re-counted run pace;
    // 9.183954 before runSuccess's pass odds read the Runner's own way past (passOdds on runPrices); 9.113731 before the
    // deck's Botulus is priced by its host's ice (iceValues.ts trojanRelief), which lowers the card Knickknack draws
    expect(r.now).toBeCloseTo(8.319323, 5);
    expect(r.today).toBeCloseTo(r.now, 9);
    const programs = (keepRws: boolean) => (keepRws ? rig.programs : rig.programs.filter(c => c.cardCode !== '36022'));
    const lost = (keepRws: boolean) => {
      clearHandCaches();
      const board = (resources: CardInstance[]) => ({ ...s, runner: { ...s.runner, rig: { ...rig, programs: programs(keepRws), resources } } });
      return withPricing({ pricingTagLoss: true }, () => runnerRigValue(board(rig.resources)) - runnerRigValue(board([])));
    };
    expect(lost(true)).toBeCloseTo(lost(false), 9);
  });
});
