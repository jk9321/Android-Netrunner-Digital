/* Scratch (window count 12-16): per-Corp-turn records from the DP16 teacher logs (first logged decision each turn),
 * break-in costs from a board rebuilt on the deal's start. Also `check`: rebuild v direct costs on Jeff's fixtures.
 *   npx vite-node scripts/win1216/teacher.ts -- <file.jsonl.gz> <out.json>
 *   npx vite-node scripts/win1216/teacher.ts -- check
 */
import { createReadStream, readFileSync, writeFileSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { breakIn, rebuild } from './win';

const [a, b] = process.argv.slice(2).filter(x => x !== '--');
const enc = (c: number) => (Number.isNaN(c) ? -1 : Number.isFinite(c) ? c : 999);
if (a === 'check') {
  const fx = JSON.parse(readFileSync('/tmp/win1216/fixtures.json', 'utf8'));
  let n = 0, same = 0;
  const bad: string[] = [];
  for (const g of fx) {
    const r = JSON.parse(readFileSync(`tests/fixtures/human-games/${g.label}`, 'utf8'));
    const start = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    for (const rec of g.recs) {
      const s = rebuild(start, rec.snap);
      for (const id of Object.keys(rec.cost)) {
        n++;
        const c = enc(breakIn(s, id));
        if (c === rec.cost[id]) same++; else if (bad.length < 15) bad.push(`${g.label} T${rec.snap.turn} ${id} direct ${rec.cost[id]} rebuilt ${c}`);
      }
    }
  }
  console.log('servers', n, 'same', same);
  console.log(bad.join('\n'));
} else {
  const decks = new Map(STANDARD_POOL_DECKS.map(d => [d.id, d]));
  const out: unknown[] = [];
  let cur: { label: string; source: string; runnerPlanner: boolean; winner: string; reason: string; recs: unknown[]; turns: Set<number> } | null = null;
  let start: ReturnType<typeof createInitialGameState> | null = null;
  const lastLine = new Map<number, string>();
  const flushEnds = () => {
    if (!cur || !start) return;
    const ends: unknown[] = [];
    for (const [, line] of [...lastLine].sort((x, y) => x[0] - y[0])) {
      const d = JSON.parse(line);
      const pick = d.lines.find((l: any) => l.picked && l.end);
      if (!pick) continue;
      const s = rebuild(start, pick.end);
      const cost: Record<string, number> = {};
      for (const id of Object.keys(s.corp.servers)) cost[id] = enc(breakIn(s, id));
      ends.push({ snap: pick.end, cost, by: d.by ?? null, playedSame: JSON.stringify(d.played) === JSON.stringify(pick.first) });
    }
    (cur as any).ends = ends;
    lastLine.clear();
  };
  const rl = createInterface({ input: createReadStream(a).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) {
    if (line.startsWith('{"kind":"game"')) {
      const g = JSON.parse(line);
      flushEnds();
      if (cur) out.push({ ...cur, turns: undefined });
      cur = { label: `${g.seed}`, source: 'teacherDP16_v_aiRunner', runnerPlanner: g.runnerPlanner, winner: g.winner, reason: g.reason, recs: [], turns: new Set() };
      start = createInitialGameState(deckGameSetup(g.seed, decks.get(g.corp)!, decks.get(g.runner)!));
      Object.assign(cur, { corp: g.corp, runner: g.runner, seed: g.seed });
      continue;
    }
    if (!cur || !start) continue;
    const m = /"turn":(\d+)/.exec(line);
    const turn = Number(m?.[1]);
    const costs = (snap: any) => { const s = rebuild(start!, snap); const cost: Record<string, number> = {}; for (const id of Object.keys(s.corp.servers)) cost[id] = enc(breakIn(s, id)); return cost; };
    if (!cur.turns.has(turn)) {
      cur.turns.add(turn);
      const cut = line.indexOf(',"lines":');
      const d = JSON.parse(line.slice(0, cut) + '}');
      cur.recs.push({ snap: d.root, cost: costs(d.root), clicks: d.clicks });
    }
    // the picked line's end board of the turn's last logged decision: the board the Runner's turn meets (as planned)
    lastLine.set(turn, line);
  }
  flushEnds();
  if (cur) out.push({ ...cur, turns: undefined });
  writeFileSync(b, JSON.stringify(out));
  console.log(a, 'games', out.length);
}
