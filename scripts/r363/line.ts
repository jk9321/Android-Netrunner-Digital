// The true arm's best line on chosen boards of today's games.   bun line.ts seed:turn:clicks:server ...
import { readFileSync } from 'node:fs';
import { type GameState, cardDef, createInitialGameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { runLine } from '../../src/ai/runner/runLine';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { inDecision } from '../../tests/helpers/pricing';
import { asRunner } from './sees';
const deck = (n: string) => STANDARD_POOL_DECKS.find(d => d.name === n) as never;
const seen = new Map<string, number>();
const deals = (JSON.parse(readFileSync('scripts/simple-corp/std-deals.json', 'utf8')) as [number, string, string][]).filter(([, c, r]) => { const k = c + '|' + r; seen.set(k, (seen.get(k) ?? 0) + 1); return seen.get(k)! <= 10; });
const want = process.argv.slice(2).map(x => x.split(':'));
for (const seed of new Set(want.map(w => Number(w[0])))) {
  const [, corp, runner] = deals[seed - 18000000];
  const mine = want.filter(w => Number(w[0]) === seed);
  const last = Math.max(...mine.map(w => Number(w[1])));
  const R = createAgent('runner', 'normal'), rc = R.chooseAction.bind(R);
  const done = new Set<string>();
  R.chooseAction = s => {
    for (const w of mine) {
      if (Number(w[1]) !== s.turnNumber || Number(w[2]) !== s.runner.clicks || s.activeRun || s.pendingPrompts.length || done.has(w.join())) continue;
      done.add(w.join());
      for (const arm of ['base', 'true']) {
        const a = asRunner(s, arm, b => inDecision(b, 'runner', () => runLine(b, w[3])));
        const e = a.end!;
        console.log(w.join(':'), arm, `C${s.corp.credits} R${s.runner.credits}`, s.corp.servers[w[3]].ice.map(c => `${cardDef(c).title}(rez ${cardDef(c).cost}, str ${cardDef(c).strength})`).join('/'), 'worth', a.worth.toFixed(2), JSON.stringify(a.parts, (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)), `end ${e?.kind} pool ${e?.pool} grip ${e?.grip} corp ${e?.corp}`, JSON.stringify(a.line).slice(0, 700));
      }
    }
    return rc(s);
  };
  const g = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, deck(corp), deck(runner))), stops: { corp: 'ai', runner: 'ai' } } as GameState, { corp: createAgent('corp', 'normal'), runner: R });
  while (!g.state.winner && g.state.turnNumber <= last && g.step());
}
