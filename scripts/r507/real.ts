/** R-507: the trojans the Runner put on rezzed or facedown ice by click in the recorded games: the board's terms before and after, in today's tree and with the cover counting an ice by its printed subtypes (srccov). */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
const load = async (at: string) => ({ C: await import(`../../${at}/core`), A: await import(`../../${at}/ai`), D: await import(`../../${at}/data/decks`), P: await import(`../../${at}/data/testDecks/standardPool`), E: await import(`../../${at}/ai/evaluate`), H: await import(`../../${at}/ai/handValues`), I: await import(`../../${at}/ai/iceValues`), S: await import(`../../${at}/ai/pricing`) }) as any;
const T = { now: await load('src'), cov: await load('srccov') }, C = T.now.C;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deck = (id: string) => T.now.P.STANDARD_POOL_DECKS.find((d: any) => d.id === id);
readFileSync(process.env.GAMES!, 'utf8').split('\n').filter(Boolean).forEach((l, gi) => {
  if (gi % of !== k) return;
  const g = JSON.parse(l);
  let s: any = { ...C.createInitialGameState(T.now.D.deckGameSetup(g.seed, deck(g.corp), deck('std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } };
  for (const m of g.base.moves) {
    const b = s; s = C.executeAction(s, m);
    if (m.type !== 'INSTALL_CARD' || m.player !== 'runner' || b.activeRun || !m.hostInstanceId) continue;
    const c = C.findCardAnywhere(s, m.cardInstanceId), h = C.findCardAnywhere(b, m.hostInstanceId);
    if (!c?.hostedOnId || !h) continue;
    const row: any = { seed: g.seed, t: b.turnNumber, card: C.cardDef(c).title, up: !!h.isRezzed, ice: h.isRezzed ? C.cardDef(h).title : '?', vandal: b.runner.rig.programs.some((x: any) => x.cardCode === '34026' && x.hostedOnId === h.instanceId), umb: b.runner.rig.programs.some((x: any) => x.cardCode === '34027') };
    for (const [n, X] of Object.entries(T)) row[n] = X.S.asSide('runner', () => X.H.inDecision(b, 'runner', () => ({ entry: X.E.addRigCard(s, c, 0, 'runner'), cover: X.E.coverageWorth(s, s.runner.rig.programs) - X.E.coverageWorth(b, b.runner.rig.programs), drop: X.I.iceWorth(b, h, 'runner') - X.I.iceWorth(s, h, 'runner'), board: X.E.evaluate(s, 'runner') - X.E.evaluate(b, 'runner') })));
    console.log(JSON.stringify(row));
  }
});
