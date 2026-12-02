/**
 * Untangle U7b build (brief u7b-rez-reads-walk.md rev 1 R4): the pin boards as fixtures. Replays each deal with this
 * checkout's src (run it from a beta worktree: the build's own rezzes would move the game) to its Corp approach-ice rez
 * window (turn, server, ice) and writes the real state there, log dropped, to OUT/<name>.json.
 *
 *   OUT=/path/to/tests/fixtures/u7b npx vite-node scripts/untangle/u7b-pins.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CardInstance, GameState, cardDef, createInitialGameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { Agent } from '../../src/ai/agent';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';

const PINS: [name: string, src: string, T: number, server: string, ice: string][] = [
  ['pin1-bran-3121-t17', 'batch:3121', 17, 'hq', 'Brân 1.0'],
  ['pin2-cloud-eater-1671-t19', 'nrdb:1671', 19, 'hq', 'Cloud Eater'],
  ['pin3-tithe-1041-t7', 'batch:1041', 7, 'hq', 'Tithe'],
  ['pin4-funhouse-1571-t9', 'nrdb:1571', 9, 'rd', 'Funhouse'],
  ['pin5-tithe-1141-t19', 'batch:1141', 19, 'hq', 'Tithe'],
];
const OUT = process.env.OUT ?? 'tests/fixtures/u7b';
mkdirSync(OUT, { recursive: true });
const decks = [...ALL_DECKS, ...NRDB_TEST_DECKS];
for (const [name, src, T, server, title] of PINS) {
  const [pool, seed] = src.split(':');
  const file = pool === 'batch' ? 'scripts/runner-rework/facts-deals-45444888753.json' : 'scripts/runner-rework/facts-deals-45458221138.json';
  const d = (JSON.parse(readFileSync(file, 'utf8')) as { seed: number; corpDeck: string; runnerDeck: string }[]).find(x => String(x.seed) === seed)!;
  const c = decks.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
  const r = decks.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
  let saved = false;
  const corp = createAgent('corp', 'normal');
  const wrap = {
    side: 'corp',
    chooseAction: (s: GameState) => corp.chooseAction(s),
    chooseRez(s: GameState, cards: CardInstance[]) {
      const run = s.activeRun;
      const ice = run && run.icePosition !== null ? s.corp.servers[run.server]?.ice[run.icePosition] : undefined;
      if (!saved && s.turnNumber === T && run?.server === server && run.phase === 'approach_ice' && ice && !ice.isRezzed && cardDef(ice).title === title) {
        saved = true;
        writeFileSync(join(OUT, `${name}.json`), JSON.stringify({ src, T, server, ice: ice.instanceId, state: { ...s, log: [] } }));
      }
      return corp.chooseRez?.(s, cards) ?? null;
    },
  } as unknown as Agent;
  const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, c, r)), { corp: wrap, runner: createAgent('runner', 'normal') });
  for (let n = 0; n < 4000 && !saved; n++) if (!g.step()) break;
  console.log(name, saved ? 'saved' : 'NOT FOUND');
}
