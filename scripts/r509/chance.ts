/**
 * R-509 step 0. A trojan in the hand as a chance against facedown ice (Arissana installs it at the ice, once it is rezzed): recorded Runner turns with a
 * trojan in hand and facedown ice on a server, played by the Runner as it is, and with a run on that server as the first click
 * (the rest its own), SEEDS each, to the end of the Corp's next turn. One JSON line a turn. A count, no build.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { games } from '../r504/lib';
import { activePrompt, cardDef, createInitialGameState, executeAction, findCardAnywhere, getLegalActions, hasKeyword } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { onePool, rootAgendaBelief } from '../../src/ai/hiddenPool';
import { unseenIcePool } from '../../src/ai/iceCosts';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number), SEEDS = Number(process.env.SEEDS ?? 8), LIMIT = Number(process.env.LIMIT ?? 1e9);
const N = (c: any) => cardDef(c).title, deck = (id: string): any => STANDARD_POOL_DECKS.find((d: any) => d.id === id);
const f = `/tmp/r509-${process.pid}.jsonl`; writeFileSync(f, gunzipSync(readFileSync('scripts/r504/games.jsonl.gz')));
const held = ['std-a-perfect-flag', 'std-nobody-has-to-drown', 'std-twink-by-the-pool'];
const all: any[] = [142, 143, 144, 146, 147].filter(n => readdirSync('tests/fixtures/human-games').includes(`report-${n}.json`)).map(n => { const r = JSON.parse(readFileSync(`tests/fixtures/human-games/report-${n}.json`, 'utf8')); return { who: '#' + n, corp: 'jeff', seed: r.config.seed, moves: r.moves, s0: { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops } }; });
for (const g of games(f, x => (x.runner ?? 'std-umbrella-supremacy') === 'std-umbrella-supremacy' && !held.includes(x.corp))) all.push({ who: 'ai', corp: g.corp, seed: g.seed, moves: g.moves, s0: { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck('std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } } });
let unit = 0, done = 0;
for (const g of all) {
  let s: any = g.s0, turn = -1; const seen: any[] = [];
  for (const m of g.moves) {
    if (s.activePlayer === 'runner') seen.push(s);
    if (s.activePlayer === 'runner' && s.turnNumber !== turn && s.runner.clicks > 0 && !activePrompt(s) && !s.activeRun && m.player === 'runner') { turn = s.turnNumber; look(g, s, seen); }
    try { s = executeAction(s, m); } catch (e) { console.log(JSON.stringify({ err: String(e).slice(0, 80), who: g.who, seed: g.seed, turn: s.turnNumber })); break; }
  }
}
function look(g: any, at0: any, seen: any[]): void {
  const at = { ...at0, stops: { corp: 'ai', runner: 'ai' } }, r = at.runner;
  const hand = r.grip.filter((c: any) => hasKeyword(c, 'trojan')); if (!hand.length) return;
  const umb = r.rig.programs.some((c: any) => N(c) === 'Umbrella');
  const asked = <T>(w: () => T): T => asSide('runner', () => inDecision(at, 'runner', w));
  const pool: any[] = asked(() => unseenIcePool(at)); const chroma = hand.some((c: any) => N(c) === 'Chromatophores'), other = hand.some((c: any) => N(c) !== 'Chromatophores');
  // By type only: Umbrella breaks a code gate that hosts any trojan, and any ice that hosts Chromatophores
  const share = umb && pool.length ? pool.filter(c => (hasKeyword(c, 'code gate') ? other || chroma : chroma)).length / pool.length : 0;
  const known = asked(() => onePool(at, 'runner'));
  const servers = (Object.values(at.corp.servers) as any[]).filter(v => v.id !== 'archives' && v.ice.some((i: any) => !i.isRezzed)).map(v => {
    const roots = v.root.filter((c: any) => hiddenFromRunner(c) || cardDef(c).type_code === 'agenda');
    const p = v.isRemote ? (roots.length ? asked(() => 1 - roots.reduce((n: number, c: any) => n * (1 - (hiddenFromRunner(c) ? rootAgendaBelief(at, known, c) : 1)), 1)) : 0) : null;
    return { id: v.id, remote: !!v.isRemote, p, adv: Math.max(0, ...roots.map((c: any) => c.advancementCounters ?? 0)), real: v.root.some((c: any) => cardDef(c).type_code === 'agenda'), down: v.ice.filter((i: any) => !i.isRezzed).length, up: v.ice.filter((i: any) => i.isRezzed).length };
  });
  const remote = servers.filter(v => v.remote && v.p! >= 0.3).sort((a, b) => b.p! - a.p!)[0];
  const pick = [...(remote ? [remote] : []), ...servers.filter(v => !v.remote)]; if (!pick.length) return;
  if (unit++ % of !== k || done >= LIMIT) return; done++;
  const downAt = new Set((Object.values(at.corp.servers) as any[]).flatMap(v => v.ice.filter((i: any) => !i.isRezzed).map((i: any) => i.instanceId)));
  const play = (q: number, force?: string) => {
    let s0: any = structuredClone(at); if (q) s0.id += '-v' + q;
    const runner: any = createAgent('runner', 'normal'); for (const b of seen) runner.runnerContext().remember(b);
    const runs: any[] = []; let clicked = 0;
    if (force) { const a = getLegalActions(s0, 'runner').find((x: any) => x.type === 'INITIATE_RUN' && x.targetServerId === force); if (!a) return null; s0 = executeAction(s0, a); runs.push({ srv: force, ok: 0, ar: 0, pts: 0, from: s0.runner.score, trojan: 0 }); }
    const G: any = new GameRunner(s0, { corp: createAgent('corp', 'normal'), runner }); let n = 0, left = false, own: any = null;
    while (!G.state.winner && n++ < 900) {
      const b = G.state; if (b.activePlayer === 'corp') { own ??= [b.runner.score, b.runner.credits, b.runner.grip.length]; left = true; } else if (left) break;
      if (!G.step()) break; const a = G.last, z = G.state, cur = runs[runs.length - 1];
      if (left) continue;
      if (!b.activeRun && z.activeRun) runs.push({ srv: z.activeRun.server, ok: 0, ar: 0, pts: 0, from: b.runner.score, trojan: 0, clicked });
      else if (b.activeRun && cur) {
        if (a.type === 'USE_ABILITY' && a.cardInstanceId === b.runner.identity.instanceId) cur.ar = 1;
        for (const c of z.runner.rig.programs) if (c.hostedOnId && downAt.has(c.hostedOnId) && !b.runner.rig.programs.some((x: any) => x.instanceId === c.instanceId && x.hostedOnId)) cur.trojan = 1;
        if (z.log.slice(b.log.length).some((l: any) => /run successful|successful run/i.test(l.message))) cur.ok = 1;
        cur.pts = z.runner.score - cur.from;
      } else if (a.type === 'INSTALL_CARD' && findCardAnywhere(b, a.cardInstanceId) && hasKeyword(findCardAnywhere(b, a.cardInstanceId)!, 'trojan')) clicked++;
    }
    const e = G.state;
    return { q, pts: e.runner.score - at.runner.score, cp: e.corp.score - at.corp.score, dead: e.winner === 'corp' && e.log.slice(-8).some((l: any) => /flatlined/.test(l.message)) ? 1 : 0, win: e.winner ?? null, cr: own?.[1] ?? e.runner.credits, own: own ? own[0] - at.runner.score : null, clicked, runs: runs.map(x => [x.srv, x.ok, x.ar, x.trojan, x.pts, x.clicked ?? 0]) };
  };
  const t0 = performance.now(), own = Array.from({ length: SEEDS }, (_, q) => play(q));
  const forced: any = {}; for (const v of pick) forced[v.id] = Array.from({ length: SEEDS }, (_, q) => play(q, v.id));
  console.log(JSON.stringify({ who: g.who, corp: g.corp, seed: g.seed, turn: at.turnNumber, cr: r.credits, clicks: r.clicks, grip: r.grip.length, umb, power: r.rig.programs.reduce((n: number, c: any) => n + (c.tokens?.power ?? 0), 0), hand: hand.map(N), share: +share.toFixed(2), servers: pick, own, forced, ms: Math.round(performance.now() - t0) }));
}
export {};
if (process.env.COUNT) console.log(JSON.stringify({ units: unit, games: all.length }));
