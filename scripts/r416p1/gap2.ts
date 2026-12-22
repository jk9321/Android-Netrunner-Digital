// scratch (count branch): at Runner turn starts, cardRate with the one-step inner rate off and on, and the time of each.
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { activePrompt, createInitialGameState } from '../../src/core';
import { actingSide } from '../../src/core/engine/priority';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { cardRate } from '../../src/ai/valueModel';
import { R416P1, inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
import { aiCacheClears } from '../cache-clears';
const deckNamed = (name: string) => STANDARD_POOL_DECKS.find(x => x.name === name)!;
const all = JSON.parse(readFileSync(new URL('../r399/std-deals.json', import.meta.url), 'utf8')) as [number, string, string][];
const byRunner = new Map<string, [number, string, string][]>();
for (const d of all) { const l = byRunner.get(d[2]) ?? []; l.push(d); byRunner.set(d[2], l); }
const deals = [...byRunner.values()].map(l => l[0]);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const out = join(process.env.OUT_DIR ?? '.', 'gap2.jsonl');
const clear = () => { for (const c of Object.values(aiCacheClears)) c(); };
deals.forEach((d, j) => {
  if (j % shards !== shard) return;
  clear(); R416P1.on = false;
  const s0 = createInitialGameState(deckGameSetup(d[0], deckNamed(d[1]) as never, deckNamed(d[2]) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let n = 0, lastTurn = -1;
  while (n++ < 20000 && !gr.state.winner) {
    const s = gr.state;
    if (s.activePlayer === 'runner' && actingSide(s) === 'runner' && !activePrompt(s) && !s.activeRun && s.turnNumber !== lastTurn && s.runner.stack.length) {
      lastTurn = s.turnNumber;
      const read = (on: boolean) => {
        clear(); R416P1.on = on;
        const t = performance.now();
        const st = structuredClone(s);
        const r = asSide('runner', () => inDecision(st, 'runner', () => cardRate(st, 'runner', 'now')));
        const ms = performance.now() - t;
        R416P1.on = false; clear();
        return { r, ms };
      };
      const off = read(false), on = read(true);
      appendFileSync(out, JSON.stringify({ seed: d[0], runner: d[2], turn: s.turnNumber, off: off.r, on: on.r, msOff: off.ms, msOn: on.ms }) + '\n');
    }
    if (!gr.step()) break;
  }
});
