/** The Corp's own decisions in Umbrella games: does its pick move with the two reads on, and does it hold a hidden card (grip and stack trade places)? */
import { games, start } from './lib';
import { activePrompt, executeAction } from '../../src/core'; import { createAgent } from '../../src/ai';
const X: any = globalThis; const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const pick = (s: any, on: boolean) => { X.noHand = X.noGrip = !on; const a = createAgent('corp', 'normal').chooseAction(structuredClone(s)); return JSON.stringify(a); };
let n = 0; const c = { n: 0, umbrella: 0, differ: 0, leak: 0, leakOff: 0 };
for (const g of games('/tmp/rt/games120.jsonl')) { let s: any = start(g); X.replaying = true; try {
  for (const m of g.moves as any[]) {
    if (m.player === 'corp' && !activePrompt(s) && s.activePlayer === 'corp' && s.turnNumber > 3) { const u = s.runner.rig.programs.some((x: any) => x.cardCode === '34027'); if ((u ? n++ % 6 : n++ % 40) === 0 && c.n < 38 && n % of === k) { X.replaying = false;
      const w = structuredClone(s), N = Math.min(w.runner.grip.length, w.runner.stack.length), gr = w.runner.grip.splice(0, N), st = w.runner.stack.splice(0, N); w.runner.grip.unshift(...st); w.runner.stack.unshift(...gr);
      const a = pick(s, true); c.n++; if (u) c.umbrella++; if (a !== pick(s, false)) c.differ++; if (a !== pick(w, true)) c.leak++; if (pick(s, false) !== pick(w, false)) c.leakOff++; X.replaying = true; } }
    s = executeAction(s, m); } } catch (e) { console.error(g.seed, String(e).slice(0, 90)); } }
console.log(JSON.stringify(c));
