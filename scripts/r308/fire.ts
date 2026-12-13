/**
 * R-308 fire count: plays a fixture's decks with the BASE AI on both sides (loaded from OLD_AI, a checkout of the base) and
 * at every main-phase decision also asks this tree's AI of the same side on a copy: Runner and Corp decisions changed per game.
 *   OLD_AI=/path/to/base npx vite-node scripts/r308/fire.ts -- <fixture> [off]
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GameAction, GameState, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import type { Agent } from '../../src/ai/agent';

const old = (await import(resolve(process.env.OLD_AI ?? 'old', 'src/ai/index.ts'))) as { createAgent: typeof createAgent };
const oldPlayout = (await import(resolve(process.env.OLD_AI ?? 'old', 'src/ai/playout.ts'))) as { GameRunner: new (s: GameState, a: Record<string, Agent>) => { state: GameState; step(): boolean } };
const [file, offArg] = process.argv.slice(2).filter(a => a !== '--');
const r = JSON.parse(readFileSync(`tests/fixtures/human-games/${file}`, 'utf8'));
const seed = (r.config.seed + Number(offArg ?? 0) * 7919) >>> 0;
const fresh = { corp: createAgent('corp'), runner: createAgent('runner') };
const n = { corp: 0, runner: 0, corpChanged: 0, runnerChanged: 0, runnerHqNew: 0, runnerHqOld: 0 };
const key = (a: GameAction | null) => JSON.stringify(a);
const wrap = (side: 'corp' | 'runner'): Agent => {
  const base = old.createAgent(side);
  const w: Agent = Object.create(base);
  w.chooseAction = (s: GameState) => {
    const a = base.chooseAction(s);
    if (!s.activeRun && s.pendingPrompts.length === 0 && s.activePlayer === side) {
      const b = fresh[side].chooseAction(structuredClone(s));
      n[side]++;
      if (key(a) !== key(b)) n[`${side}Changed`]++;
      if (side === 'runner') {
        if (a.type === 'INITIATE_RUN' && a.targetServerId === 'hq') n.runnerHqOld++;
        if (b.type === 'INITIATE_RUN' && b.targetServerId === 'hq') n.runnerHqNew++;
      }
    }
    return a;
  };
  return w;
};
const gr = new oldPlayout.GameRunner(createInitialGameState(deckGameSetup(seed, r.config.corpDeck, r.config.runnerDeck)), { corp: wrap('corp'), runner: wrap('runner') });
for (let i = 0; i < 6000 && !gr.state.winner && gr.state.turnNumber <= 60; i++) if (!gr.step()) break;
console.log('FIRE ' + JSON.stringify({ game: `${file}#${offArg ?? 0}`, turn: gr.state.turnNumber, winner: gr.state.winner, ...n }));
