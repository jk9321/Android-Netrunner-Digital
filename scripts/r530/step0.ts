/**
 * R-530, part 1 and step 0, on R-524's own deals (r524/fresh "from=53100000 per=4"), beta (srcnow) on both sides, every game replayed.
 * - dropped: beta's first run at a facedown ice on a turn where R-524's loop made fewer (dropped.json): both trees' price of it part by
 *   part, against what the run did, in cards and credits and in the AI's own units (evaluate before and after, one change at a time).
 * - start: every Runner turn start with a facedown ice: each such server's price in beta, and whether beta's turn runs at one.
 * - pilot: on a share of the starts where beta makes no such run and its best is priced under 0, that run forced as the first click
 *   beside beta's own turn, to the end of the Corp's next turn and of two more turns of each side. For the spread only.
 * ARGS "from=53100000 per=4 pilot=<one in n>" (the pilot is read for its spread and its control only)
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { arg, C, copy, deal, deals, hidden, L, say, T } from '../r524/lib';
import { force, priceOf, sum } from './force';
import dropped from './dropped.json';
const EV: any = Object.fromEntries(await Promise.all(['now', 'loop'].map(async n => [n, (await import(`${process.cwd()}/src${n}/ai/evaluate.ts`) as any).evaluate])));
const inRunner = (n: string, s: any, f: (x: any) => any) => T[n].PR.agentDecision('runner', () => { const z = structuredClone(s); return T[n].HV.inDecision(z, 'runner', () => f(z)); });
const worth = (n: string, s: any): number => inRunner(n, s, z => EV[n](z, 'runner'));
const cards = (s: any) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
const one = Number(arg('pilot') ?? 6), D = dropped as Record<string, Record<string, string>>;
/** The change from a to b in tree n's units, one side of the board after another on a's board; `rest` is what is left (ice turned up, cards trashed or seen). */
function split(n: string, a: any, b: any) {
  const v0 = worth(n, a), out: any = {};
  let at = structuredClone(a), was = v0;
  const step = (name: string, f: (x: any) => void) => { at = structuredClone(at); f(at); const v = b.winner ? was : worth(n, at); out[name] = v - was; was = v; };
  step('points', x => { x.runner.score = b.runner.score; x.runner.scoreArea = structuredClone(b.runner.scoreArea); });
  step('runnerCredits', x => { x.runner.credits = b.runner.credits; });
  step('grip', x => { x.runner.grip = structuredClone(b.runner.grip); x.runner.heap = structuredClone(b.runner.heap); });
  step('rigTags', x => { x.runner.rig = structuredClone(b.runner.rig); x.runner.tags = b.runner.tags; });
  step('corpCredits', x => { x.corp.credits = b.corp.credits; });
  out.all = worth(n, b) - v0; out.rest = out.all - (was - v0);
  return out;
}
for (const d of deals) {
  const agents: any = { corp: T.now.A.createAgent('corp', 'normal'), runner: T.now.A.createAgent('runner', 'normal') };
  const g: any = new L.GameRunner(deal(d), agents), who = { runner: d.runner.id, corp: d.corp.id, seed: d.seed };
  let steps = 0, last = -1, start: any = null, run: any = null, done = false;
  const close = () => {
    if (!start) return;
    const { at, from, row } = start; start = null;
    const best = row.servers[0];
    if (!row.ran && best.w < 0 && best.legal && (d.seed * 31 + row.t * 17) % one === 0) {
      const own = force(at, from, null), log = own.ends[0].log;
      // The control: beta's own turn played on from the copy says what the game itself said, line for line
      row.same = +(log.length <= g.state.log.length && log.every((l: any, i: number) => l.message === g.state.log[i].message));
      row.pilot = { own: sum(at, own), run: sum(at, force(at, from, best.v)) };
    }
    say(row);
  };
  while (!g.state.winner && steps++ < 3000) {
    const s = g.state;
    if (s.activePlayer === 'runner' && s.turnNumber !== last && !s.activeRun && !s.pendingPrompts.length && !s.priority?.holder && s.runner.clicks > 0) {
      close(); last = s.turnNumber; done = false;
      const servers = (Object.values(s.corp.servers) as any[]).filter(v => v.ice.some(hidden)).map(v => priceOf(s, v)).sort((a, b) => b.w - a.w);
      if (servers.length) start = { at: structuredClone(s), from: { corp: copy(T.now, 'corp', agents.corp), runner: copy(T.now, 'runner', agents.runner) }, row: { start: 1, ...who, t: s.turnNumber, clicks: s.runner.clicks, cr: [s.runner.credits, s.corp.credits], score: [s.runner.score, s.corp.score], servers, ran: 0 } };
    }
    const b = g.state;
    if (!g.step()) break;
    const x = g.state;
    if (start && x.activeRun && !b.activeRun && b.activePlayer === 'runner' && b.corp.servers[x.activeRun.server]?.ice.some(hidden)) start.row.ran++;
    if (!done && !run && b.activePlayer === 'runner' && x.activeRun && !b.activeRun && D[d.seed]?.[b.turnNumber] === x.activeRun.server && b.corp.servers[x.activeRun.server].ice.some(hidden)) {
      done = true; run = { b, how: g.last.type, at: x.activeRun.server, log: b.log.length };
    }
    if (run && (!x.activeRun || x.winner)) {
      const a = run.b, v = a.corp.servers[run.at], un = v.ice.filter(hidden), lines = x.log.slice(run.log).map((l: any) => l.message as string);
      const rezzed = Object.values(x.corp.servers).flatMap((z: any) => z.ice).filter((c: any) => c.isRezzed && v.ice.some((i: any) => i.instanceId === c.instanceId && !i.isRezzed));
      const price = (n: string) => { const r = inRunner(n, a, z => T[n].RL.runLine(z, run.at)); return { w: r.worth, reaches: r.reaches, end: r.end && { kind: r.end.kind, pool: r.end.pool, corp: r.end.corp, clicks: r.end.clicks }, parts: r.parts }; };
      say({ dropped: 1, ...who, t: a.turnNumber, clicks: a.runner.clicks, cr: [a.runner.credits, a.corp.credits], score: [a.runner.score, a.corp.score], how: run.how, at: run.at, un: un.length, n: v.ice.length, now: price('now'), loop: price('loop'),
        real: { ok: +lines.some((l: string) => /^Run successful on/.test(l)), pts: x.runner.score - a.runner.score, cpts: x.corp.score - a.corp.score, cr: x.runner.credits - a.runner.credits, corp: x.corp.credits - a.corp.credits, grip: x.runner.grip.length - a.runner.grip.length, tags: x.runner.tags - a.runner.tags, rig: cards(x).length - cards(a).length, clicks: x.runner.clicks - a.runner.clicks, rez: rezzed.length, rezCost: rezzed.reduce((q: number, c: any) => q + (C.cardDef(c).cost ?? 0), 0), dead: +(x.winner === 'corp'), win: +(x.winner === 'runner') },
        units: x.winner ? null : { now: split('now', a, x), loop: split('loop', a, x) } });
      run = null;
    }
  }
  close();
  say({ game: 1, ...who, winner: g.state.winner, t: g.state.turnNumber, steps });
}
