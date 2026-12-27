/**
 * Is an ordinary Botulus install (memory free) worth it? Pop Sound against the 12 open Corps on beta's tree; at the first one the
 * Runner makes, the board is played on `per` times each way: `made` = the install, `barred` = that card not installed on that turn
 * or the Runner's next two (the best other action instead). Shuffles as forward.ts. One JSON line a board and shuffle. Measurement only.
 *   ARGS: from=<seed> deals=<games a Corp> per=<shuffles>
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const arg = (k: string, d: number) => Number(new RegExp(`${k}=(\\d+)`).exec(process.env.ARGS ?? '')?.[1] ?? d);
const from = arg('from', 0), deals = arg('deals', 40), per = arg('per', 4), max = arg('max', 1e9);
const at = 'srcbase', C: any = await import(`../../${at}/core`), A: any = await import(`../../${at}/ai`), P: any = await import(`../../${at}/ai/playout`), V: any = await import(`../../${at}/ai/valueModel`), D: any = await import(`../../${at}/data/decks`), L: any = await import(`../../${at}/data/testDecks/standardPool`);
const pool = L.STANDARD_POOL_DECKS as any[], runner = pool.find(d => d.id === 'std-pop-sound'), corps = pool.filter(d => d.side === 'corp' && !/A Perfect Flag|nobody has to drown|Twink by the Pool/i.test(d.name));
const BOTULUS = '30004';

function shuffled(s0: any, seed: number, k: number): any {
  const s = structuredClone(s0);
  if (!k) return s;
  const rng = C.createRng((seed * 7919 + k * 104729) >>> 0);
  C.shuffleInPlace(rng, s.runner.stack);
  const marks = s.corp.rdKnownToRunner ?? [], known = new Set((s.corp.rdKnownToCorp ?? []).map((e: any) => e.at)), rd = s.corp.rd;
  const ok = (x: any[]) => marks.every((e: any) => { const i = x.findIndex(c => c.instanceId === e.id); return i < 0 || (i >= e.lo && i <= e.hi); });
  for (let t = 0; t < 300; t++) {
    const free = rd.filter((_: any, i: number) => !known.has(i)); C.shuffleInPlace(rng, free);
    const next = rd.map((c: any, i: number) => (known.has(i) ? c : free.shift()));
    if (ok(next)) { s.corp.rd = next; break; }
  }
  s.rng = C.createRng(rng.state);
  return s;
}
const hosted = (a: any, id?: string) => a?.type === 'INSTALL_CARD' && !!a.hostInstanceId && (!id || a.cardInstanceId === id);

function on(s: any, move: any, mem: any, made: boolean) {
  V.clearBuildTargets();
  const start = s.turnNumber, B = move.cardInstanceId, r: any = A.createAgent('runner', 'normal'); r.memory = new Map(mem.memory); r.planMemory = structuredClone(mem.planMemory);
  let barred = 0;
  if (!made) {
    const choose = r.chooseAction.bind(r);
    r.chooseAction = (st: any) => {
      const a = choose(st);
      if (!hosted(a, B) || st.turnNumber > start + 2) return a;
      barred++;
      return r.rankMainActions(st).find((q: any) => !hosted(q.action, B) && C.isLegalAction(st, q.action))?.action ?? { type: 'GAIN_CREDIT', player: 'runner' };
    };
  }
  const g = new P.GameRunner(made ? C.executeAction(s, move) : s, { corp: A.createAgent('corp', 'normal'), runner: r });
  let subs = 0, later = 0;
  for (let n = 0; n < 20000 && !g.state.winner; n++) {
    const b = g.state as any; if (!g.step()) break; const a = g.state as any, find = (x: any) => x.runner.rig.programs.find((c: any) => c.instanceId === B);
    if (!later && !find(b) && find(a)) later = b.turnNumber;
    if (b.activeRun && find(b) && find(a)) subs += Math.max(0, (find(b).tokens?.virus ?? 0) - (find(a).tokens?.virus ?? 0));
  }
  const e = g.state as any;
  return { win: e.winner === 'runner' ? 1 : 0, dead: /flatline/i.test(e.winReason ?? '') ? 1 : 0, rp: e.runner.score, cp: e.corp.score, turns: e.turnNumber - start, subs, later, barred };
}
const jobs = corps.flatMap((corp, c) => Array.from({ length: deals }, (_, d) => ({ corp, i: c * deals + d }))).sort((p, q) => (p.i % deals) - (q.i % deals));
for (const { corp, i } of jobs.filter((_, j) => j % shards === shard).slice(0, max)) {
  const seed = from + i; V.clearBuildTargets();
  const r: any = A.createAgent('runner', 'normal'), g = new P.GameRunner({ ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } }, { corp: A.createAgent('corp', 'normal'), runner: r });
  let hit = false;
  for (let n = 0; n < 20000 && !g.state.winner && !hit; n++) {
    const s = g.state as any, mem = { memory: [...r.memory], planMemory: structuredClone(r.planMemory) };
    if (!g.step()) break;
    const m = g.last as any;
    if (m.player !== 'runner' || !hosted(m) || m.trashFirst?.length || C.findCardAnywhere(s, m.cardInstanceId)?.cardCode !== BOTULUS || s.activeRun || s.runner.clicks < 1) continue;
    hit = true;
    const v: any = Object.values(s.corp.servers).find((q: any) => q.ice.some((c: any) => c.instanceId === m.hostInstanceId)), h = C.findCardAnywhere(s, m.hostInstanceId);
    for (let k = 0; k < per; k++) { const b = shuffled(s, seed, k); console.log(JSON.stringify({ seed, k, corp: corp.id, t: s.turnNumber, server: v.id, remote: !!v.isRemote, root: v.root.length, host: h.isRezzed ? C.cardDef(h).title : '?', made: on(b, m, mem, true), barred: on(b, m, mem, false) })); }
  }
  if (!hit) console.log(JSON.stringify({ seed, none: 1 }));
}
