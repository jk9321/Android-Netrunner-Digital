/**
 * How often self-play's Runner runs HQ and R&D by the ice there as its turn begins (the same question by-ice.ts asked of the
 * saved human games), and what the Corp's own price of it says on the same boards (accessRisk.ts runRate and breachChance,
 * effectValues.ts runSuccess, in the Corp's frame). The open Standard lists; held=1 counts the deals with a held-back list
 * in one total, no list named (STANDARD_HELD_BACK). Read-only; prints one JSON line a game: its cells, each a sum over
 * Runner turns.
 *   ARGS="from=50240000 per=7 [held=1] [max=1]" SHARD=i/n bun scripts/f399/by-ice.ts
 */
import { cardDef, createInitialGameState, type GameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { asSide } from '../../src/ai/pricing';
import { inDecision } from '../../src/ai/handValues';
import { runSuccess } from '../../src/ai/effectValues';
import { breachChance, runRate } from '../../src/ai/accessRisk';

const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const from = Number(arg('from', '50240000')), per = Number(arg('per', '7')), max = Number(arg('max', '1000000')), held = arg('held', '') === '1';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const MAX_SECONDS = Number(process.env.MAX_SECONDS ?? 0);
const started = Date.now();
const back = (id: string) => STANDARD_HELD_BACK.includes(id);
const side = (s: 'corp' | 'runner') => STANDARD_POOL_DECKS.filter(d => d.side === s);
const deals = side('corp').flatMap(c => side('runner').map(r => ({ c, r }))).filter(({ c, r }) => (back(c.id) || back(r.id)) === held).flatMap(d => Array.from({ length: per }, () => d));
const stride = [101, 103, 107].find(p => deals.length % p !== 0)!;

/** A cell: turns, runs, turns with a run, runs that got in, turns with one in, then the Corp's prices summed: runs, success, breach. */
type Cell = [number, number, number, number, number, number, number, number];
interface Start { turn: number; keys: Record<'hq' | 'rd', string[]>; says: Record<'hq' | 'rd', [number, number, number]> }

/** The board as the Runner's turn begins: each central's cells, and what the Corp's prices say of it. */
function start(s: GameState): Start {
  const agendas = s.corp.hq.filter(c => cardDef(c).type_code === 'agenda').length;
  const keys = (id: 'hq' | 'rd'): string[] => {
    const ice = s.corp.servers[id].ice, up = ice.filter(c => c.isRezzed).length;
    const n = `${id} ice ${ice.length >= 2 ? '2+' : ice.length}`;
    const out = [n, `${id} ${ice.length ? (up ? 'iced, some rezzed' : 'iced, none rezzed') : 'bare'}`];
    if (s.turnNumber <= 5) out.push(`${n}, turns 1-5`);
    else if (s.turnNumber <= 10) out.push(`${n}, turns 6-10`);
    else out.push(`${n}, turns 11+`);
    if (id === 'hq') out.push(`hq ${ice.length ? 'iced' : 'bare'}, ${agendas ? 'agendas' : 'no agenda'}`);
    out.push(`${id} ${ice.length ? 'iced' : 'bare'}, other central ${s.corp.servers[id === 'hq' ? 'rd' : 'hq'].ice.length ? 'iced' : 'bare'}`);
    return out;
  };
  const says = (id: 'hq' | 'rd') => asSide('corp', () => inDecision(s, 'corp', (): [number, number, number] => [runRate(id), runSuccess(s, id), breachChance(s, id)]));
  return { turn: s.turnNumber, keys: { hq: keys('hq'), rd: keys('rd') }, says: { hq: says('hq'), rd: says('rd') } };
}

for (let i = shard, played = 0; i < deals.length && played < max; i += shards, played++) {
  if (MAX_SECONDS && (Date.now() - started) / 1000 > MAX_SECONDS) break;
  const at = (i * stride) % deals.length;
  const { c, r } = deals[at];
  const cells: Record<string, Cell> = {};
  const gr = new GameRunner(createInitialGameState(deckGameSetup(from + at, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let open: Start | undefined;
  let runs: { server: string; successful?: boolean }[] = [];
  const close = () => {
    if (!open) return;
    for (const id of ['hq', 'rd'] as const) {
      const here = runs.filter(x => x.server === id), into = here.filter(x => x.successful).length;
      for (const k of open.keys[id]) {
        const cell = (cells[k] ??= [0, 0, 0, 0, 0, 0, 0, 0]);
        [1, here.length, here.length ? 1 : 0, into, into ? 1 : 0, ...open.says[id]].forEach((n, j) => (cell[j] += n));
      }
    }
    open = undefined;
  };
  let err: string | undefined;
  try {
    for (let steps = 0; steps < 6000 && gr.state.turnNumber <= 80; steps++) {
      if (!gr.step()) break;
      const s = gr.state;
      if (s.activePlayer !== 'runner' || (open && open.turn !== s.turnNumber)) close();
      if (s.activePlayer === 'runner') {
        if (!open) open = start(s);
        runs = s.runsThisTurn as typeof runs;
      }
      if (s.winner) break;
    }
    close();
  } catch (e) {
    err = String(e).slice(0, 200);
  }
  console.log(JSON.stringify({ game: 1, seed: from + at, corp: held ? 'held-back' : c.id, runner: held ? 'held-back' : r.id, win: gr.state.winner ?? '', turns: gr.state.turnNumber, err, cells }));
}
