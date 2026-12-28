/**
 * R-505, the Runner's own row: src (beta 73cd1891) plays the step 0 games, both sides; at every ask of an agent the new tree's agent
 * (srcall, ai-r505-runner-pace), carrying the playing agent's memory, is asked on the same board. At a turn's first changed pick the
 * rest of the turn is played by each, the other side src's. Stowaways by server counted apart. No strength is read here. Measurement only.
 *   ARGS="from=50220000 per=2 [max=1]"
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '50220000')), per = Number(arg('per', '2')), max = Number(arg('max', '1000000'));
const load = async (at: string): Promise<any> => { const [C, A, L, D, P] = await Promise.all(['core', 'ai', 'ai/playout', 'data/decks', 'data/testDecks/standardPool'].map(m => import(`../../${at}/${m}`))); return { C, A, L, D, P }; };
const NAMES = ['all'];
const STOWAWAY = '36024';
const home = (s: any, id?: string): string => (Object.values(s.corp.servers) as any[]).find(v => v.ice.some((c: any) => c.instanceId === id))?.id.replace(/-?\d+$/, '') ?? '';
/** Stowaways hosted, by server. */
const stow = (s: any) => s.runner.rig.programs.filter((c: any) => c.cardCode === STOWAWAY).map((c: any) => home(s, c.hostedOnId)).reduce((o: any, k: string) => ({ ...o, [k]: (o[k] ?? 0) + 1 }), {});
/** Where a click puts a Stowaway, or ''. */
const puts = (s: any, a: any): string => (a?.type === 'INSTALL_CARD' && s.runner.grip.find((c: any) => c.instanceId === a.cardInstanceId)?.cardCode === STOWAWAY ? home(s, a.hostInstanceId) || '?' : '');
const B = await load('src'), T: any = {};
for (const n of NAMES) T[n] = await load('src' + n);
const { C, L } = B, j = (x: any) => JSON.stringify(x);
const open = (B.P.STANDARD_POOL_DECKS as any[]).filter(d => !B.P.STANDARD_HELD_BACK.includes(d.id));
const deals = open.filter(d => d.side === 'corp').flatMap(corp => open.filter(d => d.side === 'runner').flatMap(runner => Array.from({ length: per }, () => ({ corp, runner }))));
const stride = [101, 103, 107].find(p => deals.length % p !== 0)!;
const copy = (X: any, side: string, a: any) => {
  const c = X.A.createAgent(side, 'normal');
  for (const k of Object.keys(a)) {
    if (typeof a[k] === 'function') continue;
    try {
      const v = structuredClone(a[k]), d = Object.getOwnPropertyDescriptor(c, k), pr = c[k] && typeof c[k] === 'object' ? Object.getPrototypeOf(c[k]) : null;
      if (d?.writable && (!pr || [Object.prototype, Array.prototype, Map.prototype, Set.prototype].includes(pr))) c[k] = v; else Object.assign(c[k], v);
    } catch { /* keeps the fresh agent's own */ }
  }
  return c;
};
const f = (s: any, a: any) => { const n = (i?: string) => { const c = i && C.findCardAnywhere(s, i); return c ? C.cardDef(c).title : i; }; return !a ? '-' : [a.type, n(a.cardInstanceId), a.hostInstanceId ? '@' + n(a.hostInstanceId) : '', a.targetServerId ?? a.serverId ?? '', (a.choice?.cardInstanceIds ?? []).map(n).join('+'), a.choice?.optionId ? n(a.choice.optionId) : '', ...(a.trashFirst ?? a.choice?.trashFirst ?? []).map((x: string) => '-' + n(x))].filter(Boolean).join(' '); };
const card = (c: any) => C.cardDef(c).title + (c.isRezzed ? '' : '*') + (c.advancementCounters ? '+' + c.advancementCounters : '');
const board = (s: any) => ({ score: `${s.corp.score}-${s.runner.score}`, cr: `${s.corp.credits}-${s.runner.credits}`, hq: s.corp.hq.map((c: any) => C.cardDef(c).title), agendas: s.corp.hq.filter((c: any) => C.cardDef(c).type_code === 'agenda').length, down: s.corp.archives.faceDown.length, rig: s.runner.rig.programs.map((c: any) => C.cardDef(c).title), servers: Object.fromEntries(Object.values(s.corp.servers).filter((v: any) => v.ice.length || v.root.length).map((v: any) => [v.id, `${v.ice.map(card).join(',')} | ${v.root.map(card).join(',')}`])) });
function rest(s0: any, side: 'corp' | 'runner', X: any, from_: any) {
  const other = side === 'corp' ? 'runner' : 'corp';
  const g: any = new L.GameRunner(structuredClone(s0), { [side]: copy(X, side, from_[side]), [other]: copy(B, other, from_[other]) } as any);
  const did: string[] = [], t = s0.turnNumber; let n = 0;
  while (!g.state.winner && g.state.activePlayer === side && g.state.turnNumber === t && n++ < 600) { const b = g.state; if (!g.step()) break; if (g.last?.player === side && g.last.type !== 'PASS' && !(side === 'runner' && b.activeRun)) did.push(f(b, g.last)); }
  const x = g.state, ice = (id: string) => x.corp.servers[id].ice.length, up = (id: string) => x.corp.servers[id].ice.filter((c: any) => c.isRezzed).length;
  return { did, stow: stow(x), pts: x[side].score - s0[side].score, win: x.winner ?? '', hqIce: ice('hq'), hqUp: up('hq'), rdUp: up('rd'), rdIce: ice('rd'), arIce: ice('archives'), remoteIce: Object.values(x.corp.servers).filter((v: any) => v.isRemote).reduce((k: number, v: any) => k + v.ice.length, 0), hq: x.corp.hq.length, hqAg: x.corp.hq.filter((c: any) => C.cardDef(c).type_code === 'agenda').length, cr: x[side].credits };
}
for (let i = shard, done = 0; i < deals.length && done < max; i += shards, done++) {
  const at = (i * stride) % deals.length, { corp, runner } = deals[at], seed = from + at;
  const a: any = { corp: B.A.createAgent('corp', 'normal'), runner: B.A.createAgent('runner', 'normal') };
  const zero = () => Object.fromEntries(NAMES.map(n => [n, 0]));
  const row: any = { game: 1, seed, corp: corp.id, runner: runner.id, asks: { corp: 0, runner: 0 }, changed: { corp: zero(), runner: zero() }, turnsHit: { corp: zero(), runner: zero() }, turns: 0, err: 0, stowBase: {}, stowNew: {} };
  const last: any = {};
  const watch = (side: 'corp' | 'runner') => new Proxy(a[side], { get: (t: any, fn: string) => (!['chooseAction', 'chooseRez', 'chooseOffTurn'].includes(fn) || !t[fn] ? (typeof t[fn] === 'function' ? t[fn].bind(t) : t[fn]) : (s: any, ...more: any[]) => {
    const asked: any = {};
    for (const n of NAMES) asked[n] = copy(T[n], side, t);
    const before = { corp: copy(B, 'corp', a.corp), runner: copy(B, 'runner', a.runner) };
    const was = t[fn](s, ...more), w = j(was), hit: string[] = [], picks: any = {};
    row.asks[side]++;
    if (side === 'runner' && fn === 'chooseAction') { const w0 = puts(s, was); if (w0) row.stowBase[w0] = (row.stowBase[w0] ?? 0) + 1; }
    for (const n of NAMES) { try { const now = asked[n][fn](structuredClone(s), ...more.map(m => structuredClone(m))); if (side === 'runner' && fn === 'chooseAction') { const w1 = puts(s, now); if (w1) row.stowNew[w1] = (row.stowNew[w1] ?? 0) + 1; } if (j(now) !== w) { hit.push(n); picks[n] = f(s, now); row.changed[side][n]++; if (last[side + n] !== s.turnNumber) { last[side + n] = s.turnNumber; row.turnsHit[side][n]++; } } } catch (e: any) { row.err++; picks.err = e.message; } }
    if (hit.length) console.log(j({ pick: 1, seed, corp: corp.id, runner: runner.id, side, fn, t: s.turnNumber, active: s.activePlayer, run: !!s.activeRun, was: f(s, was), hit, picks, ...(side === 'corp' && hit.includes('all') ? { board: board(s) } : {}) }));
    if (hit.includes('all') && s.activePlayer === side && fn === 'chooseAction' && last['play' + side] !== s.turnNumber) {
      last['play' + side] = s.turnNumber;
      console.log(j({ turn: 1, seed, corp: corp.id, runner: runner.id, side, t: s.turnNumber, clicks: s[side].clicks, board: board(s), stow: stow(s), base: rest(s, side, B, before), all: rest(s, side, T.all, before) }));
    }
    return was;
  }) });
  const g = new L.GameRunner({ ...C.createInitialGameState(B.D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } }, { corp: watch('corp'), runner: watch('runner') });
  for (let m = 0; m < 20000 && !g.state.winner && g.step(); m++);
  row.turns = g.state.turnNumber; row.win = g.state.winner;
  console.log(j(row));
}
