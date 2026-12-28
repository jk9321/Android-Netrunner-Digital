/**
 * R-507 step 0, question 3: what the Runner picks on recorded boards in three trees: src (today), srcvar (Chromatophores' entry 0 on
 * rezzed ice), srccov (that, and the cover counts an ice by its printed subtypes). Every Runner decision with a Chromatophores in the
 * grip or the rig, or among a search's cards. One line a changed pick, one a game. Measurement only.
 *   ARGS="report=143 turns=9,12,13,14,15" asks a human game's Runner turns instead (each decision of the real line)
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
const arg = (k: string) => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1];
const load = async (at: string) => { const [C, A, D, P] = await Promise.all(['core', 'ai', 'data/decks', 'data/testDecks/standardPool'].map(m => import(`../../${at}/${m}`))); return { C, A, D, P } as any; };
const T: Record<string, any> = { now: await load('src'), entry: await load('srcvar'), cover: await load('srccov') };
const { C, D, P } = T.now, CH = '35030';
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deck = (id: string) => P.STANDARD_POOL_DECKS.find((d: any) => d.id === id);
const report = arg('report'), turns = arg('turns')?.split(',').map(Number);
const games = report ? [JSON.parse(readFileSync(`tests/fixtures/human-games/report-${report}.json`, 'utf8'))] : readFileSync('scripts/r507/games.jsonl', 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
games.forEach((g: any, gi: number) => {
  if (!report && gi % of !== k) return;
  let s: any = report ? { ...C.createInitialGameState(D.deckGameSetup(g.config.seed, g.config.corpDeck, g.config.runnerDeck)), stops: g.startStops } : { ...C.createInitialGameState(D.deckGameSetup(g.seed, deck(g.corp), deck('std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } };
  const ag: any = Object.fromEntries(Object.entries(T).map(([n, X]) => [n, X.A.createAgent('runner', 'normal')]));
  const name = (i?: string) => { const c = i && C.findCardAnywhere(s, i); return c ? C.cardDef(c).title : i; };
  const f = (a: any) => [a.type, name(a.cardInstanceId), a.hostInstanceId ? '@' + name(a.hostInstanceId) : '', a.targetServerId ?? a.serverId ?? '', (a.choice?.cardInstanceIds ?? []).map(name).join('+'), a.choice?.optionId ? name(a.choice.optionId) : '', ...(a.trashFirst ?? a.choice?.trashFirst ?? []).map((x: string) => '-' + name(x))].filter(Boolean).join(' ');
  const row = { game: gi, asks: 0, entry: 0, cover: 0, ms: 0 };
  for (const m of g.moves) {
    const p = C.activePrompt(s), mine = p ? p.side === 'runner' : s.activePlayer === 'runner', rn = s.runner;
    for (const a of Object.values(ag) as any[]) a.runnerContext().remember(s);
    const has = [...rn.grip, ...rn.rig.programs].some((c: any) => c.cardCode === CH) || (p?.candidateIds ?? []).some((i: string) => C.findCardAnywhere(s, i)?.cardCode === CH);
    if (m.player === 'runner' && mine && (report ? turns!.includes(s.turnNumber) : has)) {
      const t0 = performance.now(), q: any = {};
      for (const [n, a] of Object.entries(ag) as any) { try { q[n] = a.chooseAction(structuredClone(s)); } catch (e: any) { q[n] = { type: 'ERR ' + e.message }; } }
      row.asks++; row.ms += performance.now() - t0;
      const j = (x: any) => JSON.stringify(x), e = j(q.now) !== j(q.entry), c = j(q.now) !== j(q.cover);
      row.entry += +e; row.cover += +c;
      if (report || e || c) console.log(JSON.stringify({ pick: 1, game: gi, seed: g.seed ?? report, t: s.turnNumber, clicks: rn.clicks, cr: rn.credits, run: !!s.activeRun, umb: rn.rig.programs.some((x: any) => x.cardCode === '34027'), did: f(m), now: f(q.now), entry: e ? f(q.entry) : '=', cover: c ? f(q.cover) : '=' }));
    }
    s = C.executeAction(s, m);
  }
  console.log(JSON.stringify(row));
});
