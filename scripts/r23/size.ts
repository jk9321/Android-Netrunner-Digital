/* eslint-disable */
// R-23: on every Runner turn of seven recorded games, what the board pays less than R-515's (srcor) against the smaller of the breakers' cover for
// rezzed ice and what they take off the ice, each worked out here on srcor's prices.
import { readFileSync } from 'node:fs';
const load = async (at: string) => ({ C: await import(`${process.cwd()}/${at}/core/index.ts`), A: await import(`${process.cwd()}/${at}/ai/index.ts`), E: await import(`${process.cwd()}/${at}/ai/evaluate.ts`), I: await import(`${process.cwd()}/${at}/ai/iceValues.ts`), H: await import(`${process.cwd()}/${at}/ai/handValues.ts`), P: await import(`${process.cwd()}/${at}/ai/pricing.ts`), D: await import(`${process.cwd()}/${at}/data/decks.ts`) }) as any;
const now = await load('srcor'), fix = await load('src'); const { C, D } = now;
let n = 0, off = 0, worst = 0; const size: any = { runner: [], corp: [] };
for (const game of [136, 137, 141, 142, 144, 146, 147]) {
  const r = JSON.parse(readFileSync(`tests/fixtures/human-games/report-${game}.json`, 'utf8'));
  let s: any = { ...C.createInitialGameState(D.deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops }, last = 0;
  for (const m of r.moves) {
    if (s.activePlayer === 'runner' && s.turnNumber >= 3 && s.turnNumber !== last && !s.activeRun && !C.activePrompt(s) && !s.winner && s.runner.clicks > 0) {
      last = s.turnNumber;
      const br = s.runner.rig.programs.filter((c: any) => C.getCardScript(c.cardCode)?.breaker);
      if (br.length) { n++;
        for (const side of ['runner', 'corp']) {
          const ask = (X: any, b: any, f: any) => X.P.asSide(side, () => X.H.inDecision(b, side, f));
          const v = (X: any) => { const b = structuredClone(s); return ask(X, b, () => X.E.evaluate(b, side)) * (side === 'runner' ? 1 : -1); };
          const z = structuredClone(s), ids = new Set(br.map((c: any) => c.instanceId));
          const price = (b: any) => Object.values(b.corp.servers).flatMap((x: any) => x.ice).reduce((k: number, i: any) => k + now.I.iceWorth(b, i, side), 0) as number;
          const bare = { ...z, runner: { ...z.runner, rig: { ...z.runner.rig, programs: z.runner.rig.programs.filter((c: any) => !ids.has(c.instanceId)) } } };
          // The strength cards out of both boards: the breakers' own part (R-512 has the strength cards')
          const acting = (b: any) => { const g = (cs: any[]) => cs.filter((c: any) => !['36003', '33090', '34006', '35021'].includes(c.cardCode)); return { ...b, runner: { ...b.runner, rig: { ...b.runner.rig, programs: g(b.runner.rig.programs), hardware: g(b.runner.rig.hardware), resources: g(b.runner.rig.resources) } } }; };
          const off2 = ask(now, z, () => price(acting(bare)) - price(acting(z))), cover = ask(fix, z, () => fix.E.rezzedCover(z, z.runner.rig.programs));
          const back = v(now) - v(fix), want = Math.max(0, Math.min(cover, off2)), d = Math.abs(back - want);
          size[side].push(back); worst = Math.max(worst, d); if (d > 0.01) { off++; console.log(game, s.turnNumber, side, 'back', back.toFixed(2), 'cover', cover.toFixed(2), 'ice', off2.toFixed(2)); }
        } }
    }
    s = C.executeAction(s, m);
  }
}
const mean = (x: number[]) => (x.reduce((a, b) => a + b, 0) / x.length).toFixed(2);
console.log('boards', n, 'off', off, 'worst', worst.toFixed(4), 'taken back, mean', mean(size.runner), mean(size.corp), 'max', Math.max(...size.runner).toFixed(1), Math.max(...size.corp).toFixed(1));
