/* eslint-disable */
// What the Runner's own board moves by when one facedown ice is rezzed (paid for), and when one breaker in the grip is installed (paid, clicked), old v new Runner view: recorded games' Runner turns.
import { readFileSync } from 'node:fs';
const load = async (at: string) => { const g = (m: string) => import(`${process.cwd()}/${at}/${m}.ts`) as any; return { C: await g('core/index'), D: await g('data/decks'), E: await g('ai/evaluate'), P: await g('ai/pricing'), H: await g('ai/handValues'), I: await g('core/engine/ice'), V: await g('ai/iceValues'), A: await g('ai/index') }; };
const O: any = await load('srcor'), N: any = await load('srcrg');
const val = (M: any, root: any, s: any) => M.P.asSide('runner', () => M.H.inDecision(root, 'runner', () => M.E.evaluate(s, 'runner')));
const rows: any[] = [];
for (const n of (process.env.GAMES ?? '136,137,141,142,144,146,147').split(',')) {
  const r = JSON.parse(readFileSync(`tests/fixtures/human-games/report-${n}.json`, 'utf8')); const { C, D, I } = O;
  let s: any = { ...C.createInitialGameState(D.deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops }, last = -1;
  for (const m of r.moves) {
    if (s.activePlayer === 'runner' && s.turnNumber >= 3 && s.runner.clicks > 0 && !s.activeRun && !C.activePrompt(s) && !s.winner && s.turnNumber !== last) {
      last = s.turnNumber; const breakers = s.runner.rig.programs.filter((c: any) => I.breakerScript(c)).length;
      const base = [val(O, s, s), val(N, s, s)];
      for (const [id, v] of Object.entries<any>(s.corp.servers)) v.ice.forEach((c: any, i: number) => { if (c.isRezzed) return; const z = structuredClone(s); const x = z.corp.servers[id].ice[i]; x.isRezzed = true; const cost = C.cardDef(c).cost ?? 0; if (cost > z.corp.credits) return; z.corp.credits -= cost;
        rows.push({ k: 'rez', n, t: last, breakers, card: C.cardDef(c).title, o: val(O, s, z) - base[0], w: val(N, s, z) - base[1] }); });
      const seenB = new Set<string>(); for (const c of [...s.runner.grip, ...s.runner.stack]) if (I.breakerScript(c) && !seenB.has(c.cardCode)) { seenB.add(c.cardCode); const held = s; s = structuredClone(held); s.runner.stack = s.runner.stack.filter((x: any) => x.instanceId !== c.instanceId); if (!s.runner.grip.some((x: any) => x.instanceId === c.instanceId)) s.runner.grip.push(structuredClone(c)); s.runner.credits = Math.max(s.runner.credits, 6); try { const b0 = [val(O, s, s), val(N, s, s)]; const a = C.getLegalActions(s, 'runner').find((x: any) => x.type === 'INSTALL_CARD' && x.cardInstanceId === c.instanceId && !x.hostInstanceId); if (!a) continue; const z = C.executeAction(s, a);
        rows.push({ k: 'install', n, t: last, breakers, card: C.cardDef(c).title, o: val(O, s, z) - b0[0], w: val(N, s, z) - b0[1] }); } finally { s = held; } }
    }
    s = C.executeAction(s, m);
  }
}
const mean = (x: number[]) => (x.reduce((a, b) => a + b, 0) / Math.max(1, x.length)).toFixed(2);
for (const k of ['rez', 'install']) for (const b of [0, 1, 2, 3]) { const g = rows.filter(r => r.k === k && Math.min(3, r.breakers) === b); console.log(k, 'breakers', b, 'n', g.length, 'old', mean(g.map(r => r.o)), 'new', mean(g.map(r => r.w)), 'new-old', mean(g.map(r => r.w - r.o))); }
if (process.env.ALL) for (const r of rows) console.log(JSON.stringify(r));
