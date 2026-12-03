/**
 * Untangle U7b step 0: one window traced by hand (brief item 4's pins). Replays a deal to its N-th Corp approach-ice rez
 * window on turn T (server, ice title), then prints today's modelRezParts, the walk's two branches in each form with their
 * lines, and the judge's two continuations with the engine's log.
 *
 *   ARGS="SRC=nrdb:1481 T=4 SERVER=remote-1 ICE=Ping" npx vite-node scripts/archive/untangle/u7b-trace.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CardInstance, GameState, createInitialGameState, executeAction } from '../../../src/core';
import { createAgent } from '../../../src/ai';
import { Agent } from '../../../src/ai/agent';
import { GameRunner } from '../../../src/ai/playout';
import { deckGameSetup } from '../../../src/data/decks';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { Tree, afterPass, afterRez, installWalk, loadTree, makeTree, walkReading } from './u7b-lib';

for (const kv of (process.env.ARGS ?? '').split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [pool, seed] = (process.env.SRC ?? 'nrdb:1481').split(':');
const T = Number(process.env.T);
const SERVER = process.env.SERVER;
const ICE = process.env.ICE;

async function main() {
  const t = await loadTree(makeTree(join(process.env.TROOT ?? '.u7b-tree', 'trace')));
  installWalk(t, { asks: 0, ms: 0, fallback: 0 });
  const file = pool === 'batch' ? 'scripts/runner-rework/facts-deals-45444888753.json' : 'scripts/runner-rework/facts-deals-45458221138.json';
  const d = (JSON.parse(readFileSync(file, 'utf8')) as any[]).find(x => String(x.seed) === seed);
  const decks = [...ALL_DECKS, ...NRDB_TEST_DECKS];
  const c = decks.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
  const r = decks.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
  let done = false;
  const corp = createAgent('corp', 'normal');
  const wrap = {
    side: 'corp',
    chooseAction: (s: GameState) => corp.chooseAction(s),
    chooseRez(s: GameState, cards: CardInstance[]) {
      const run = s.activeRun;
      const ice = run && run.icePosition !== null ? s.corp.servers[run.server].ice[run.icePosition] : undefined;
      if (!done && s.turnNumber === T && run?.server === SERVER && run.phase === 'approach_ice' && ice && !ice.isRezzed && t.core.cardDef(ice).title === ICE) {
        done = true;
        trace(t, s, ice);
      }
      return corp.chooseRez?.(s, cards) ?? null;
    },
  } as unknown as Agent;
  const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, c, r)), { corp: wrap, runner: createAgent('runner', 'normal') });
  for (let n = 0; n < 4000 && !done; n++) if (!g.step()) break;
  if (!done) console.log('window not found');
  void executeAction;
}

function trace(t: Tree, real: GameState, ice: CardInstance) {
  // The Corp's decision view, as chooseRez builds it (the board the readings are asked on)
  const view: GameState = t.corpView ? t.corpView(real) : real;
  const run = real.activeRun!;
  console.log(`window T${real.turnNumber} ${run.server} pos ${run.icePosition} ${ICE}; corp ${real.corp.credits} cr, runner ${real.runner.credits} cr ${real.runner.clicks} clk; grip real [${real.runner.grip.map(c => t.core.cardDef(c).title)}] view [${view.runner.grip.map(c => t.core.cardDef(c).title)}]`);
  console.log('server ice (outermost last):', real.corp.servers[run.server].ice.map(c => `${t.core.cardDef(c).title}${c.isRezzed ? '' : '(u)'}`).join(', '), '| root:', real.corp.servers[run.server].root.map(c => t.core.cardDef(c).title).join(', '));
  for (const [name, b] of [['real', real], ['view', view]] as const) {
    const a = afterRez(t, b, ice)!;
    const ps = afterPass(t, b)!;
    console.log(`evaluate on ${name}: window ${t.evaluate(t.ended(b), 'corp').toFixed(2)}, after rez (run ended) ${t.evaluate(t.ended(a.after), 'corp').toFixed(2)}, after pass (run ended) ${t.evaluate(t.ended(ps), 'corp').toFixed(2)}`);
  }
  const p = t.modelRezParts(view, ice, true);
  console.log('today modelRezParts', p, 'countedRez', t.countedRez(view, ice));
  for (const form of ['w2', 'w1'] as const) {
    const r = walkReading(t, view, ice, form);
    const show = (b: any) => b && { end: b.end, refused: b.refused, value: b.value, credits: b.credits, spent: b.spent, clicks: b.clicks, line: (b.line ?? []).map((x: any) => JSON.stringify(x)).join(' ') };
    console.log(form, r && { bypass: r.bypass, by: r.by, inner: r.inner }, '\n  rez ', show(r?.rez), '\n  pass', show(r?.pass));
  }
  for (const first of [{ type: 'REZ_CARD', player: 'corp', cardInstanceId: ice.instanceId }, { type: 'PASS', player: 'corp' }] as const) {
    t.clear();
    const s0 = structuredClone(real);
    const from = (s0.log ?? []).length;
    const g = new t.GameRunner(t.core.executeAction(s0, first), { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') });
    for (let n = 0; n < 400 && g.state.activeRun && !g.state.winner; n++) if (!g.step()) break;
    const e = g.state;
    console.log(`judge ${first.type}: value ${t.evaluate(e, 'corp').toFixed(2)}; runner ${e.runner.credits} cr ${e.runner.clicks} clk ${e.runner.tags} tags score ${e.runner.score}; corp ${e.corp.credits} cr`);
    for (const m of (e.log ?? []).slice(from)) console.log('   ', (m as any).message ?? m);
  }
}

main().then(() => process.exit(0), e => (console.error(e), process.exit(1)));
