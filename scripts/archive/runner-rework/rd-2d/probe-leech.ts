/**
 * R-D 2d due diligence: does the Runner AI ever spend Leech's virus counters? Plays batch deals whose Runner deck holds
 * Leech (Normal v Normal, current src) and counts, per deal: counters placed on Leech, Leech uses (the log), and the
 * Runner's encounters with Leech holding counters that ended its run there (the ice's "end the run" fired) or where it
 * paid to boost (a credit Leech could have saved). Measurement only.
 *
 *   ARGS="N=4" npx vite-node scripts/archive/runner-rework/rd-2d/probe-leech.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { writeFileSync } from 'node:fs';
import { cardDef, createInitialGameState, type GameState } from '../../../../src/core';
import { createAgent, GameRunner } from '../../../../src/ai';
import { deckGameSetup } from '../../../../src/data/decks';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { dealsOf, readArgs } from '../../../untangle/trees';

readArgs();
const N = Number(process.env.N ?? 4);
const SKIP = Number(process.env.SKIP ?? 0);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 4000);
/** DUMP=<dir>: each encounter board with Leech holding counters whose next steps paid a boost is saved there. */
const DUMP = process.env.DUMP;
const leechDecks = new Set(ALL_DECKS.filter((d: any) => d.side === 'runner' && d.cards?.Leech).map((d: any) => d.name));
const ONLY = (process.env.DEALS ?? '').split(',').filter(Boolean).map(Number);
const deals = dealsOf(['batch'], [])
  .map(x => x.d)
  .filter(d => leechDecks.has(d.runnerDeck) && (!ONLY.length || ONLY.includes(d.seed)))
  .slice(SKIP, SKIP + N);
const leechOf = (s: GameState) => s.runner.rig.programs.find(c => cardDef(c).title === 'Leech');
for (const d of deals) {
  const c = ALL_DECKS.find((x: any) => x.side === 'corp' && x.name === d.corpDeck)!;
  const r = ALL_DECKS.find((x: any) => x.side === 'runner' && x.name === d.runnerDeck)!;
  const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let placed = 0;
  let encWith = 0;
  const boostWith: string[] = [];
  const endWith: string[] = [];
  let lastEnc = '';
  let lastCounters = 0;
  for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
    const s = g.state;
    const l = leechOf(s);
    const n = (l?.tokens as any)?.virus ?? 0;
    if (n > lastCounters) placed += n - lastCounters;
    lastCounters = n;
    const enc = s.activeRun?.encounter?.iceId;
    if (enc && n > 0 && enc + s.turnNumber !== lastEnc) {
      lastEnc = enc + s.turnNumber;
      encWith++;
    }
    const before = (s as any).log.length;
    if (!g.step()) break;
    const added = ((g.state as any).log as any[]).slice(before).map(e => String(e.message ?? e.text ?? e));
    if (n > 0 && s.activeRun?.encounter) {
      for (const x of added) {
        if (/strength \(now/.test(x)) {
          boostWith.push(`T${s.turnNumber} ${x.slice(0, 80)}`);
          if (DUMP) writeFileSync(`${DUMP}/leech-${d.seed}-T${s.turnNumber}-${i}.json`, JSON.stringify(s));
        }
        if (/run was ended|ends the run|End the run/i.test(x)) endWith.push(`T${s.turnNumber} ${x.slice(0, 80)}`);
      }
    }
  }
  const uses = ((g.state as any).log as any[]).map(e => String(e.message ?? e.text ?? e)).filter(x => /Leech/.test(x) && !/install/i.test(x));
  console.log(JSON.stringify({ seed: d.seed, runner: d.runnerDeck, corp: d.corpDeck, T: g.state.turnNumber, placed, leechLines: uses.slice(0, 6), encountersWithCounters: encWith, boostsPaidWithCounters: boostWith.length, boostEx: boostWith.slice(0, 3), endsWithCounters: endWith.slice(0, 3) }));
}
