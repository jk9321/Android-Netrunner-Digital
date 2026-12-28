/** Every Corp turn of the recorded Umbrella games played whole from its start by two Corps, src and srcbase (the Runner and the engine srcbase in both): one line a turn that goes differently, a count a game. Measurement only. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
const load = async (at: string): Promise<any> => { const [C, A, D, P, G] = await Promise.all(['core', 'ai', 'data/decks', 'data/testDecks/standardPool', 'ai/playout'].map(m => import(`../../${at}/${m}`))); return { C, A, D, P, G }; };
const now = await load('src'), base = await load('srcbase'); const { C, D, P, G } = base;
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deck = (id: string) => P.STANDARD_POOL_DECKS.find((d: any) => d.id === id);
const title = (c: any): string => C.cardDef(c).title;
const name = (s: any, i?: string) => { const c = i && C.findCardAnywhere(s, i); return c ? title(c) : i ?? ''; };
const say = (s: any, a: any) => [a.type, name(s, a.cardInstanceId ?? a.iceInstanceId), a.targetServerId ?? a.serverId ?? '', (a.choice?.cardInstanceIds ?? []).map((i: string) => name(s, i)).join('+'), a.choice?.optionId ?? ''].filter(Boolean).join(' ');
const board = (s: any) => ({ cr: s.corp.credits, tags: s.runner.tags, hq: s.corp.hq.map(title).sort(), arch: s.corp.archives.faceUp.length + s.corp.archives.faceDown.length, servers: Object.fromEntries(Object.entries(s.corp.servers).map(([id, v]: any) => [id, `${v.ice.map((c: any) => (c.isRezzed ? '' : '~') + title(c)).join('<')} | ${v.root.map((c: any) => (c.isRezzed ? '' : '~') + title(c) + (c.advancementCounters ? ` adv ${c.advancementCounters}` : '')).join(', ')}`])), score: [s.corp.score, s.runner.score] });
const opens = (l: any[]) => l.filter(c => C.cardDef(c).type_code === 'program').map(title);
const games = gunzipSync(readFileSync('scripts/r504/games.jsonl.gz')).toString().split('\n').filter(Boolean).map(l => JSON.parse(l));
games.forEach((g: any, gi: number) => { if (gi % of !== k) return;
  let s: any = { ...C.createInitialGameState(D.deckGameSetup(g.seed, deck(g.corp), deck(g.runner ?? 'std-umbrella-supremacy'))), stops: { corp: 'ai', runner: 'ai' } }; let n = 0, ch = 0, turn = 0;
  const turnOf = (T: any, at: any) => { const G1 = new G.GameRunner(structuredClone(at), { corp: T.A.createAgent('corp', 'normal'), runner: base.A.createAgent('runner', 'normal') }), did: string[] = []; for (let m = 0; m < 400 && !G1.state.winner && G1.state.activePlayer === 'corp'; m++) { const b = G1.state; if (!G1.step()) break; const a = G1.last; if (a.player === 'corp' && !/PASS|CONTINUE|END_TURN/.test(a.type)) did.push(say(b, a)); } return { did, end: board(G1.state), won: G1.state.winner ?? null }; };
  for (const m of g.moves) {
    if (s.activePlayer === 'corp' && s.turnNumber !== turn && s.corp.clicks > 0 && !C.activePrompt(s) && m.player === 'corp') { turn = s.turnNumber; n++;
      const [x, y] = [turnOf(base, s), turnOf(now, s)];
      if (JSON.stringify(x.did) !== JSON.stringify(y.did)) { ch++; console.log(JSON.stringify({ seed: g.seed, corp: g.corp, turn, start: board(s), agendas: s.corp.hq.filter((c: any) => C.cardDef(c).type_code === 'agenda').length, runner: { cr: s.runner.credits, hand: s.runner.grip.length, rig: s.runner.rig.programs.map((c: any) => title(c) + (c.hostedOnId ? '@' + name(s, c.hostedOnId) : '')), grip: opens(s.runner.grip) }, base: x, now: y, sameEnd: JSON.stringify(x.end) === JSON.stringify(y.end) })); } }
    try { s = C.executeAction(s, m); } catch (e) { console.log(JSON.stringify({ err: String(e).slice(0, 80), seed: g.seed, turn: s.turnNumber })); break; } }
  console.log(JSON.stringify({ game: g.seed, corp: g.corp, n, ch })); });
