/** Which Corp picks change on recorded Umbrella games: src (R-503 + R-504 + R-508) v srcbase (beta), every Corp decision. One line a changed pick, a count a game. Measurement only. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
const load = async (at: string): Promise<any> => { const [C, A, D, P] = await Promise.all(['core', 'ai', 'data/decks', 'data/testDecks/standardPool'].map(m => import(`../../${at}/${m}`))); return { C, A, D, P }; };
const now = await load('src'), base = await load('srcbase'); const { C, D, P } = base;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deck = (id: string) => P.STANDARD_POOL_DECKS.find((d: any) => d.id === id);
const name = (s: any, i?: string) => { const c = i && C.findCardAnywhere(s, i); return c ? C.cardDef(c).title : i ?? ''; };
const f = (s: any, a: any) => !a ? '-' : [a.type, name(s, a.cardInstanceId ?? a.iceInstanceId), a.targetServerId ?? a.serverId ?? '', (a.choice?.cardInstanceIds ?? []).map((i: string) => name(s, i)).join('+'), a.choice?.optionId ?? ''].filter(Boolean).join(' ');
const games = gunzipSync(readFileSync('scripts/r504/games.jsonl.gz')).toString().split('\n').filter(Boolean).map(l => JSON.parse(l));
games.forEach((g: any, gi: number) => { if (gi % of !== k) return;
  let s: any = { ...C.createInitialGameState(D.deckGameSetup(g.seed, deck(g.corp), deck(g.runner ?? 'std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } }; let n = 0, ch = 0;
  const a = base.A.createAgent('corp', 'normal'), b = now.A.createAgent('corp', 'normal'), t = [0, 0];
  for (const m of g.moves) {
    if (m.player === 'corp') { n++; const t0 = performance.now(), x = a.chooseAction(structuredClone(s)), t1 = performance.now(), y = b.chooseAction(structuredClone(s)); t[0] += t1 - t0; t[1] += performance.now() - t1;
      if (JSON.stringify(x) !== JSON.stringify(y)) { ch++; console.log(JSON.stringify({ corp: g.corp, seed: g.seed, turn: s.turnNumber, active: s.activePlayer, base: f(s, x), now: f(s, y) })); } }
    try { s = C.executeAction(s, m); } catch (e) { console.log(JSON.stringify({ err: String(e).slice(0, 80), seed: g.seed, turn: s.turnNumber })); break; } }
  console.log(JSON.stringify({ game: g.seed, corp: g.corp, n, ch, t: t.map(Math.round) })); });
