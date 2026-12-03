/**
 * R-D 2e: writes the test boards (tests/fixtures/rd2e/) from the CP1 hunt's LEO states, and prints the rez model's parts
 * on the mid-run board (co-read E1's pin: run on 62ac046 and on the build, the parts must be equal).
 *   SRC=/mnt/project-files/adversarial/2026-11-30-rc1-cp1-hunt/states WRITE=1 npx vite-node scripts/runner-rework/rd2e/make-fixtures.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, writeFileSync } from 'node:fs';
import { type GameState, activePrompt, cardDef } from '../../../src/core';
import { migrateState } from '../../../src/core/migrateState';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { modelRezParts } from '../../../src/ai/rezModel';
import { asSide } from '../../../src/ai/pricing';
import { inDecision } from '../../../src/ai/handValues';

const SRC = process.env.SRC ?? '/mnt/project-files/adversarial/2026-11-30-rc1-cp1-hunt/states';
const OUT = 'tests/fixtures/rd2e';
const load = (name: string) => {
  const raw = JSON.parse(readFileSync(`${SRC}/${name}.json`, 'utf8'));
  return { state: migrateState(raw.state ?? raw) as GameState, memory: raw.memory as [string, unknown][] | undefined };
};
const write = (name: string, v: unknown) => process.env.WRITE && writeFileSync(`${OUT}/${name}.json`, JSON.stringify(v));
const a = load('f-leo-125-T5');
const b = load('f-leo-210-T17');
write('leo-125-t5', a);
write('leo-210-t17', b);
// E1: 125-T5 with Bumi 1.0 unrezzed and the Corp able to pay: the run on remote-4 up to the Corp's rez window at Bumi
const s: GameState = structuredClone(a.state);
const bumi = s.corp.servers['remote-4'].ice.find(c => cardDef(c).title === 'Bumi 1.0')!;
bumi.isRezzed = false;
s.corp.credits = 10;
const g = new GameRunner(s, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') } as any);
g.apply({ type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote-4' });
for (let k = 0; k < 200; k++) {
  const t = g.state;
  const run = t.activeRun;
  if (!run) break;
  const at = run.icePosition !== null ? t.corp.servers['remote-4'].ice[run.icePosition] : undefined;
  if (at?.instanceId === bumi.instanceId && t.priority?.holder === 'corp' && !activePrompt(t)) {
    write('leo-125-t5-bumi-rez', t);
    const parts = inDecision(t, 'corp', () => asSide('corp', () => modelRezParts(t, at, false)));
    console.log(`E1 parts at Bumi's rez window: ${JSON.stringify(parts)} (phase ${run.phase})`);
    break;
  }
  g.step();
}
