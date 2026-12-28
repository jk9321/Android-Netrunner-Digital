/* eslint-disable */
// R-23: what losing each installed breaker costs past the walk's price of it (breakerRelief), on every Runner turn of seven recorded games.
import { readFileSync } from 'node:fs';
const at = (m: string) => import(`${process.cwd()}/src/${m}.ts`) as any;
const C = await at('core/index'); await at('ai/index'); const I = await at('ai/iceValues'), H = await at('ai/handValues'), P = await at('ai/pricing'), D = await at('data/decks'), W = await at('ai/runner/walkWorth'), E = await at('ai/evaluate');
const all: number[] = [], rows: string[] = [];
for (const game of [136, 137, 141, 142, 144, 146, 147]) {
  const r = JSON.parse(readFileSync(`tests/fixtures/human-games/report-${game}.json`, 'utf8'));
  let s: any = { ...C.createInitialGameState(D.deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops }, last = 0;
  for (const m of r.moves) {
    if (s.activePlayer === 'runner' && s.turnNumber >= 3 && s.turnNumber !== last && !s.activeRun && !C.activePrompt(s) && !s.winner && s.runner.clicks > 0) {
      last = s.turnNumber; const z = structuredClone(s);
      P.asSide('runner', () => H.inDecision(z, 'runner', () => { for (const c of z.runner.rig.programs) if (C.getCardScript(c.cardCode)?.breaker) { const v = I.breakerRelief(z, c); all.push(v); if (Math.abs(v) > 0.05) rows.push(`#${game} T${z.turnNumber} ${C.cardDef(c).title}: past ${v.toFixed(2)}, walk ${W.lostCardPrice(z, c, c.tokens?.virus ?? 0, c.tokens?.power ?? 0).toFixed(2)}, cover lost ${E.coverageLost(z, c).toFixed(2)}`); } }));
    }
    s = C.executeAction(s, m);
  }
}
console.log('breakers', all.length, 'differ', rows.length); rows.forEach(x => console.log(x));
