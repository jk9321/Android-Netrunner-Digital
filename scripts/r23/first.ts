/**
 * R-23's Runner view, the deaths traced: on every open deal of the arms whose game changed (moved.json; the arms' own results are not
 * used), srcor plays to the first Runner pick where srcr's differs. From there both picks are played to the END of the game, each by its
 * own Runner against srcor's Corp, `seeds` id variants a side. One JSON line a board: the two picks, what srcr without breakerRelief
 * (srcrn) picks, and win / death / death within two turns for each.   ARGS "seeds=6 part=0/2" SHARD=k/256
 */
/* eslint-disable */
import { readFileSync } from 'node:fs';
const load = async (at: string) => { const g = (m: string) => import(`${process.cwd()}/${at}/${m}.ts`) as any; return { C: await g('core/index'), A: await g('ai/index'), D: await g('data/decks'), P: await g('data/testDecks/standardPool'), L: await g('ai/playout'), V: await g('ai/valueModel') }; };
const T: any = { now: await load('srcor'), fix: await load('srcr'), rn: await load('srcrn') }; const { C, D, P, L } = T.now;
const arg = (n: string, d: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${n}=(\\S+)`))?.[1] ?? d;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number), [pk, po] = arg('part', '0/1').split('/').map(Number), seeds = Number(arg('seeds', '6'));
const back = (d: any) => P.STANDARD_HELD_BACK.includes(d.id), side = (x: string) => P.STANDARD_POOL_DECKS.filter((d: any) => d.side === x && !back(d));
const deals = side('corp').flatMap((corp: any) => side('runner').map((runner: any) => ({ corp, runner }))).flatMap((d: any) => Array.from({ length: 8 }, () => d));
const all = (JSON.parse(readFileSync('scripts/r23/moved.json', 'utf8')) as number[]).filter((_, i) => i % po === pk).filter((_, i) => i % of === k);
const name = (s: any, i?: string) => { const c = i && C.findCardAnywhere(s, i); return c ? C.cardDef(c).title : i ?? ''; };
const f = (s: any, a: any) => !a ? '-' : [a.type, name(s, a.cardInstanceId), a.targetServerId ?? a.serverId ?? '', (a.choice?.cardInstanceIds ?? []).map((x: string) => name(s, x)).join('+'), a.choice?.optionId ?? '', ...(a.trashFirst ?? []).map((x: string) => '-' + name(s, x))].filter(Boolean).join(' ');
const copy = (X: any, who: string, a: any) => {
  const c = X.A.createAgent(who, 'normal');
  for (const key of Object.keys(a)) {
    if (typeof a[key] === 'function') continue;
    try {
      const v = structuredClone(a[key]), d = Object.getOwnPropertyDescriptor(c, key), pr = c[key] && typeof c[key] === 'object' ? Object.getPrototypeOf(c[key]) : null;
      if (d?.writable && (!pr || [Object.prototype, Array.prototype, Map.prototype, Set.prototype].includes(pr))) c[key] = v; else Object.assign(c[key], v);
    } catch { /* keeps the fresh agent's own */ }
  }
  return c;
};
const clear = () => { for (const n of ['now', 'fix', 'rn']) T[n].V.clearBuildTargets(); };
for (const seed of all) {
  const { corp, runner } = deals[seed % 10000]; clear();
  const g: any = new L.GameRunner({ ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } }, { corp: T.now.A.createAgent('corp', 'normal'), runner: T.now.A.createAgent('runner', 'normal') });
  const agents: any = { corp: null, runner: null }; let done = false;
  const mine: any = (g as any).agents ?? (g as any).players;
  while (!g.state.winner && !done) {
    const s = g.state;
    if (C.actingSide(s) === 'runner') {
      const mem = copy(T.fix, 'runner', mine.runner), mr = copy(T.now, 'runner', mine.runner), mc = copy(T.now, 'corp', mine.corp);
      let a: any; try { a = mem.chooseAction(structuredClone(s)); } catch { a = null; }
      const before = structuredClone(s);
      if (!g.step()) break;
      if (a && JSON.stringify(a) !== JSON.stringify(g.last)) {
        done = true; let rn: any = null; try { rn = copy(T.rn, 'runner', mr).chooseAction(structuredClone(before)); } catch { /* none */ }
        const res: any = { now: [], fix: [] };
        for (let v = 1; v <= seeds; v++) for (const n of v % 2 ? ['now', 'fix'] : ['fix', 'now']) {
          clear(); const b = structuredClone(before); b.id += '-v' + v;
          const h: any = new L.GameRunner(b, { corp: copy(T.now, 'corp', mc), runner: copy(T[n], 'runner', mr) }); let m = 0;
          try { while (!h.state.winner && m++ < 4000) {
            // the changed pick itself, whatever the variant's own samples say
            if (m === 1) { const act = n === 'fix' ? a : g.last; h.state = C.executeAction(b, act); continue; }
            if (!h.step()) break; } } catch { res[n].push(null); continue; }
          const e = h.state, dead = /flatline/i.test(e.winReason ?? '') ? 1 : 0;
          res[n].push([e.winner === 'runner' ? 1 : 0, dead, dead && e.turnNumber <= before.turnNumber + 2 ? 1 : 0, dead && e.activePlayer === 'runner' ? 1 : 0, e.turnNumber - before.turnNumber]);
        }
        console.log(JSON.stringify({ board: 1, seed, corp: corp.id, runner: runner.id, t: before.turnNumber, clicks: before.runner.clicks, cr: before.runner.credits, grip: before.runner.grip.length, run: !!before.activeRun, now: f(before, g.last), fix: f(before, a), rn: f(before, rn), ...{ a: res.now, b: res.fix } }));
      }
    } else if (!g.step()) break;
  }
  if (!done) console.log(JSON.stringify({ none: 1, seed }));
}
