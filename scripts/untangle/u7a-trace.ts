/**
 * Untangle U7a step 0, a hand trace of one window (brief step 0 item 2). Plays a deal of the count (u7a-step0.ts's pools)
 * with this checkout's Normal AIs to the Corp's rez window at turn T on SERVER with ICE approached, then prints, on the
 * same window: the walk's line asked in the Corp's form (u7a-lib.ts walkAnswer: the Corp's view, the rez played, no memory),
 * the same question on the Runner's own view of the real board after the rez (runnerDecisionView, no memory), the boards'
 * differences that the walk reads, today's runBypassed both ways, and what the copy's Runner then plays.
 *
 *   ARGS="SRC=nrdb:1481 T=8 SERVER=hq ICE=Grubber" npx vite-node scripts/untangle/u7a-trace.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CardInstance, GameState, cardDef, createInitialGameState, wantsStop } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { afterRez, installAsk, loadTree, makeTree, oldAnswers, playedAfterRez, walkAnswer } from './u7a-lib';

for (const kv of (process.env.ARGS ?? '').split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [pool, seed] = (process.env.SRC ?? 'nrdb:1481').split(':');
const T = Number(process.env.T ?? 0);
const SERVER = process.env.SERVER ?? 'hq';
const ICE = process.env.ICE ?? '';
const NTH = Number(process.env.NTH ?? 1);

async function main() {
  const t = await loadTree(makeTree(join(process.env.TROOT ?? '.u7a-tree', 'trace')));
  installAsk(t, { asks: 0, gated: 0, ms: 0 });
  const runLineOf = (await import(/* @vite-ignore */ join(t.dir, 'src/ai/runner/runLine.ts'))).runLine;
  const recs = JSON.parse(readFileSync(pool === 'batch' ? 'scripts/runner-rework/facts-deals-45444888753.json' : 'scripts/runner-rework/facts-deals-45458221138.json', 'utf8'));
  const d = recs.find((r: any) => String(r.seed) === seed);
  const decks = [...ALL_DECKS, ...NRDB_TEST_DECKS];
  const c = decks.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
  const r = decks.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
  console.log(`${pool}:${seed} ${d.corpDeck} v ${d.runnerDeck}`);
  const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let hit = 0;
  for (let n = 0; n < 4000; n++) {
    const s = g.state;
    const w = s.priority;
    if (s.turnNumber === T && s.activeRun?.server === SERVER && w?.holder === 'corp' && w.step === 'approach_ice' && s.pendingPrompts.length === 0 && wantsStop(s, 'corp', w)) {
      const ice = s.corp.servers[SERVER].ice[s.activeRun.icePosition!];
      if (ice && !ice.isRezzed && cardDef(ice).title.startsWith(ICE) && ++hit === NTH) return trace(s, ice);
    }
    if (!g.step()) break;
  }
  console.log('window not found');

  function trace(real: GameState, ice: CardInstance) {
    const rigOf = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].map(x => `${cardDef(x).title}${x.hostedOnId ? '@' + x.hostedOnId : ''}${Object.keys(x.tokens ?? {}).length ? JSON.stringify(x.tokens) : ''}`);
    const sv = real.corp.servers[SERVER];
    console.log(`T${real.turnNumber} run on ${SERVER}: ice ${sv.ice.map(x => `${cardDef(x).title}${x.isRezzed ? '' : '(u)'}`).join(' < ')} approached ${cardDef(ice).title} pos ${real.activeRun!.icePosition}`);
    console.log(`Runner ${real.runner.credits}cr ${real.runner.clicks}clk grip ${real.runner.grip.length} tags ${real.runner.tags}; rig ${rigOf(real).join(', ')}; run ${JSON.stringify({ event: real.activeRun!.eventCode, effects: real.activeRun!.runEffects.map((e: any) => e.cardCode) })}`);
    console.log(`Corp ${real.corp.credits}cr score ${real.corp.score}-${real.runner.score}`);
    const view = t.corpDecisionView(structuredClone(real));
    const show = (label: string, a: any) => console.log(`${label}: ${a.cls} ${a.by ?? a.line ?? ''} credits ${a.credits} value ${Math.round(a.value * 100) / 100} gate ${a.gate.join('+')}`);
    // The Corp's form (as the count asks), with the line in full
    const corp = t.asSide('corp', () => walkAnswer(t, view, ice));
    show('Corp form (Corp view, rez played, no memory)', corp);
    console.log(`  today runBypassed: ${JSON.stringify(t.asSide('corp', () => oldAnswers(t, view, ice)))}`);
    const line = (state: GameState) => {
      const holder: any = {};
      t.asSide('runner', () => t.walkRunAction(state, t.core.getLegalActions(state, 'runner'), undefined, t.tuning.wary, holder));
      return holder.last ? holder.last.at.line.map((x: any) => `${x.kind}:${x.ice ?? x.after ?? ''}${x.card !== undefined ? '/' + x.card : ''}${x.answer ? '/' + x.answer : ''}`).join(' ') : 'refused';
    };
    if (corp.after) console.log(`  line: ${line(corp.after)}`);
    if (corp.after && corp.cls === 'refused') console.log(`  refused: ${t.asSide('runner', () => runLineOf(corp.after!, SERVER, {}).refused)}`);
    // The Runner's own view of the real board after the rez (its decision view; no memory: the memory part of M2 is left out)
    const ra = afterRez(t, structuredClone(real), ice);
    if (ra) {
      const rv = t.asSide('runner', () => (t as any).runnerView(ra.after));
      console.log(`Runner view (real board, rez played): Runner ${rv.runner.credits}cr ${rv.runner.clicks}clk grip ${rv.runner.grip.map((x: CardInstance) => cardDef(x).title).join('/')}`);
      console.log(`  line: ${line(rv)}`);
      if (corp.after) console.log(`Corp view's after: Runner ${corp.after.runner.credits}cr ${corp.after.runner.clicks}clk grip ${corp.after.runner.grip.map((x: CardInstance) => cardDef(x).title).join('/')}`);
    }
    console.log(`played after the rez (copy's Runner on the real board): ${JSON.stringify(playedAfterRez(t, real, ice))}`);
  }
}

main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  },
);
