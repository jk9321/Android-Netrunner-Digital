/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import '../../src/ai'; import * as C from '../../src/core'; import { deckGameSetup } from '../../src/data/decks'; import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { gripUse } from '../../src/ai/keptInstall'; import { asSide } from '../../src/ai/pricing'; import { inDecision } from '../../src/ai/handValues'; import { runLine } from '../../src/ai/runner/runLine'; import { bestBreakPlan } from '../../src/ai/breakPlans'; import { plannedSubroutines } from '../../src/ai/subroutineCosts';
const deck = (id: string): any => STANDARD_POOL_DECKS.find((d: any) => d.id === id);
const L = readFileSync('/tmp/s10/pair.jsonl', 'utf8').split('\n').filter(Boolean); const F = [0, 1, 2, 3].flatMap(i => readFileSync(`/tmp/s10/ff${i}.txt`, 'utf8').split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l))).filter(x => x.arm === 'new' && x.fate === 'at');
for (const x of F) { const g = JSON.parse(L.find(l => l.startsWith(`{"seed": ${x.seed},`))!); let s: any = { ...C.createInitialGameState(deckGameSetup(x.seed, deck(g.corp), deck('std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } };
  g.new.moves.slice(0, x.i).forEach((m: any) => (s = C.executeAction(s, m))); const b = s; let i = x.i; const id = b.activeRun.encounter.iceId; do { s = C.executeAction(s, g.new.moves[i++]); } while (C.activePrompt(s));
  const srv = b.activeRun.server; const L1 = (q: any) => asSide('runner', () => inDecision(q, 'runner', () => { const l: any = runLine(q, srv, {}); return l.refused ?? `${l.worth.toFixed(1)} ${l.end?.kind ?? ''} ${l.line.map((z: any) => z.kind).join(' ')}`; }));
  const more = structuredClone(s); for (const c of more.runner.rig.programs) if (['33027', '33018'].includes(c.cardCode)) c.tokens.power = (c.tokens.power ?? 0) + 6;
  const u: any = asSide('runner', () => inDecision(b, 'runner', () => gripUse(b, C.findCardAnywhere(b, id)!))); const pw = (q: any) => q.runner.rig.programs.filter((c: any) => ['33027', '33018'].includes(c.cardCode)).map((c: any) => C.cardDef(c).title[0] + (c.tokens?.power ?? 0)).join(' ');
  const plan: any = asSide('runner', () => inDecision(s, 'runner', () => { const ice: any = C.findCardAnywhere(s, id); return bestBreakPlan(s, ice, plannedSubroutines(s, ice).length); }));
  console.log(x.seed, 'T', x.turn, x.ice, x.card, '| at the ice', L1(b), '| installed', L1(s), '| installed, 6 more counters', L1(more), '| counters', pw(b), '| plan', JSON.stringify(plan).slice(0, 200), '| broke', x.broke); }
