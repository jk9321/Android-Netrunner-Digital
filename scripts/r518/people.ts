/** R-518 step 1a: people's Runner turns in the recorded games with a remote run in after another run of the same turn: what the first made the Corp pay. No AI, no play. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readdirSync, readFileSync } from 'node:fs';
const C: any = await import('../../src/core'), DK: any = await import('../../src/data/decks'), E: any = await import('../../src/core/engine/cardEffects');
const D = new URL('../../tests/fixtures/human-games/', import.meta.url).pathname, T = (c: any) => C.cardDef(c).title;
const count: any = {}, add = (era: string, k: string) => { (count[era] ??= {})[k] = (count[era][k] ?? 0) + 1; };
const files = readdirSync(D).filter(f => /report-\d+\.json/.test(f)).sort((a, b) => Number(/\d+/.exec(a)) - Number(/\d+/.exec(b)));
const costs = (s: any, id: string) => (s.corp.servers[id]?.ice ?? []).filter((c: any) => !c.isRezzed).map((c: any) => ({ t: T(c), c: E.rezCost(s, c) }));
for (const f of files) {
  const d = JSON.parse(readFileSync(D + f, 'utf8')); if (d.config.ai !== 'corp' || !d.moves?.length) continue;
  const n = Number(/\d+/.exec(f)), era = n >= 121 ? 'new' : 'old';
  let s: any = d.startsAt === 'state' ? structuredClone(d.state) : C.createInitialGameState(DK.deckGameSetup(d.config.seed, d.config.corpDeck, d.config.runnerDeck));
  if (d.startsAt !== 'state' && d.startStops) s = { ...s, stops: d.startStops };
  add(era, 'games');
  let runs: any[] = [], turn = -1, broke = false;
  const flush = () => {
    if (!runs.length) return;
    if (runs.length > 1) add(era, 'turns with 2+ runs');
    const i = runs.findIndex((r, x) => x > 0 && r.remote && r.ok); if (i < 0) return;
    add(era, 'remote run in after another run');
    const r = runs[i], before = runs.slice(0, i), paid = before.filter(x => x.rez.some((z: any) => z.ice));
    if (r.points) add(era, '  and it stole');
    if (!paid.length) return;
    add(era, '  an ice was rezzed in an earlier run'); if (r.points) add(era, '  an ice was rezzed in an earlier run, and it stole');
    const first = before[0], ices = r.unrezzed, sum = ices.reduce((a: number, x: any) => a + x.c, 0);
    const out = ices.some((x: any) => x.c <= first.corp && x.c > r.corp), joint = !out && ices.length > 1 && sum <= first.corp && sum > r.corp;
    if (out || joint) { add(era, '  DRAINED: an ice on the remote it could pay before and not after'); if (r.points) add(era, '  DRAINED, and it stole'); }
    console.log(`#${n} T${turn} ${era} ${out ? 'DRAINED' : joint ? 'DRAINED (both)' : '-'} steal ${r.points} | ` + runs.slice(0, i + 1).map(x => `${x.id}${x.ok ? '' : '(out)'} Corp ${x.corp}->${x.end} rez ${x.rez.map((z: any) => z.t).join('+') || '-'} pts ${x.points}`).join(' ; ') + ` | remote's unrezzed ice: ${ices.map((x: any) => `${x.t} ${x.c}`).join(', ') || 'none'}`);
  };
  const up = (x: any) => new Set(Object.values(x.corp.servers).flatMap((v: any) => [...v.ice, ...v.root]).filter((c: any) => c.isRezzed).map((c: any) => c.instanceId));
  for (const m of d.moves) {
    const p = s; try { s = C.executeAction(s, m); } catch { broke = true; break; }
    if (s.turnNumber !== turn || s.activePlayer !== p.activePlayer) { flush(); runs = []; turn = s.turnNumber; }
    if (s.activePlayer === 'runner' && p.activePlayer !== 'runner') add(era, 'Runner turns');
    if (s.activeRun && (!p.activeRun || s.runsThisTurn.length > p.runsThisTurn.length)) { const id = s.activeRun.server; runs.push({ id, remote: !!s.corp.servers[id]?.isRemote, corp: p.corp.credits, unrezzed: costs(p, id), rez: [], points: 0, end: p.corp.credits, ok: false }); }
    const r = runs.at(-1);
    if (r && (p.activeRun || s.activeRun)) {
      const was = up(p);
      for (const v of Object.values(s.corp.servers) as any[]) for (const c of [...v.ice, ...v.root]) if (c.isRezzed && !was.has(c.instanceId)) r.rez.push({ t: T(c), ice: v.ice.includes(c) });
      r.points += s.runner.score - p.runner.score; r.end = s.corp.credits; r.ok ||= !!s.runsThisTurn.at(-1)?.successful;
    }
  }
  flush(); if (broke) add(era, 'replay stopped early');
}
console.log(JSON.stringify(count, null, 1));
