/* eslint-disable */
import { readFileSync } from 'node:fs';
const load = async (at: string) => ({ C: await import(`/tmp/r23/${at}/core/index.ts`), A: await import(`/tmp/r23/${at}/ai/index.ts`), E: await import(`/tmp/r23/${at}/ai/evaluate.ts`), I: await import(`/tmp/r23/${at}/ai/iceValues.ts`), D: await import(`/tmp/r23/${at}/data/decks.ts`) }) as any;
const now = await load('src'), fix = await load('srcfix'); const { C, D } = now;
const out: any[] = [];
for (const game of [136, 137, 141, 142, 144, 146, 147]) {
  const r = JSON.parse(readFileSync(`/tmp/r23/tests/fixtures/human-games/report-${game}.json`, 'utf8'));
  let s: any = { ...C.createInitialGameState(D.deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops }; let last = 0;
  for (const m of r.moves) {
    if (s.activePlayer === 'runner' && s.turnNumber >= 3 && s.turnNumber !== last && !s.activeRun && !C.activePrompt(s) && !s.winner && s.runner.clicks > 0) {
      last = s.turnNumber; const v = (X: any, side: string) => X.E.evaluate(structuredClone(s), side);
      const br = s.runner.rig.programs.map((c: any) => C.cardDef(c).title).join('+');
      out.push([game, s.turnNumber, +(v(fix, 'runner') - v(now, 'runner')).toFixed(2), +(v(fix, 'corp') - v(now, 'corp')).toFixed(2), +now.E.coverageWorth(s, s.runner.rig.programs).toFixed(1), Object.values(s.corp.servers).flatMap((x: any) => x.ice).filter((i: any) => i.isRezzed).length, br]);
    }
    s = C.executeAction(s, m);
  }
}
console.log('game turn dRunner dCorp cover rezzedIce programs'); out.filter((_, i) => i % 3 === 0).forEach(o => console.log(o.join(' ')));
const w = out.filter(o => o[4] > 0); console.log('boards', out.length, 'with breaker', w.length, 'mean runner', (w.reduce((n, o) => n + o[2], 0) / w.length).toFixed(2), 'corp', (w.reduce((n, o) => n + o[3], 0) / w.length).toFixed(2));
