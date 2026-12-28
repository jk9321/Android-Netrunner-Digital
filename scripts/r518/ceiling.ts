/**
 * R-518 step 1b, a ceiling: beta plays the open lists; on a Runner turn where its steal search finds no line, the same search is asked
 * again on the same guessed boards with one click spent (the control) and, beside it, the Corp poorer by its cheapest payable unrezzed
 * central ice, by the dearest (`any`: ice on a remote without an agenda too), and at 0 credits. Also: how often the Corp rezzes ice it can pay for on a central, and
 * the turns that already do it. ARGS "from=51600000 per=1"
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { DRAIN } from '../../src/ai/runner/stealLine';
const [C, A, D, P, L, E, G]: any[] = await Promise.all(['core', 'ai', 'data/decks', 'data/testDecks/standardPool', 'ai/playout', 'core/engine/cardEffects', 'ai/diagnostics'].map(m => import(`../../src/${m}`)));
const arg = (name: string, d: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${name}=(\\S+)`))?.[1] ?? d;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const per = Number(arg('per', '1')), from = Number(arg('from', '51600000')), max = Number(arg('max', '1000000')), skipTo = Number(arg('at', '0'));
const pool: any[] = P.STANDARD_POOL_DECKS.filter((d: any) => !P.STANDARD_HELD_BACK.includes(d.id));
const corps = pool.filter((d: any) => d.side === 'corp'), runners = pool.filter((d: any) => d.side === 'runner');
const T = (c: any) => C.cardDef(c).title;
// Each round pairs every Runner with a new stretch of Corps, so a part of the deals is spread over both
const deals = Array.from({ length: per * corps.length }, (_, i) => i).flatMap(i => runners.map((runner: any, ri: number) => ({ runner, corp: corps[(i + ri * 5) % corps.length], seed: from + i * 100 + ri }))).slice(skipTo).filter((_, i) => i % of === k).slice(Number(process.env.SKIP ?? 0)).slice(0, max);
const ARMS = ['click', 'cheap', 'dear', 'any', 'zero'] as const;
const unrezzed = (s: any, v: any) => v.ice.filter((c: any) => !c.isRezzed).map((c: any) => E.rezCost(s, c)).filter((c: number) => c > 0 && c <= s.corp.credits);
for (const { runner, corp, seed } of deals) {
  const s0 = { ...C.createInitialGameState(D.deckGameSetup(seed, corp, runner)), stops: { corp: 'ai', runner: 'ai' } };
  const g: any = new L.GameRunner(s0, { corp: A.createAgent('corp', 'normal'), runner: A.createAgent('runner', 'normal') });
  const row: any = { game: 1, seed, corp: corp.id, runner: runner.id, turns: 0, lines: 0, fit: 0, none: 0, hit: { click: 0, cheap: 0, dear: 0, any: 0, zero: 0 }, capped: { click: 0, cheap: 0, dear: 0, any: 0, zero: 0 }, payable: 0, rezzed: 0, own: 0, ownSteal: 0, armMs: 0 };
  let turn = -1, runs: any[] = [];
  const flush = () => { const i = runs.findIndex((r, x) => x > 0 && r.remote && r.ok && runs.slice(0, x).some(q => q.rez)); if (i > 0) { row.own++; if (runs[i].pts) row.ownSteal++; } runs = []; };
  DRAIN.on = (s, ran, again) => {
    const remotes = Object.values(s.corp.servers).filter((v: any) => v.isRemote && v.id !== ran && v.ice.length && v.root.some((c: any) => !c.isRezzed && !c.faceUp));
    row.none++;
    if (s.runner.clicks < 2 || !remotes.length) return;
    row.fit++;
    const t0 = performance.now(), got: any = {};
    for (const arm of ARMS) { const r = again(arm); if (r.capped) row.capped[arm]++; if (r.line) row.hit[arm]++; got[arm] = { line: r.line && [...r.line.steps.map((x: any) => { const c = x.action.cardInstanceId && C.findCardAnywhere(s, x.action.cardInstanceId); return c ? T(c) : x.action.type; }), 'run ' + r.line.target].join(' > '), by: r.drains }; }
    row.armMs += performance.now() - t0;
    if (ARMS.some(a => got[a].line)) console.log(JSON.stringify({ hit: 1, seed, corp: corp.id, runner: runner.id, t: s.turnNumber, clicks: s.runner.clicks, cr: [s.runner.credits, s.corp.credits], score: [s.runner.score, s.corp.score], central: Object.values(s.corp.servers).filter((v: any) => !v.isRemote).flatMap((v: any) => v.ice.filter((c: any) => !c.isRezzed).map((c: any) => `${v.id} ${T(c)} ${E.rezCost(s, c)}`)), ran, remotes: remotes.map((v: any) => `${v.id}[${v.ice.map((c: any) => T(c) + (c.isRezzed ? '' : '* ' + E.rezCost(s, c)))}] ${v.root.map(T)}`), got }));
  };
  const t0 = performance.now();
  G.withDiagnostics((d: any) => {
    d.onSteal = (l: any) => { if (l) row.lines++; };
    for (let n = 0; n < 20000 && !g.state.winner; n++) {
      const p = g.state; if (!g.step()) break; const s = g.state;
      if (s.turnNumber !== turn || s.activePlayer !== p.activePlayer) { flush(); turn = s.turnNumber; if (s.activePlayer === 'runner') row.turns++; }
      if (s.activeRun && (!p.activeRun || s.runsThisTurn.length > p.runsThisTurn.length)) { const v = s.corp.servers[s.activeRun.server]; runs.push({ remote: !!v?.isRemote, ok: false, rez: 0, pts: 0 }); }
      const r = runs.at(-1);
      if (r && (p.activeRun || s.activeRun)) {
        const up = new Set(Object.values(p.corp.servers).flatMap((v: any) => v.ice).filter((c: any) => c.isRezzed).map((c: any) => c.instanceId));
        for (const v of Object.values(s.corp.servers) as any[]) for (const c of v.ice) if (c.isRezzed && !up.has(c.instanceId)) { r.rez++; if (!v.isRemote) row.rezzed++; }
        r.pts += s.runner.score - p.runner.score; r.ok ||= !!s.runsThisTurn.at(-1)?.successful;
      }
      // A central's unrezzed ice the Corp can pay for, once the Runner is at it
      const at = s.activeRun, was = p.activeRun;
      if (at && at.server && !s.corp.servers[at.server]?.isRemote && (at.phase !== was?.phase || at.icePosition !== was?.icePosition) && /approach/i.test(String(at.phase))) {
        const c = s.corp.servers[at.server].ice[at.icePosition]; if (c && !c.isRezzed && unrezzed(s, { ice: [c] }).length) row.payable++;
      }
    }
  });
  flush();
  row.lines -= ARMS.reduce((a, x) => a + row.hit[x], 0);
  row.ms = Math.round(performance.now() - t0); row.armMs = Math.round(row.armMs); row.win = g.state.winner; row.end = g.state.turnNumber;
  console.log(JSON.stringify(row));
}
