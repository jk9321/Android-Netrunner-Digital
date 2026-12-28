/**
 * R-516 part 2 and R-506's hold script: Umbrella against the 12 open Corp lists, three games a deal: today's Runner, today's
 * Runner that runs R&D first where its planned turn has no run and the facedown ice there reads safe (rd), and one that
 * spends no piece on an iced remote with no sure agenda (hold: srchold/). One JSON line a deal. Measurement only.
 *   ARGS="from=50350000 per=120" SHARD=0/256 bun scripts/r516/arms.ts     n=<deals>, only=base,rd, moves=1
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { heldCheck } from './held';
const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number), from = Number(arg('from', '50350000')), per = Number(arg('per', '120')), n = Number(arg('n', String(12 * per))), some = arg('only', 'base,rd,hold').split(',');
// In this order: the engine's index first (its modules register with each other as they load)
const oneByOne = async (list: string[], at: string): Promise<any[]> => { const out: any[] = []; for (const m of list) out.push(await import(`../../${at}/${m}`)); return out; };
const load = async (at: string): Promise<any> => { const [core, ai, playout, decks, pool, plan, steal, ice, hand, helpers, clock, hidden, pricing] = await oneByOne(['core', 'ai', 'ai/playout', 'data/decks', 'data/testDecks/standardPool', 'ai/turnPlanner', 'ai/runner/read', 'ai/iceCosts', 'ai/handValues', 'core/engine/helpers', 'ai/damageClock', 'ai/hiddenPool', 'ai/pricing'], at); return { core, ai, playout, decks, pool, plan, steal, ice, hand, helpers, clock, hidden, pricing }; };
const T: Record<string, any> = { base: await load('src'), hold: await load('srchold') };
const H: any = await import('../../srchold/ai/hold'), L: any = await import('../../srchold/core/engine/legalActions');
const HELD = ['std-a-perfect-flag', 'std-nobody-has-to-drown', 'std-twink-by-the-pool'];
const corps = T.base.pool.STANDARD_POOL_DECKS.filter((d: any) => d.side === 'corp' && !HELD.includes(d.id)), deck = T.base.pool.STANDARD_POOL_DECKS.find((d: any) => d.id === 'std-umbrella-supremacy');

/** Today's Runner with the first click taken by a run at R&D where the rule says so. */
function rdFirst(t: any) {
  const a: any = t.ai.createAgent('runner', 'normal'), st = { asked: 0, noRun: 0, down: 0, reach: 0, safe: 0, fired: 0, noPlan: 0, visible: 0 }; let turn = -1;
  const isRun = (s: any, x: any) => x.type === 'INITIATE_RUN' || (x.type === 'PLAY_OPERATION_OR_EVENT' && /\brun\b/i.test(t.core.cardDef(t.core.findCardAnywhere(s, x.cardInstanceId)).keywords ?? ''));
  return { side: 'runner', st, chooseOffTurn: (s: any) => a.chooseOffTurn(s), chooseAction(s: any) {
    const pick = a.chooseAction(s);
    if (s.activePlayer !== 'runner' || s.activeRun || t.core.activePrompt(s) || s.runner.clicks <= 0 || s.turnNumber === turn) return pick;
    turn = s.turnNumber; st.asked++;
    if (isRun(s, pick) || a.planMemory.steal?.line || a.planMemory.line.some((x: any) => isRun(s, x.action))) return pick;
    if (!a.planMemory.line.length && s.runner.clicks > 1) { st.noPlan++; return pick; }
    st.noRun++;
    const v = t.plan.runnerDecisionView(s, a.runnerContext().memory), ice = v.corp.servers.rd.ice.filter((i: any) => !i.isRezzed && t.helpers.hiddenFromRunner(i));
    if (!ice.length) return pick; st.down++;
    const run = t.core.getLegalActions(s, 'runner').find((x: any) => x.type === 'INITIATE_RUN' && x.targetServerId === 'rd'); if (!run) return pick;
    const said = t.pricing.asSide('runner', () => t.hand.inDecision(v, 'runner', () => ({ reach: t.steal.stealEnd(v, 'rd').reaches, risk: t.ice.unrezzedRouteRisk(v, ice), hit: t.clock.certainHit(v, v.runner.credits).hit })));
    if (!said.reach) return pick; st.reach++;
    if (said.risk >= 2) return pick; st.safe++;
    if (said.hit > s.runner.grip.length) { st.visible++; return pick; }
    st.fired++; return run;
  } };
}
/** The Runner of srchold/ with the hold on while it decides. */
function holding(t: any) {
  const a: any = t.ai.createAgent('runner', 'normal'), st = { turnsOn: 0, leaks: 0 };
  const on = <X>(w: () => X): X => { H.hold.on = true; L.ruledOut.is = H.barred; try { return w(); } finally { H.hold.on = false; L.ruledOut.is = undefined; } };
  H.hold.turns = new Set();
  return { side: 'runner', get st() { return { ...st, turnsOn: H.hold.turns.size }; }, chooseOffTurn: (s: any) => on(() => a.chooseOffTurn({ ...s })), chooseAction: (s: any) => on(() => { const x = a.chooseAction({ ...s }); if (H.barred({ ...s }, x)) st.leaks++; return x; }) };
}
const COUNTER = ['33027', '33018'], KEPT = ['26090', '26085'];
function play(arm: string, seed: number, corp: any): any {
  const t = arm === 'hold' ? T.hold : T.base, t0 = performance.now(), agent: any = arm === 'rd' ? rdFirst(t) : arm === 'hold' ? holding(t) : t.ai.createAgent('runner', 'normal');
  const g = new t.playout.GameRunner({ ...t.core.createInitialGameState(t.decks.deckGameSetup(seed, corp, deck)), stops: { corp: 'ai', runner: 'ai' } }, { corp: t.ai.createAgent('corp', 'normal'), runner: agent });
  const moves: any[] = [], pts: any = { remote: 0, hq: 0, rd: 0, other: 0 }, steals = { ...pts }, runs = { remote: 0, hq: 0, rd: 0, other: 0 } as any, spent = { sure: 0, unsure: 0 }, stopped = { remote: 0, rd: 0 } as any;
  const power = (s: any) => s.runner.rig.programs.filter((c: any) => COUNTER.includes(c.cardCode)).reduce((m: number, c: any) => m + (c.tokens?.power ?? 0), 0);
  for (let i = 0; i < 20000 && !g.state.winner; i++) {
    const b: any = g.state; if (!g.step()) break; const s: any = g.state, m: any = g.last; moves.push(m);
    const key = (id: string) => (id === 'hq' || id === 'rd' ? id : b.corp.servers[id]?.isRemote || s.corp.servers[id]?.isRemote ? 'remote' : 'other');
    if (s.activeRun && !b.activeRun) runs[key(s.activeRun.server)]++;
    if (b.activeRun && !s.activeRun && !b.activeRun.isSuccessful && !b.activeRun.breached && b.activeRun.phase !== 'access') { const x = key(b.activeRun.server); if (x in stopped) stopped[x]++; }
    if (s.runner.score !== b.runner.score) { const x = key(b.activeRun?.server ?? ''); pts[x] += s.runner.score - b.runner.score; steals[x]++; }
    const at = heldCheck(t, b, m, s, power, KEPT); if (at) spent[at]++;
  }
  const s: any = g.state, all = [...s.runner.rig.programs, ...s.runner.rig.hardware];
  return { win: s.winner === 'runner' ? 1 : 0, dead: /flatline/i.test(s.winReason ?? '') ? 1 : 0, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, runs, stopped, pts, steals, spent, left: { counters: power(s), trojans: s.runner.grip.filter((c: any) => t.core.hasKeyword(c, 'trojan')).length, kept: [...all, ...s.runner.grip].filter((c: any) => KEPT.includes(c.cardCode)).length }, ...(agent.st ? { st: agent.st } : {}), ms: Math.round(performance.now() - t0), moves };
}
for (let x = k; x < n; x += of) {
  const seed = from + x, corp = corps[x % corps.length], got: any = {};
  for (let i = 0; i < some.length; i++) { const a = some[(x + i) % some.length]; got[a] = play(a, seed, corp); }
  const base = got.base && JSON.stringify(got.base.moves), keep = !!arg('moves', '');
  console.log(JSON.stringify({ seed, corp: corp.id, ...Object.fromEntries(some.map(a => [a, { ...got[a], ...(base ? { same: JSON.stringify(got[a].moves) === base } : {}), moves: keep ? got[a].moves : undefined }])) }));
}
