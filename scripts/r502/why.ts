/** Why agendas behind 2+ ice weren't ready, both arms of a pair run kept with games=1: FILES=dir bun scripts/r502/why.ts */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { activePrompt, cardDef, createInitialGameState, executeAction } from '../../src/core'; import { deckGameSetup } from '../../src/data/decks'; import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool'; import { check } from './reader';
/* eslint-disable @typescript-eslint/no-explicit-any */
const walk = (d: string): string[] => readdirSync(d).flatMap(f => (statSync(d + '/' + f).isDirectory() ? walk(d + '/' + f) : [d + '/' + f]));
const D = (id: string) => STANDARD_POOL_DECKS.find(x => x.id === id)!; const title = (c: any) => cardDef(c).title;
const rows = walk(process.env.FILES!).flatMap(f => readFileSync(f, 'utf8').split('\n')).filter(l => l.startsWith('{"seed"')).map(l => JSON.parse(l));
const sum: any = { base: {}, made: {} }; const seen = new Set();
for (const r of rows) { if (seen.has(r.seed)) continue; seen.add(r.seed); for (const arm of ['base', 'made']) {
  let s: any = { ...createInitialGameState(deckGameSetup(r.seed, D(r.corp), D('std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } }; let turn = 0; const at = new Map<string, any>();
  const o = sum[arm], add = (k: string, n = 1) => { o[k] = (o[k] ?? 0) + n; };
  for (const m of r[arm].moves) {
    if (s.activePlayer === 'runner' && s.turnNumber !== turn && s.runner.clicks > 0 && !s.activeRun && !activePrompt(s)) { turn = s.turnNumber;
      add('turnsN'); if (turn >= 6 && turn <= 12) { add('T6-12 n'); add('T6-12 credits', s.runner.credits); add('T6-12 grip', s.runner.grip.length); add('T6-12 seen', 45 - s.runner.stack.length); add('T6-12 trojans hand', s.runner.grip.filter((c: any) => /trojan/i.test(cardDef(c).keywords ?? '')).length); add('T6-12 chroma hand', s.runner.grip.filter((c: any) => title(c) === 'Chromatophores').length); add('T6-12 smc/simul', [...s.runner.rig.programs, ...s.runner.rig.hardware].filter((c: any) => ['Self-modifying Code', 'Simulchip'].includes(title(c))).length); add('T6-12 rig', s.runner.rig.programs.length + s.runner.rig.hardware.length + s.runner.rig.resources.length); }
      for (const v of Object.values(s.corp.servers) as any[]) { const ag = v.isRemote && v.ice.length > 1 ? v.root.find((c: any) => cardDef(c).type_code === 'agenda') : undefined; if (ag) at.set(ag.instanceId, { c: check(s, v.id), s, id: v.id, turn }); } }
    s = executeAction(s, m); }
  for (const [id, a] of at) { const fate = s.runner.scoreArea.some((c: any) => c.instanceId === id) ? 'stolen' : 'not'; add('agendas'); const c = a.c, k = !c.lacks.length && !c.lackUmb && !c.short ? 'ready' : `${c.lacks.length >= 2 ? 'ice2+ ' : c.lacks.length ? 'ice1 ' : ''}${c.lackUmb ? 'umb ' : ''}${c.short ? 'credits' : ''}`; add(`${k} | ${fate}`); }
} }
for (const arm of ['base', 'made']) { const o = sum[arm]; const n = o['T6-12 n']; for (const k of Object.keys(o)) if (k.startsWith('T6-12') && k !== 'T6-12 n') o[k] = +(o[k] / n).toFixed(2); console.log(arm, JSON.stringify(Object.fromEntries(Object.entries(o).sort()), null, 0)); }
