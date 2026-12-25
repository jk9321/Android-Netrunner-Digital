// At each unseen ice approached: can the Corp pay its rez, does it rez, and does the Runner's walk (told the ice) expect it?   bun rez.ts <dir> k/n
import { readdirSync, readFileSync } from 'node:fs';
import '../../src/ai';
import { type GameState, cardDef, createInitialGameState, executeAction, isLegalAction } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { runLine } from '../../src/ai/runner/runLine';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { inDecision } from '../../tests/helpers/pricing';
import { asRunner } from './sees';
const deck = (n: string) => STANDARD_POOL_DECKS.find(d => d.name === n) as never;
const [k, n] = process.argv[3].split('/').map(Number);
const T: Record<string, number> = {}, by: Record<string, [number, number]> = {};
const add = (x: string) => (T[x] = (T[x] ?? 0) + 1);
(readdirSync(process.argv[2], { recursive: true }) as string[]).filter(f => /games-.*jsonl$/.test(f)).sort().forEach((f, i) => {
  if (i % n !== k) return;
  for (const l of readFileSync(`${process.argv[2]}/${f}`, 'utf8').split('\n')) {
    if (!l.startsWith('{"config"')) continue;
    const g = JSON.parse(l);
    let s = { ...createInitialGameState(deckGameSetup(g.config.seed, deck(g.config.corp), deck(g.config.runner))), stops: g.startStops } as GameState;
    let open: { id: string; can: boolean; says: string } | undefined;
    const said = new Map<string, string>();
    for (const m of g.moves) {
      const b = s;
      if (m.type === 'INITIATE_RUN' && !b.activeRun) {
        said.clear();
        const a = asRunner(b, 'true', v => inDecision(v, 'runner', () => runLine(v, m.targetServerId)));
        for (const x of a.line) if (x.kind === 'corp' && x.what === 'rez') said.set(x.ice, String(x.choice));
      }
      const run = b.activeRun;
      const ice = run?.phase === 'approach_ice' && run.icePosition !== null ? b.corp.servers[run.server]?.ice[run.icePosition] : undefined;
      if (ice && !ice.isRezzed && hiddenFromRunner(ice) && open?.id !== ice.instanceId) open = { id: ice.instanceId, can: false, says: said.get(ice.instanceId) ?? 'none' };
      if (open && ice?.instanceId === open.id && isLegalAction(b, { type: 'REZ_CARD', player: 'corp', cardInstanceId: open.id })) open.can = true;
      s = executeAction(s, m);
      if (open) {
        const c = Object.values(s.corp.servers).flatMap(v => v.ice).find(c => c.instanceId === open!.id);
        const now = s.activeRun?.icePosition != null ? s.corp.servers[s.activeRun.server]?.ice[s.activeRun.icePosition] : undefined;
        if (c?.isRezzed || now?.instanceId !== open.id) {
          const rez = !!c?.isRezzed;
          add(`${open.can ? 'can pay' : 'cannot'}, walk says ${open.says}: ${rez ? 'rezzed' : 'not'}`);
          if (open.can && c) { const t = (by[cardDef(c).title] ??= [0, 0]); t[0]++; if (rez) t[1]++; }
          open = undefined;
        }
      }
      if (s.winner) break;
    }
  }
});
console.log(JSON.stringify({ T, by }));
