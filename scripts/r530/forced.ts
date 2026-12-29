/**
 * R-530, part 2: every Runner turn start where beta makes no run at a facedown ice and its best such run is priced under 0: that run
 * forced as the first click, beta plays the rest, beside beta's own turn (the source game itself, the turn as it was played). Read at the
 * end of the Corp's next turn and of two more turns of each side. On one board in `ctl` beta's own turn is played from the copy too: the
 * control, which must be the source game's own to both ends.
 * ARGS "from=<seed> per=<rounds> ctl=20"
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { arg, copy, deal, deals, hidden, L, say, T } from '../r524/lib';
import { force, priceOf, sum } from './force';
const ctl = Number(arg('ctl') ?? 20);
for (const d of deals) {
  const agents: any = { corp: T.now.A.createAgent('corp', 'normal'), runner: T.now.A.createAgent('runner', 'normal') };
  const g: any = new L.GameRunner(deal(d), agents), who = { runner: d.runner.id, corp: d.corp.id, seed: d.seed };
  const open: any[] = [];
  let steps = 0, last = -1, was = g.state.activePlayer, corpTurns = 0, boards = 0;
  /** A board whose two ends stand (or the game is over): the forced run is played and the row written. */
  const close = (b: any) => {
    open.splice(open.indexOf(b), 1);
    if (b.ran || !(b.servers[0].w < 0) || !b.servers[0].legal) return;
    while (b.ends.length < 2) b.ends.push(g.state);
    const row: any = { board: 1, ...who, t: b.at.turnNumber, clicks: b.at.runner.clicks, cr: [b.at.runner.credits, b.at.corp.credits], score: [b.at.runner.score, b.at.corp.score], servers: b.servers };
    if ((d.seed * 31 + row.t * 17) % ctl === 0) row.same = +force(b.at, b.from, null).ends.every((x, i) => x.log.length === b.ends[i].log.length && x.log.every((l: any, j: number) => l.message === b.ends[i].log[j].message));
    row.own = sum(b.at, { runs: b.runs, ends: b.ends }); row.run = sum(b.at, force(b.at, b.from, b.servers[0].v));
    boards++; say(row);
  };
  while (!g.state.winner && steps++ < 4000) {
    const s = g.state;
    if (s.activePlayer === 'runner' && s.turnNumber !== last && !s.activeRun && !s.pendingPrompts.length && !s.priority?.holder && s.runner.clicks > 0) {
      last = s.turnNumber;
      const servers = (Object.values(s.corp.servers) as any[]).filter(v => v.ice.some(hidden)).map(v => priceOf(s, v)).sort((a, b) => b.w - a.w);
      if (servers.length && servers[0].w < 0) open.push({ at: structuredClone(s), from: { corp: copy(T.now, 'corp', agents.corp), runner: copy(T.now, 'runner', agents.runner) }, servers, corpTurns, runs: [], ends: [], ran: 0 });
    }
    const b = g.state;
    if (!g.step()) break;
    const x = g.state, now = open[open.length - 1];
    if (now && b.activePlayer === 'runner' && b.turnNumber === now.at.turnNumber && x.activeRun && !b.activeRun) {
      const un = b.corp.servers[x.activeRun.server]?.ice.filter(hidden).length ?? 0;
      now.runs.push({ at: x.activeRun.server, un, ok: 0, jack: 0, pts: 0 });
      if (un) now.ran++;
    }
    if (x.activePlayer !== was) {
      if (was === 'corp') { corpTurns++; for (const o of [...open]) { const n = corpTurns - o.corpTurns; if (n === 1 || n === 3) o.ends.push(x); if (n === 3) close(o); } }
      was = x.activePlayer;
    }
  }
  for (const o of [...open]) close(o);
  say({ game: 1, ...who, winner: g.state.winner, t: g.state.turnNumber, steps, boards });
}
