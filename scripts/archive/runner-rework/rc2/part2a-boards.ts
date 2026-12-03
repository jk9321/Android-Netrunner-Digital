/**
 * R-C2 Part 2a bar 4 (brief rc2-part2a-one-scale.md rev 1): named boards read under 2a. Each deal is played on the base
 * tree (BASE's src from git, its own Normal agents) to the start of the Runner's turn T; at each Runner main board of that
 * turn, the base Runner's pick and ranking and a fresh 2a Runner's (this checkout's src, with the playing Runner's memory)
 * on the same board: the pick, the top rows, whether the Runner is tagged, and the walk's worth (runLine) of each run row.
 * The game goes on with base's pick, so every board is the base game's.
 *   ARGS="BASE=<full sha> BOARDS=batch:3082:12,batch:2431:17,nrdb:1191:3" npx vite-node scripts/archive/runner-rework/rc2/part2a-boards.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { armSource } from '../../../tag-owner/trees';
import { type Tree, loadTree, makeTree } from '../../../runner-rework/rc2/trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const RECORDS: Record<string, string> = { batch: 'scripts/runner-rework/cp2-speed/deals-46375938025.json', nrdb: 'scripts/runner-rework/cp2-speed/deals-46377390531.json' };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const root = join(tmpdir(), `rc2p2b-${process.pid}`);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const r3 = (x: number) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : String(x));

const T: Record<string, Tree> = {};
const label = (t: Tree, s: any, a: any) => `${a.type}${a.targetServerId ? ':' + a.targetServerId : ''}${a.cardInstanceId ? ':' + (t.core.findCardAnywhere(s, a.cardInstanceId)?.cardCode ?? a.cardInstanceId) : ''}`;

function ask(t: Tree, s: any, memory: Map<string, string>) {
  const agent = t.createAgent('runner', 'normal');
  for (const [k, v] of memory) agent.knownCards().set(k, v);
  const rows = agent.rankMainActions(structuredClone(s)).slice(0, 5);
  const pick = t.createAgent('runner', 'normal');
  for (const [k, v] of memory) pick.knownCards().set(k, v);
  const p = pick.chooseAction(structuredClone(s));
  const runLine = t.m['ai/runner/runLine.ts']?.runLine;
  const walks: Record<string, number | string> = {};
  if (runLine) for (const r of rows) if (r.action.type === 'INITIATE_RUN') walks[r.action.targetServerId] = r3(runLine(s, r.action.targetServerId, { memory }).worth);
  return { pick: p ? label(t, s, p) : null, rows: rows.map((r: any) => `${label(t, s, r.action)}=${r3(r.score)}`), walks };
}

async function main() {
  const base = process.env.BASE;
  if (!base || !/^[0-9a-f]{40}$/.test(base)) throw new Error('BASE=<full 40-character sha> is needed');
  rmSync(root, { recursive: true, force: true });
  process.env.ARM_BASE = base;
  const baseSrc = armSource(join(root, 'git'), 0);
  T.base = await loadTree('base', makeTree(root, 'base', [], baseSrc));
  T.branch = await loadTree('branch', makeTree(root, 'branch', []));
  // the trees' runLine (the walk's worth of each run row)
  for (const [name, dir] of [['base', join(root, 'base')], ['branch', join(root, 'branch')]] as const) T[name].m['ai/runner/runLine.ts'] = await import(/* @vite-ignore */ join(dir, 'src', 'ai/runner/runLine.ts'));
  for (const spec of (process.env.BOARDS ?? '').split(',').filter(Boolean)) {
    const [pool, seedS, turnS] = spec.split(':');
    const seed = Number(seedS);
    const turn = Number(turnS);
    const recs: any[] = JSON.parse(readFileSync(RECORDS[pool], 'utf8'));
    // A g3 deal shares its pairing's decks with the g1 record (seeds 10 apart a pairing: the record's is game 0's, x1)
    const rec = recs.find(d => d.seed === seed) ?? recs.find(d => Math.floor((d.seed - 1001) / 10) === Math.floor((seed - 1001) / 10));
    const cd = DECK_POOL.find(x => x.side === 'corp' && x.name === rec.corpDeck);
    const rd = DECK_POOL.find(x => x.side === 'runner' && x.name === rec.runnerDeck);
    const t = T.base;
    for (const x of Object.values(T)) x.clear();
    const agents = { runner: t.createAgent('runner', 'normal'), corp: t.createAgent('corp', 'normal') };
    const g = new t.GameRunner(t.core.createInitialGameState(t.m['data/decks.ts'].deckGameSetup(seed, cd, rd)), agents);
    for (let i = 0; i < 8000 && !g.state.winner && g.state.turnNumber <= turn; i++) {
      const s = g.state;
      const main = s.turnNumber === turn && s.activePlayer === 'runner' && !s.activeRun && !s.pendingPrompts.length && t.core.actingSide(s) === 'runner' && s.runner.clicks > 0;
      if (main) {
        const memory = new Map<string, string>(agents.runner.knownCards());
        for (const x of Object.values(T)) x.clear();
        const b = ask(T.base, s, memory);
        for (const x of Object.values(T)) x.clear();
        const a = ask(T.branch, s, memory);
        for (const x of Object.values(T)) x.clear();
        out({ kind: 'board', spec, seed, T: turn, clicks: s.runner.clicks, credits: s.runner.credits, tags: s.runner.tags, decks: `${rec.corpDeck} vs ${rec.runnerDeck}`, base: b, twoA: a });
      }
      if (!g.step()) break;
    }
  }
  rmSync(root, { recursive: true, force: true });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
