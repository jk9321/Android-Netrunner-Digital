import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameState } from '../src/core';
import '../src/ai';
import { HeuristicCorpAI } from '../src/ai/corpAI';
import { countedRez } from '../src/ai/corp/rez';
import { modelRezParts, rezReading } from '../src/ai/rezModel';
import { runnerPorts } from '../src/ai/runnerPorts';
import { guessRunnerView } from '../src/ai/runnerReply';
import { inDecision } from './helpers/pricing';

/**
 * Untangle U7b (brief untangle/briefs/u7b-rez-reads-walk.md rev 1, R1 and R4): at an approach-ice rez window with no
 * unrezzed ice further in, the rez model reads the Runner's walk (runnerPorts.rezLine) on the rez board and the pass board
 * and prices where each line ends; elsewhere today's reading stays. The step-0 count's five pin boards (untangle/u7b/
 * step0-report.md section 3), saved on beta 6b2e89b7 by scripts/untangle/u7b-pins.ts. Rule 6.9.2b: the Corp may rez the
 * approached ice in the approach ice paid ability window.
 */
type Pin = { src: string; T: number; server: string; ice: string; state: GameState };
const pin = (name: string): { state: GameState; ice: CardInstance } => {
  const p = JSON.parse(readFileSync(new URL(`./fixtures/u7b/${name}.json`, import.meta.url), 'utf8')) as Pin;
  return { state: p.state, ice: p.state.corp.servers[p.server].ice.find(c => c.instanceId === p.ice)! };
};
const read = (state: GameState, ice: CardInstance) =>
  inDecision(state, 'corp', () => ({ counted: countedRez(state, ice), reading: rezReading(state, ice), parts: modelRezParts(state, ice, true)! }));
const choose = (state: GameState, ice: CardInstance) => new HeuristicCorpAI({ synergy: true }).chooseRez(structuredClone(state), [ice]);

describe('untangle U7b: the rez model reads the walk', () => {
  // Pin 2 (NRDB 1671 T19, HQ, Cloud Eater, an Alarm Clock run). Today countedRez read a free bypass and passed; the walk's
  // line bypasses it for 2 clicks (F155: a paid bypass goes to the model). Asserts the routing only, not the final rez:
  // the line's jack-out after the bypass is wrong (the judge's Runner went on into M.I.C.; red team S5)
  it('pin 2: a paid bypass is not a pass; the model decides', () => {
    const { state, ice } = pin('pin2-cloud-eater-1671-t19');
    const r = read(state, ice);
    expect(r.reading?.bypass).toBe('paid');
    expect(r.counted).toBeNull();
  });

  // Pin 3 (g1 1041 T7, HQ, Tithe, outermost and alone). The walk's line takes Tithe's net damage and gets in. The rez is
  // worth it because the Corp's evaluate prices one card off a 3-card guessed grip at about +30 (red team S1): this pin
  // rests on that grip price, not on a stop. Today's toll priced the damage at 0.3 and passed
  it("pin 3: Tithe's net damage on a 3-card grip is worth the rez (evaluate's grip price)", () => {
    const { state, ice } = pin('pin3-tithe-1041-t7');
    const r = read(state, ice);
    expect(r.reading?.bypass).toBe('no');
    expect(r.parts.stops).toBe(false);
    expect(r.parts.rez).toBeGreaterThan(r.parts.pass);
    expect(choose(state, ice)?.type).toBe('REZ_CARD');
  });

  // Pin 5 (g1 1141 T19, HQ, Tithe, outermost of 3 with 2 unrezzed further in). Out of the walk's scope (R1): today's
  // reading stays, and today was right here (judge -913). R-D 2c c1 (Corp coordinator's ruling, r-d/2c/corp-ruling-c1-tests.md):
  // it.fails, owner tracker F168. On 2b pass -87.73 against rez -88.47 (pass, by 0.75); with c1 pass -90.77 against rez
  // -89.37 (rez, by 1.4). Neither margin is near the judge's game-scale answer, so the pin held by luck; the likely cause
  // (not verified) is the inner ice's later rez that today's reading does not price (after Tithe the Corp holds 5, under
  // Brân's 6). Do not re-pin to rez: the judge says pass
  it.fails('pin 5: unrezzed ice further in keeps today\'s reading, which passes (owner F168)', () => {
    const { state, ice } = pin('pin5-tithe-1141-t19');
    const r = read(state, ice);
    expect(r.reading).toBeUndefined();
    expect(choose(state, ice)).toBeNull();
  });

  // Pin 1 (g1 3121 T17, HQ, Brân 1.0). The build rezzes it (the walk's line ends at Brân), and the count's judge agreed,
  // but only because the judge's Runner is the same walk: Botulus inst-76 on Brân offers its break at the encounter
  // (USE_ABILITY), and the walk's search never reaches a breach line (red team S1 (i)). Today's iceCreditNeed reads 0.
  // Owner: the Runner row R-C2 files for the refused hosted-Botulus break on a bioroid. R-D Part 0 found the break priced
  // out, not missed: HQ's steal read 18.6 against a win worth 50 (R-209, rule 10.3.1c); R-D 2b prices it as the game
  it('pin 1: the walk uses the hosted Botulus and breaks Brân (R-209: the steal that wins is the game)', () => {
    const { state, ice } = pin('pin1-bran-3121-t17');
    expect(read(state, ice).parts.stops).toBe(false);
  });

  // Pin 4 (NRDB 1571 T9, R&D, Funhouse). Today rezzed and was right (judge +939). The walk reads the outcome right (the rez
  // ends the run) and values the end board wrong (gain -3.75, pass). Owner: the end board's worth (tracker F168, joining
  // the two readings; the trace looks at Funhouse's tag or its price)
  it.fails('pin 4: Funhouse, the rez that ends the run on R&D is made (owner F168: the end board\'s worth)', () => {
    const { state, ice } = pin('pin4-funhouse-1571-t9');
    expect(read(state, ice).parts.stops).toBe(true);
    expect(choose(state, ice)?.type).toBe('REZ_CARD');
  });

  // R7 (b), red team M2: the walk's line on the Corp's board equals the line on the board masked as the Runner sees it
  // (guessRunnerView), so the reading does not use what the Runner can't see (RULE-HIDDEN-INFO). Pin 3's pass board
  it('the line is the same on the masked view', () => {
    const { state } = pin('pin3-tithe-1041-t7');
    const line = (s: GameState) => {
      const l = runnerPorts.rezLine(s, true);
      return l.refused !== undefined ? l.refused : JSON.stringify({ line: l.line, kind: l.end.kind });
    };
    expect(line(guessRunnerView(state, 0))).toBe(line(state));
  });
});
