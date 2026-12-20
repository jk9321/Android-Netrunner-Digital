import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai'; // the AI entry: corpPortOwners.ts fills the Corp ports and index.ts registers the oracle's play-out
import { GameAction, GameState, activePrompt, createInitialGameState, executeAction, getCardDefinition } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { centralOdds, onePool, poolAgendas, zoneAgendaOdds, zoneAgendas } from '../src/ai/hiddenPool';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { guessRunnerView } from '../src/ai/runnerReply';
import { agentDecision } from '../src/ai/pricing';
import { sureHqCodes } from '../src/ai/hiddenPool';

/**
 * R-308 (step 0 r-d/r308/step0.md, ruling-step0.md): the Runner reads HQ's and R&D's agenda odds by zone from open counts
 * (hiddenPool.ts zoneAgendas: R&D is shuffled, rule 4.2.4, so the cards out of it hold a hypergeometric number of agendas,
 * bounded by what is public), and its dealt view deals HQ by those odds. Boards are Jeff's games replayed to the move.
 */
const report = (n: number) => JSON.parse(readFileSync(new URL(`./fixtures/human-games/report-${n}.json`, import.meta.url), 'utf8'));
// #92's moves past 209 no longer replay: the Runner discarded Steelskin Scarring with Aniccam installed and the engine of
// the day drew from both, which a discard doesn't trigger (rules 1.19.3). Move 248's board is kept as that engine made it.
const board92at248 = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/r308-report-92-move-248.json', import.meta.url), 'utf8'));
const at = (n: number, move: number): GameState => {
  if (n === 92 && move === 248) return board92at248();
  const r = report(n);
  let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startStops) s = { ...s, stops: r.startStops };
  for (const m of (r.moves as GameAction[]).slice(0, move)) s = executeAction(s, m);
  return s;
};
const isAgenda = (code: string) => getCardDefinition(code).type_code === 'agenda';
const runScore = (s: GameState, server: string) =>
  new HeuristicRunnerAI({ planner: false }).rankMainActions(structuredClone(s)).find(x => x.action.type === 'INITIATE_RUN' && x.action.targetServerId === server)?.score ?? -Infinity;

describe('R-308: the Runner reads a stacked HQ', () => {
  // #92 move 248, turn 13: HQ holds 5 cards, all agendas; the Corp has drawn most of its deck and scored little. Before
  // R-308 an unseen HQ card read the pool's 0.29 and the ranking put a 1-ice remote (an unadvanced facedown card) at 9.5
  // over HQ at 2.2
  it('#92 #248: HQ reads above R&D and the pool, and RUN hq ranks above the 1-ice remote', () => {
    const s = at(92, 248);
    const z = zoneAgendaOdds(s);
    const pooled = centralOdds(onePool(s, 'runner')).odds;
    expect(z.hq).toBeGreaterThan(0.8);
    expect(z.hq).toBeGreaterThan(pooled);
    expect(z.rd).toBeLessThan(pooled);
    expect(runScore(s, 'hq')).toBeGreaterThan(runScore(s, 'remote-2'));
  });

  // #49 move 114, turn 8: HQ 5 cards, 2 agendas; the 1-ice remote-4 ranked first before R-308
  it('#49 #114: RUN hq ranks above the 1-ice remote', () => {
    const s = at(49, 114);
    expect(runScore(s, 'hq')).toBeGreaterThan(runScore(s, 'remote-4'));
  });

  // Nothing revealed yet (the opening hands): HQ is a random sample of the deck like R&D, so both read the pool's odds
  it('the opening board reads HQ = R&D = the pool', () => {
    const s = at(92, 0);
    const z = zoneAgendaOdds(s);
    const pooled = centralOdds(onePool(s, 'runner')).odds;
    expect(z.hq).toBeCloseTo(pooled, 9);
    expect(z.rd).toBeCloseTo(pooled, 9);
  });

  // The zones split the pool's agendas: HQ, R&D, the facedown roots and facedown Archives sum to them (where R&D's share
  // is not clamped at 0), at every Runner turn start of two of Jeff's games
  it('the zones sum to the pool agendas', () => {
    let boards = 0;
    for (const n of [92, 49]) {
      const r = report(n);
      let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
      if (r.startStops) s = { ...s, stops: r.startStops };
      let last = -1;
      for (const m of r.moves as GameAction[]) {
        if (s.activePlayer === 'runner' && !s.activeRun && !activePrompt(s) && s.turnNumber !== last) {
          last = s.turnNumber;
          const z = zoneAgendas(s);
          if (z.rd > 0) {
            boards++;
            expect(z.hq + z.rd + z.roots + z.archives).toBeCloseTo(poolAgendas(onePool(s, 'runner')).length, 9);
          }
          expect(z.hq).toBeLessThanOrEqual(z.hqUnseen + 1e-9);
        }
        try {
          s = executeAction(s, m);
        } catch {
          break; // a game recorded on an older engine (#92 past move 209, see above): read up to here
        }
      }
    }
    expect(boards).toBeGreaterThan(10);
  });

  // RULE-HIDDEN-INFO: which unseen HQ cards are agendas is not read. Swap an unseen HQ agenda with an unseen R&D
  // non-agenda: the odds stay the same, in the Runner's frame and in the Corp's (the Corp's imagined Runner prices them)
  it('the odds read no hidden identity', () => {
    const s = at(92, 248);
    const sure = new Set(sureHqCodes(s));
    const hqAt = s.corp.hq.findIndex(c => isAgenda(c.cardCode) && !sure.has(c.cardCode));
    const rdAt = s.corp.rd.findIndex(c => !isAgenda(c.cardCode));
    expect(hqAt).toBeGreaterThanOrEqual(0);
    const swapped = structuredClone(s);
    const [h, d] = [swapped.corp.hq[hqAt].cardCode, swapped.corp.rd[rdAt].cardCode];
    swapped.corp.hq[hqAt].cardCode = d;
    swapped.corp.rd[rdAt].cardCode = h;
    expect(zoneAgendaOdds(swapped)).toEqual(zoneAgendaOdds(s));
    const corpView = (b: GameState) => agentDecision('corp', () => zoneAgendaOdds(b));
    expect(corpView(structuredClone(swapped))).toEqual(corpView(structuredClone(s)));
  });

  // The dealt view deals HQ by its zone odds (ruling 3): over many deals, the agendas dealt to HQ's unseen cards average
  // what the price expects
  it("the Runner's deal puts the zone's agendas in HQ", () => {
    const s = at(49, 114);
    const z = zoneAgendas(s);
    const odds = zoneAgendaOdds(s).hq;
    expect(odds).toBeGreaterThan(centralOdds(onePool(s, 'runner')).odds);
    const sureAgendas = sureHqCodes(s).filter(isAgenda).length;
    let total = 0;
    const deals = 400;
    for (let k = 0; k < deals; k++) total += guessRunnerView(s, k).corp.hq.filter(c => isAgenda(c.cardCode)).length - sureAgendas;
    expect(total / deals).toBeCloseTo(z.hq, 0);
    expect(Math.abs(total / deals - z.hq)).toBeLessThan(0.15);
  });
});
