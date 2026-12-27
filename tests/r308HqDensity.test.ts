import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai'; // the AI entry: corpPortOwners.ts fills the Corp ports and index.ts registers the oracle's play-out
import { GameAction, GameState, createInitialGameState, executeAction, getCardDefinition } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { centralOdds, onePool, zoneAgendaOdds } from '../src/ai/hiddenPool';
import { agentDecision } from '../src/ai/pricing';
import { sureHqCodes } from '../src/ai/hiddenPool';

/**
 * HQ's and R&D's agenda odds, Runner view, on Jeff's games replayed to the move. R-308 read them by zone from open counts
 * (a hypergeometric count of the agendas out of R&D); R-476 (r-d/r476/step2/offline.md) replaced that with the pool's
 * odds: the count over-read HQ from turn 7 on, and no read fitted on self-play beat the pool on Jeff's Corp games.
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

describe('HQ and R&D agenda odds on Jeff\'s games (R-308, R-476)', () => {
  // #92 move 248, turn 13: HQ holds 5 cards, all agendas; the Corp has drawn most of its deck and scored little. No public
  // fact tells a hand held for turns from one that isn't, so HQ reads the pool's odds as R&D does (R-476's hoarder check
  // measured what that costs on boards picked by the truth: r-d/r476/step2/)
  it('#92 #248: a stacked HQ reads the pool\'s odds, as R&D does', () => {
    const s = at(92, 248);
    const pooled = centralOdds(onePool(s, 'runner')).odds;
    expect(zoneAgendaOdds(s)).toEqual({ hq: pooled, rd: pooled });
  });

  // Nothing revealed yet (the opening hands): HQ is a random sample of the deck like R&D, so both read the pool's odds
  it('the opening board reads HQ = R&D = the pool', () => {
    const s = at(92, 0);
    const z = zoneAgendaOdds(s);
    const pooled = centralOdds(onePool(s, 'runner')).odds;
    expect(z.hq).toBeCloseTo(pooled, 9);
    expect(z.rd).toBeCloseTo(pooled, 9);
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

});
