/**
 * R-500 check 3: Pop Sound's 634 first ordinary Botulus installs of run 52146309224 (scripts/r496/install-boards.json), replayed on
 * srcbase/ to the board; the new tree's Runner, with the same memory, is asked there: its pick, and what it does with the rest of
 * that turn. Then srcbase's game runs three turns on: what the Corp puts in that server, and whether the Botulus is used there.
 * One JSON line a board. Measurement only.   ARGS: max=<boards a shard>
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const max = Number(/max=(\d+)/.exec(process.env.ARGS ?? '')?.[1] ?? 1e9);
async function load(at: string): Promise<any> {
  const [C, A, P, D, L, V, N] = await Promise.all(['core', 'ai', 'ai/playout', 'data/decks', 'data/testDecks/standardPool', 'ai/valueModel', 'ai/runnerAI'].map(m => import(`../../${at}/${m}`)));
  return { C, A, P, D, L, V, N };
}
const { C, A, P, D, L, V } = await load('srcbase'), F = await load('src');
const deck = (id: string) => L.STANDARD_POOL_DECKS.find((d: any) => d.id === id), T = (c: any) => C.cardDef(c).title;
const show = (s: any, a: any) => { const c = a.cardInstanceId && C.findCardAnywhere(s, a.cardInstanceId); return `${a.type}${c ? ' ' + T(c) : ''}${a.targetServerId ? ' ' + a.targetServerId : ''}`; };
const boards: [number, string, number, string][] = JSON.parse(readFileSync(new URL('./install-boards.json', import.meta.url), 'utf8'));
for (const [seed, corp, t, server] of boards.filter((_, i) => i % shards === shard).slice(0, max)) {
  V.clearBuildTargets(); F.V.clearBuildTargets();
  const r: any = A.createAgent('runner', 'normal'), g = new P.GameRunner({ ...C.createInitialGameState(D.deckGameSetup(seed, deck(corp), deck('std-pop-sound'))), stops: { corp: 'ai', runner: 'ai' } }, { corp: A.createAgent('corp', 'normal'), runner: r });
  let row: any;
  for (let n = 0; n < 20000 && !g.state.winner && g.state.turnNumber <= t && !row; n++) {
    const s: any = g.state, mem = { memory: [...r.memory], planMemory: structuredClone(r.planMemory) };
    if (!g.step()) break;
    const a: any = g.last;
    if (a?.type !== 'INSTALL_CARD' || !a.hostInstanceId || a.trashFirst?.length || s.turnNumber !== t || s.activeRun || !s.corp.servers[server]?.ice.some((c: any) => c.instanceId === a.hostInstanceId)) continue;
    const isB = (q: any) => q.type === 'INSTALL_CARD' && !!q.hostInstanceId, sv = s.corp.servers[server], h = sv.ice.find((c: any) => c.instanceId === a.hostInstanceId);
    const agent = () => { const b: any = F.A.createAgent('runner', 'normal'); b.memory = new Map(mem.memory); b.planMemory = structuredClone(mem.planMemory); return b; };
    const pick = agent().chooseAction(structuredClone(s));
    const rank = agent().rankMainActions(structuredClone(s)), best = rank.find((q: any) => isB(q.action));
    const where = (st: any, q: any) => { const v: any = Object.values(st.corp.servers).find((x: any) => x.ice.some((c: any) => c.instanceId === q.hostInstanceId)); return `${v.id}${v.isRemote && !v.root.length ? '(empty)' : ''}`; };
    // The rest of the turn as the new tree plays it
    const f = new F.P.GameRunner(structuredClone(s), { corp: F.A.createAgent('corp', 'normal'), runner: agent() }), line: string[] = []; let later: string | undefined;
    for (let k = 0; k < 400 && !f.state.winner && f.state.turnNumber === t && f.state.activePlayer === 'runner'; k++) { const b = f.state; if (!f.step()) break; if (f.last?.player === 'runner' && b.activePlayer === 'runner' && !b.activeRun && !b.pendingPrompts.length) line.push(show(b, f.last)); if (isB(f.last) && !later) later = where(b, f.last); }
    row = { seed, corp, t, server, remote: !!sv.isRemote, root: sv.root.length, host: h.isRezzed ? T(h) : '?', only: Object.values(s.corp.servers).filter((v: any) => v.isRemote).length === 1, credits: s.runner.credits, pick: show(s, pick), first: isB(pick) ? where(s, pick) : '', later: later ?? '', gap: best ? +(best.score - rank[0].score).toFixed(2) : null, line, put: [], runs: 0, subs: 0 };
    const seen = new Set(sv.root.map((c: any) => c.instanceId)), find = (x: any) => x.runner.rig.programs.find((c: any) => c.instanceId === a.cardInstanceId);
    for (let prev: any = g.state; !prev.winner && prev.turnNumber <= t + 3;) {
      if (!g.step()) break; const q: any = g.state;
      for (const c of q.corp.servers[server]?.root ?? []) if (!seen.has(c.instanceId)) { seen.add(c.instanceId); row.put.push(`${q.turnNumber - t} ${C.cardDef(c).type_code} ${T(c)}`); }
      if (q.activeRun?.server === server && !prev.activeRun) row.runs++;
      if (prev.activeRun && find(prev) && find(q)) row.subs += Math.max(0, (find(prev).tokens?.virus ?? 0) - (find(q).tokens?.virus ?? 0));
      if (q.runner.score > prev.runner.score && prev.activeRun?.server === server) row.steal = q.turnNumber - t;
      prev = q;
    }
  }
  console.log(JSON.stringify(row ?? { seed, miss: 1 }));
}
