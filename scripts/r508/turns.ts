/**
 * R-508's addition: src (ai-r508-cover 283650ae) v srcdig (digValue too), srchost (oneIceHost too) and srcboth on the 192 recorded
 * Umbrella games. Runner: every decision with a Chromatophores in the grip, the rig or a search; at a turn's first changed pick the
 * rest of the turn and the Corp's next turn are played on by each, the Corp being src's, with `seeds` id variants (the recorded hidden
 * cards). Corp: every decision with Chromatophores anywhere but the heap. One line a changed pick, a turn's playouts, a game. Measurement only.
 *   ARGS="report=147 turns=6,8,11 seeds=4": a human game's Runner turns, each played whole from its first click by both trees
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
const arg = (k: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1];
const load = async (at: string) => { const [C, A, D, P, L] = await Promise.all(['core', 'ai', 'data/decks', 'data/testDecks/standardPool', 'ai/playout'].map(m => import(`../../${at}/${m}`))); return { C, A, D, P, L } as any; };
const T: Record<string, any> = { now: await load('src'), dig: await load('srcdig'), host: await load('srchost'), cover: await load('srcboth') };
const { C, D, P, L } = T.now, CH = '35030', UMB = '34027', SLAP = '34026';
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const seeds = Number(arg('seeds') ?? 2), report = arg('report'), turns = arg('turns')?.split(',').map(Number);
const deck = (id: string) => P.STANDARD_POOL_DECKS.find((d: any) => d.id === id);
const games = report ? [JSON.parse(readFileSync(`tests/fixtures/human-games/report-${report}.json`, 'utf8'))] : readFileSync('scripts/r508/games.jsonl', 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const isTrojan = (c: any) => /trojan/i.test(C.cardDef(c).keywords ?? '');
const j = (x: any) => JSON.stringify(x);
const namer = (s: any) => (i?: string) => { const c = i && C.findCardAnywhere(s, i); return c ? C.cardDef(c).title : i; };
const f = (s: any, a: any) => { const n = namer(s); return !a ? '-' : [a.type, n(a.cardInstanceId), a.hostInstanceId ? '@' + n(a.hostInstanceId) : '', a.targetServerId ?? a.serverId ?? '', (a.choice?.cardInstanceIds ?? []).map(n).join('+'), a.choice?.optionId ? n(a.choice.optionId) : '', ...(a.trashFirst ?? a.choice?.trashFirst ?? []).map((x: string) => '-' + n(x))].filter(Boolean).join(' '); };
/** A fresh agent of tree `X` with what `a` remembers. */
const copy = (X: any, side: string, a: any) => {
  const c = X.A.createAgent(side, 'normal');
  for (const key of Object.keys(a)) {
    if (typeof a[key] === 'function') continue;
    try {
      const v = structuredClone(a[key]), d = Object.getOwnPropertyDescriptor(c, key), pr = c[key] && typeof c[key] === 'object' ? Object.getPrototypeOf(c[key]) : null;
      if (d?.writable && (!pr || [Object.prototype, Array.prototype, Map.prototype, Set.prototype].includes(pr))) c[key] = v; else Object.assign(c[key], v);
    } catch { /* keeps the fresh agent's own */ }
  }
  return c;
};
/** The rest of this Runner turn and the Corp's next one, by tree `n`'s Runner. */
function play(s0: any, n: string, from: any, v: number) {
  const st = structuredClone(s0); if (v) st.id += '-v' + v;
  const t = st.turnNumber, g: any = new L.GameRunner(st, { corp: T.now.A.createAgent('corp', 'normal'), runner: copy(T[n], 'runner', from) });
  const o: any = { pts: 0, win: 0, dead: 0, runs: 0, ok: 0, click: 0, inRun: 0, chOnSlap: 0, umb: 0, cr: 0, cards: 0, did: [] as string[] };
  const had = new Set(st.runner.rig.programs.map((c: any) => c.instanceId));
  let own = true, steps = 0;
  while (!g.state.winner && steps++ < 1500) {
    const b = g.state; if (!g.step()) break; const x = g.state;
    if (own) {
      for (const p of x.runner.rig.programs) if (!had.has(p.instanceId)) {
        had.add(p.instanceId);
        if (b.activeRun) o.inRun++; else if (isTrojan(p)) o.click++;
        if (p.cardCode === CH && x.runner.rig.programs.some((q: any) => q.cardCode === SLAP && q.hostedOnId === p.hostedOnId)) o.chOnSlap++;
      }
      if (g.last?.player === 'runner' && !b.activeRun && !C.activePrompt(b)) o.did.push(f(b, g.last));
      if (x.winner || x.activePlayer !== 'runner') {
        own = false; o.pts = x.runner.score - st.runner.score; o.runs = b.runsThisTurn.length; o.ok = b.runsThisTurn.filter((r: any) => r.successful).length;
        o.umb = +x.runner.rig.programs.some((q: any) => q.cardCode === UMB); o.cr = x.runner.credits; o.cards = x.runner.grip.length;
      }
    } else if (x.activePlayer === 'runner' && x.turnNumber > t) break;
  }
  o.win = +(g.state.winner === 'runner'); o.dead = +(g.state.winner === 'corp' && g.state.corp.score < 7);
  return o;
}
games.forEach((g: any, gi: number) => {
  if (!report && gi % of !== k) return;
  let s: any = report ? { ...C.createInitialGameState(D.deckGameSetup(g.config.seed, g.config.corpDeck, g.config.runnerDeck)), stops: { corp: 'ai', runner: 'ai' } } : { ...C.createInitialGameState(D.deckGameSetup(g.seed, deck(g.corp), deck('std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } };
  const ag: any = Object.fromEntries(Object.entries(T).map(([n, X]) => [n, { runner: X.A.createAgent('runner', 'normal'), corp: X.A.createAgent('corp', 'normal') }]));
  const row: any = { game: gi, asks: 0, cover: 0, dig: 0, host: 0, corpDig: 0, corpHost: 0, corpAsks: 0, corp: 0, turns: 0, err: 0 };
  let done = -1;
  const ask = (side: string, call: (a: any, st: any) => any) => { const q: any = {}; for (const n of Object.keys(T)) { try { q[n] = call(ag[n][side], structuredClone(s)); } catch (e: any) { q[n] = { type: 'ERR ' + e.message }; row.err++; } } return q; };
  const both = (at: any, note: any) => { for (let v = 0; v < seeds; v++) console.log(j({ turn: 1, game: gi, seed: g.seed ?? report, corp: g.corp, t: at.turnNumber, v, ...note, now: play(at, 'now', ag.now.runner, v), cover: play(at, 'cover', ag.now.runner, v) })); row.turns++; };
  for (const m of g.moves) {
    const p = C.activePrompt(s), side = C.actingSide(s), rn = s.runner, w = s.priority;
    for (const n of Object.keys(T)) ag[n].runner.runnerContext().remember(s);
    if (report) {
      if (s.activePlayer === 'runner' && !s.winner && turns!.includes(s.turnNumber) && done !== s.turnNumber && rn.clicks === 4) { done = s.turnNumber; both(s, {}); }
    } else {
      const has = [...rn.grip, ...rn.rig.programs].some((c: any) => c.cardCode === CH) || (p?.candidateIds ?? []).some((i: string) => C.findCardAnywhere(s, i)?.cardCode === CH);
      if (m.player === 'runner' && side === 'runner' && has && (p || s.activePlayer === 'runner')) {
        const q = ask('runner', (a, st) => a.chooseAction(st)), c = j(q.now) !== j(q.cover);
        row.asks++; row.cover += +c; row.dig += +(j(q.now) !== j(q.dig)); row.host += +(j(q.now) !== j(q.host));
        if (c) {
          const note = { clicks: rn.clicks, cr: rn.credits, run: !!s.activeRun, umb: rn.rig.programs.some((x: any) => x.cardCode === UMB), nowPick: f(s, q.now), coverPick: f(s, q.cover), dig: j(q.now) !== j(q.dig), host: j(q.now) !== j(q.host) };
          console.log(j({ pick: 1, game: gi, seed: g.seed, t: s.turnNumber, ...note, did: f(s, m) }));
          if (done !== s.turnNumber && s.activePlayer === 'runner') { done = s.turnNumber; both(s, note); }
        }
      }
      if (m.player === 'corp' && side === 'corp' && (has || rn.stack.some((c: any) => c.cardCode === CH))) {
        const window = !p && w && w.holder !== s.activePlayer;
        const q = window ? (/^approach_(ice|server)$/.test(w.step) ? ask('corp', (a, st) => a.chooseRez?.(st, L.rezCandidates(st, w.step)) ?? null) : null) : ask('corp', (a, st) => a.chooseAction(st));
        if (q) { row.corpAsks++; row.corpDig += +(j(q.now) !== j(q.dig)); row.corpHost += +(j(q.now) !== j(q.host)); if (j(q.now) !== j(q.cover)) { row.corp++; console.log(j({ corpPick: 1, game: gi, seed: g.seed, corp: g.corp, t: s.turnNumber, active: s.activePlayer, nowPick: f(s, q.now), coverPick: f(s, q.cover) })); } }
      }
    }
    try { s = C.executeAction(s, m); } catch (e: any) { console.log(j({ stop: e.message, game: gi })); break; }
  }
  if (!report) console.log(j(row));
});
