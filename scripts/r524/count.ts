/**
 * R-524's count: beta (srcnow) plays each open Runner list v each open Corp list; the loop (srcloop), the flat .65 arm (srcflat) and
 * beta again (the control) are asked beside it at every decision of both sides. One line a changed pick, one line a game with the
 * totals. Nothing is played on (fresh.ts does that). ARGS "from=<seed> per=<rounds>"
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { asked, C, copy, deal, deals, hidden, L, say, T, title, words } from './lib';
const ARMS = ['loop', 'flat'] as const, ALL = ['now', ...ARMS] as const;
const j = (x: any) => JSON.stringify(x);
const text = (c: any) => String(C.cardDef(c).text ?? '');
/** A run event that brings credits (Overclock, Dirty Laundry ...): its name. */
const runMoney = (s: any, a: any) => { const c = a?.cardInstanceId && C.findCardAnywhere(s, a.cardInstanceId); return c && C.cardDef(c).type_code === 'event' && /\brun\b/i.test(C.cardDef(c).keywords ?? '') && /\[credit\]/i.test(text(c)) ? title(c) : undefined; };
/** Either side one steal or score from winning (5 points or more of 7). */
const matchPoint = (s: any) => s.runner.score >= 5 || s.corp.score >= 5;
const iceOf = (s: any, id: string) => { const v = s.corp.servers[id]; return v ? { un: v.ice.filter(hidden).length, n: v.ice.length } : { un: 0, n: 0 }; };
const add = (o: any, key: string) => { o[key] = (o[key] ?? 0) + 1; };
for (const d of deals) {
  const agents: any = { corp: T.now.A.createAgent('corp', 'normal'), runner: T.now.A.createAgent('runner', 'normal') };
  const g: any = new L.GameRunner(deal(d), agents), who = { runner: d.runner.id, corp: d.corp.id, seed: d.seed };
  const per = () => Object.fromEntries(ALL.map(n => [n, {} as any])), row: any = { game: 1, ...who, control: 0, errors: 0, asks: { runner: 0, corp: 0 }, picks: Object.fromEntries(ARMS.map(n => [n, { runner: 0, corp: 0 }])), runs: per(), jacks: per(), worth: per(), gate: {} };
  let steps = 0, last = -1;
  while (!g.state.winner && steps++ < 3000) {
    const s = g.state, side = C.actingSide(s) as 'runner' | 'corp', w = s.priority;
    if (!side) break;
    const rez = !asked(s) && side === 'corp' && (w.step === 'approach_ice' || w.step === 'approach_server') ? L.rezCandidates(s, w.step) : [];
    if (!asked(s) && !rez.length) { if (!g.step()) break; continue; }
    const before = structuredClone(s), ask: any = Object.fromEntries([...ALL, 'again'].map(n => [n, copy(T[n === 'again' ? 'now' : n], side, agents[side])]));
    if (!g.step()) break;
    const q: any = {};
    for (const n of [...ALL, 'again']) { try { const z = structuredClone(before); q[n] = rez.length ? ask[n].chooseRez?.(z, L.rezCandidates(z, w.step)) ?? null : ask[n].chooseAction(z); } catch (e: any) { q[n] = { type: 'ERR ' + e.message }; row.errors++; } }
    row.asks[side]++;
    if (j(q.now) !== j(q.again)) row.control++;
    const mp = matchPoint(before), click = side === 'runner' && before.activePlayer === 'runner' && !before.activeRun && !before.pendingPrompts.length;
    const ahead = before.activeRun ? before.corp.servers[before.activeRun.server]?.ice.slice(0, (before.activeRun.icePosition ?? -1) + 1).filter(hidden).length ?? 0 : 0;
    if (side === 'runner') for (const n of ALL) {
      const a = q[n];
      if (click && a?.type === 'INITIATE_RUN') { const i = iceOf(before, a.targetServerId); add(row.runs[n], 'all'); if (mp) add(row.runs[n], 'mp'); if (i.un) { add(row.runs[n], 'unseen'); if (mp) add(row.runs[n], 'mpUnseen'); } if (i.un === 1 && i.n === 1) { add(row.runs[n], 'one'); if (before.corp.credits >= 10) add(row.runs[n], 'oneRich'); } }
      if (before.activeRun && a?.type === 'JACK_OUT') { add(row.jacks[n], 'all'); if (ahead) add(row.jacks[n], 'unseen'); }
    }
    if (side === 'runner' && before.activeRun && ahead) row.under = (row.under ?? 0) + 1;
    // Once a Runner turn, at its first click: the price of a run at a server whose only ice is one facedown ice, the Corp on 10+ credits
    if (click && before.turnNumber !== last) {
      last = before.turnNumber;
      row.turns = (row.turns ?? 0) + 1;
      if (before.corp.credits >= 10) for (const v of Object.values(before.corp.servers) as any[]) if (v.ice.length === 1 && hidden(v.ice[0])) for (const n of ALL) { const X = T[n], w1 = X.PR.agentDecision('runner', () => { const z = structuredClone(before); return X.HV.inDecision(z, 'runner', () => X.RL.runLine(z, v.id).worth); }); add(row.worth[n], 'asked'); if (w1 > 0) add(row.worth[n], 'makes'); }
    }
    // The Corp's gate on the board it decides on: does the Runner see a way into each iced remote
    let flips: any[] | undefined;
    if (side === 'corp' && before.activePlayer === 'corp' && !before.pendingPrompts.length && !before.activeRun) for (const v of Object.values(before.corp.servers) as any[]) if (v.isRemote && v.ice.length) {
      const says = (n: string) => { const X = T[n], z = structuredClone(before); let open: boolean | null = null; (globalThis as any).__gate524 = (x: boolean) => { open = x; }; try { X.PR.agentDecision('corp', () => X.HV.inDecision(z, 'corp', () => X.EV.stealOdds(z, v.id))); } finally { (globalThis as any).__gate524 = undefined; } return open as boolean | null; };
      const was = says('now'), is = says('loop'), ag = v.root.some((c: any) => C.cardDef(c).type_code === 'agenda');
      if (was === null && is === null) continue;
      const key = `${was}>${is}${ag ? ' agenda' : v.root.length ? ' other' : ' empty'}`;
      add(row.gate, key); if (was !== is) (flips ??= []).push([v.id, key]);
    }
    for (const n of ARMS) {
      if (j(q.now) === j(q[n])) { if (flips && n === 'loop') add(row.gate, 'flip, same pick'); continue; }
      row.picks[n][side]++;
      const from = q.now?.type === 'INITIATE_RUN' && click ? iceOf(before, q.now.targetServerId) : null, to = q[n]?.type === 'INITIATE_RUN' && click ? iceOf(before, q[n].targetServerId) : null;
      say({ pick: n, ...who, side, t: before.turnNumber, own: before.activePlayer === side, rez: +(rez.length > 0), clicks: before[side].clicks, cr: [before.runner.credits, before.corp.credits], score: [before.runner.score, before.corp.score], mp, run: before.activeRun?.server, ahead, from, to, money: runMoney(before, q.now) ?? runMoney(before, q[n]), flips, now: words(before, q.now), fix: words(before, q[n]) });
    }
  }
  say({ ...row, winner: g.state.winner, t: g.state.turnNumber, steps });
}
