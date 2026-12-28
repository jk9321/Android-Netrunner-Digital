/** Recorded turns played out with 8 seeds by three arms: 0 beta's Runner, 1 a trojan in the hand opens an ice, 2 and the run's line plans the install from the hand. One JSON line a turn, arm and seed. */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { games } from './lib';
import { turns } from './search';
import { activePrompt, cardDef, findCardAnywhere, hasKeyword } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number), SEEDS = Number(process.env.SEEDS ?? 8), LIMIT = Number(process.env.LIMIT ?? 1e9);
const f = `/tmp/r504-games-${process.pid}.jsonl`; writeFileSync(f, gunzipSync(readFileSync('scripts/r504/games.jsonl.gz')));
const T = (s: any, id: any) => { const c = id && findCardAnywhere(s, id); return c ? cardDef(c).title : ''; };
const held = ['std-a-perfect-flag', 'std-nobody-has-to-drown', 'std-twink-by-the-pool'];
let unit = 0, rest = 0, done = 0;
for (const g of games(f, x => (x.runner ?? 'std-umbrella-supremacy') === 'std-umbrella-supremacy' && !held.includes(x.corp))) {
  let ts: any[]; try { ts = turns(g); } catch (e) { console.error(g.seed, String(e)); continue; }
  const ag0: any = createAgent('runner', 'normal'); let upto = 0;
  for (const { at, i, states } of ts) {
    for (; upto <= i; upto++) if (states[upto].activePlayer === 'runner') ag0.runnerContext().remember(states[upto]);
    const set = at.runner.rig.programs.some((c: any) => c.cardCode === '34027') && at.runner.grip.some((c: any) => hasKeyword(c, 'trojan')) ? 'ready' : 'other';
    if (set === 'other') {
      const up = Object.values(at.corp.servers).some((v: any) => v.ice.some((c: any) => c.isRezzed)), prog = at.runner.grip.some((c: any) => cardDef(c).type_code === 'program');
      if (!up || !prog || rest++ % 4) continue;
    }
    for (let q = 0; q < SEEDS; q++) {
      if (unit++ % of !== k || done >= LIMIT) continue;
      done++;
      for (const arm of [(globalThis as any).ARM]) {

        const s0 = structuredClone(at); if (q) s0.id += '-v' + q;
        const runner: any = createAgent('runner', 'normal'); for (const [x, y] of ag0.runnerContext().memory) runner.runnerContext().memory.set(x, y);
        const G: any = new GameRunner(s0, { corp: createAgent('corp', 'normal'), runner }), did: string[] = []; let m = 0, inRun = 0, runs = 0; const t0 = performance.now(), rr: any[] = [];
        let own: any = null, left = false;
        const over = () => { const x = G.state; if (x.activePlayer !== 'runner' && !own) own = { pts: x.runner.score, cpts: x.corp.score, cr: x.runner.credits, grip: x.runner.grip.length }; if (own && x.activePlayer === 'corp') left = true; return left && x.activePlayer === 'runner'; };
        while (!G.state.winner && !over() && m++ < 900) {
          const b = G.state; if (!G.step()) break; const a = G.last;
          if (a.type === 'USE_ABILITY' && b.activeRun && a.cardInstanceId === b.runner.identity.instanceId) { inRun++; if (rr.length) { rr[rr.length - 1].ar = 1; rr[rr.length - 1].from = new Set(b.runner.grip.map((c: any) => c.instanceId)); } }
          { const r = rr[rr.length - 1]; if (r?.from) { const c = G.state.runner.rig.programs.find((c: any) => r.from.has(c.instanceId)); if (c) { r.card = c.cardCode; r.from = null; } } }
          if (!b.activeRun && G.state.activeRun) { runs++; rr.push({ srv: G.state.activeRun.server, p0: b.runner.score }); }
          if (rr.length) rr[rr.length - 1].p1 = G.state.runner.score;
          if (!own && ['INSTALL_CARD', 'INITIATE_RUN', 'PLAY_OPERATION_OR_EVENT', 'USE_ABILITY', 'GAIN_CREDIT', 'DRAW_CARD'].includes(a.type) && !activePrompt(b)) did.push((b.activeRun ? '*' : '') + a.type.slice(0, 7) + ' ' + (T(b, a.cardInstanceId) || a.targetServerId || ''));
        }
        const e = G.state;
        console.log(JSON.stringify({ seed: g.seed, corp: g.corp, turn: s0.turnNumber, set, q, arm, pts: e.runner.score - s0.runner.score, win: e.winner ?? null, runs, inRun, rr: rr.map(r => [r.srv, (r.p1 ?? r.p0) - r.p0, r.ar ?? 0, r.card ?? null]), cr: e.runner.credits, grip: e.runner.grip.length, own, cp: e.corp.score - s0.corp.score, dead: e.log.slice(-8).some((l: any) => /flatlined/.test(l.message)) ? 1 : 0, rig: e.runner.rig.programs.length, ms: Math.round(performance.now() - t0), did }));
      }
    }
  }
}

export {};
