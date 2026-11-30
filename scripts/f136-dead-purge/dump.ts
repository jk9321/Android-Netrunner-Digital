/**
 * F136 phase B: writes the Corp's board just before a played dead purge (as a1-breakdown.ts finds it) to a fixture.
 * Run on the BASE tree (the purge must still be played there). DEAL=g1:1001 NTH=1 OUT=tests/fixtures/f136/x.json, or
 * SEED=7 for the probe's deal (reddit-1129/_probe-purge7.ts).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createInitialGameState } from '../../src/core';
import type { GameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS as DECKS } from '../nsg-sample-decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { poolDeals } from './deals';

const corps = DECKS.filter(d => d.side === 'corp'), runners = DECKS.filter(d => d.side === 'runner');
const [pool, seedText] = (process.env.DEAL ?? `probe:${process.env.SEED ?? 7}`).split(':');
const seed = Number(seedText);
const deal = pool === 'probe' ? { corp: corps[seed % corps.length], runner: runners[(seed * 7) % runners.length] } : poolDeals(pool as 'g1' | 'nrdb').find(x => x.seed === seed);
if (!deal) throw new Error(`no deal ${process.env.DEAL}`);
let nth = Number(process.env.NTH ?? 1);
const g = new GameRunner(createInitialGameState(deckGameSetup(seed, deal.corp, deal.runner)), { corp: createAgent('corp'), runner: createAgent('runner') });
let prev: GameState | null = null;
for (let i = 0; i < 20000 && !g.state.winner; i++) {
  prev = structuredClone(g.state);
  if (!g.step()) break;
  const log = g.state.log as any[];
  if (/purge virus counters \(0 removed\)/i.test(String(log[log.length - 1]?.message)) && --nth <= 0) break;
  prev = null;
}
if (!prev) throw new Error('no dead purge found');
mkdirSync(dirname(process.env.OUT!), { recursive: true });
writeFileSync(process.env.OUT!, JSON.stringify(prev));
console.log(`wrote ${process.env.OUT}: ${deal.corp.name} vs ${deal.runner.name}, turn ${prev.turnNumber}, Corp ${prev.corp.clicks} clicks ${prev.corp.credits} credits`);
