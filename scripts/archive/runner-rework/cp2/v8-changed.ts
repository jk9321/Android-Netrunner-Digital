/**
 * R-C1 CP2 V8 bar 2 (brief runner-rework/briefs/rc1-cp2-v8-known-ice.md rev 1): the boards of the lockstep's changed
 * steps. core-lockstep.ts with FOLLOW=1 plays every tree on the base game (the branch takes base's pick), so the board
 * of a changed step `i` is the base game after `i` steps. This replays each deal with BASE's src (git archive, the Normal
 * agents, as the lockstep's base tree) and, at each changed step, reads the board: the servers holding an unrezzed ice the
 * Runner knows (`runnerKnows`), and each pick's server (a run) or card (a run event or other card). Classes:
 *   knownRun    a pick (base's or the branch's) runs a server with a known unrezzed ice
 *   knownEvent  a pick plays a run event and some server has a known unrezzed ice
 *   knownBoard  some server has a known unrezzed ice (the pick is another action: a run on it ranked above or below)
 *   none        no known unrezzed ice anywhere (S3's Corp credits, Window of Opportunity, or a reader missed)
 * On a `none` board, `moves` lists the servers whose best line (this checkout's runLine, the deciding Runner's view and
 * memory) ends with the Corp's credits moved (S3 prices them on every end), and by how much.
 * Human files: the lockstep keeps the first three asks of each file (`first`), replayed by the recorded moves.
 *
 *   DIR=.quiet/script-<run>/out BASE=<full sha> [SHARD=0/4] npx vite-node scripts/archive/runner-rework/cp2/v8-changed.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { armSource } from '../../../tag-owner/trees';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const DIR = process.env.DIR ?? '';
const BASE = process.env.BASE ?? '';
const root = join(tmpdir(), `v8-changed-${shard}-${process.pid}`);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
let S: any;
let E: any; // this checkout's walk (the 'none' boards: which servers' best lines move the Corp's credits, S3)

const knownServers = (s: any): string[] => Object.entries(s.corp.servers).filter(([, sv]: any) => sv.ice.some((c: any) => !c.isRezzed && c.runnerKnows)).map(([k]) => k);
function cardOf(s: any, id: string): string | null {
  const all = [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources, ...s.corp.hq];
  return all.find((c: any) => c.instanceId === id)?.cardCode ?? null;
}
function classify(s: any, picks: { base?: string; branch?: string } | undefined) {
  const known = knownServers(s);
  const acts = picks ? [picks.base, picks.branch].map(p => (p ? JSON.parse(p) : null)) : [];
  const show = acts.map(a => (!a ? null : a.type === 'INITIATE_RUN' ? `run ${a.targetServerId}` : a.cardInstanceId ? `${a.type} ${cardOf(s, a.cardInstanceId)}` : a.type));
  const runsKnown = acts.some(a => a?.type === 'INITIATE_RUN' && known.includes(a.targetServerId));
  const event = acts.some(a => a?.type === 'PLAY_OPERATION_OR_EVENT');
  const cls = runsKnown ? 'knownRun' : known.length && event ? 'knownEvent' : known.length ? 'knownBoard' : 'none';
  return { cls, known, picks: show };
}

function moves(s: any, memory: Map<string, string>): string[] {
  const view = E.tp.runnerDecisionView(s, memory);
  const out: string[] = [];
  E.clear();
  for (const server of Object.keys(s.corp.servers)) {
    try {
      const ask = E.pricing.asSide('runner', () => E.hv.inDecision(s, 'runner', () => E.runLine.runLine(view, server, { memory })));
      if (ask.end && ask.end.corp !== view.corp.credits) out.push(`${server} ${view.corp.credits - ask.end.corp > 0 ? '-' : '+'}${Math.abs(view.corp.credits - ask.end.corp)}${ask.end.up?.length ? ' rez' : ''}`);
    } catch (e) {
      out.push(`${server} error ${(e as Error).message.slice(0, 60)}`);
    }
  }
  return out;
}

function deal(pool: string, seed: number, records: any[], changed: any[]) {
  const d = records.find(x => x.seed === seed);
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  S.clear();
  const agents = { corp: S.createAgent('corp', 'normal'), runner: S.createAgent('runner', 'normal') };
  const g = new S.GameRunner(S.core.createInitialGameState(S.decks.deckGameSetup(seed, c, r)), agents);
  const at = new Map(changed.map(x => [x.step, x]));
  const last = Math.max(...changed.map(x => x.step));
  for (let i = 0; i <= last; i++) {
    const x = at.get(i);
    if (x) {
      const side = S.core.actingSide(g.state);
      const k = classify(g.state, x.picks);
      const ar = g.state.activeRun;
      const inRun = ar ? { run: `${ar.server}: ${(g.state.corp.servers[ar.server]?.ice ?? []).map((i: any) => `${i.cardCode}${i.isRezzed ? '' : '?'}`).join(',')}` } : {};
      const rezzed = [...new Set(Object.values(g.state.corp.servers).flatMap((sv: any) => sv.ice.filter((i: any) => i.isRezzed).map((i: any) => i.cardCode)))];
      const mv = k.cls === 'none' && x.side === 'runner' && !ar ? { moves: moves(g.state, new Map(agents.runner.memory ?? agents.runner.knownCards?.() ?? [])), rezzed } : {};
      out({ kind: 'changed', pool, seed, step: i, T: x.T, side: x.side, sideNow: side, dk: x.kind, cols: x.cols, pick: !!x.picks, ...k, ...inRun, ...mv });
    }
    if (!g.step()) break;
  }
}

function human(file: string, first: any[]) {
  const r = JSON.parse(readFileSync(join('tests/fixtures/human-games', file), 'utf8'));
  let s: any = r.startsAt === 'state' ? structuredClone(r.state) : S.core.createInitialGameState(S.decks.deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  const at = new Map(first.map(x => [x.at, x]));
  for (const [j, move] of (r.moves as any[]).entries()) {
    const x = at.get(j);
    if (x) out({ kind: 'changed', pool: 'human', seed: file, step: j, T: x.T, side: x.side, dk: x.kind, cols: x.branchCols, pick: x.branchCols.includes('pick'), ...classify(s, undefined) });
    if (j > Math.max(...at.keys())) break;
    s = S.core.executeAction(s, move);
  }
}

async function main() {
  mkdirSync(root, { recursive: true });
  process.env.ARM_BASE = BASE;
  const src = dirname(armSource(root, shard));
  const mods: any[] = [];
  for (const p of ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts']) mods.push(await import(/* @vite-ignore */ join(src, 'src', p)));
  const [ai, po, core, decks, hv, ev, vm, iv] = mods;
  S = { createAgent: ai.createAgent, GameRunner: po.GameRunner, core, decks, clear: () => (hv.clearHandCaches(), ev.clearDamageThreats(), vm.clearBuildTargets?.(), iv.clearDeckShares?.(), vm.valueLoops?.clear()) };
  const edir = join(root, 'eval');
  mkdirSync(edir, { recursive: true });
  cpSync(resolve('src'), join(edir, 'src'), { recursive: true });
  const em: any[] = [];
  for (const p of ['ai/runner/runLine.ts', 'ai/turnPlanner.ts', 'ai/handValues.ts', 'ai/pricing.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts']) em.push(await import(/* @vite-ignore */ join(edir, 'src', p)));
  const [runLine, tp, ehv, pricing, eev, evm, eiv] = em;
  E = { runLine, tp, hv: ehv, pricing, clear: () => (ehv.clearHandCaches(), eev.clearDamageThreats(), evm.clearBuildTargets?.(), eiv.clearDeckShares?.(), evm.valueLoops?.clear()) };
  const recs = { batch: JSON.parse(readFileSync('scripts/runner-rework/facts-deals-45444888753.json', 'utf8')), nrdb: JSON.parse(readFileSync('scripts/runner-rework/facts-deals-45458221138.json', 'utf8')) } as Record<string, any[]>;
  const lines = readdirSync(DIR).filter(f => f.endsWith('.txt')).flatMap(f => readFileSync(join(DIR, f), 'utf8').split('\n').filter(l => /^\{("fault":"[^"]*",)?"kind":"(deal|human)"/.test(l)).map(l => JSON.parse(l)));
  const only = (process.env.ONLY ?? '').split(',').filter(Boolean);
  const work = lines.filter(x => !only.length || only.includes(String(x.seed ?? x.src))).filter(x => (x.kind === 'deal' ? x.changed?.length : x.diffs)).sort((a, b) => String(a.seed ?? a.src).localeCompare(String(b.seed ?? b.src)));
  const mine = work.filter((_, k) => k % shards === shard);
  for (const x of mine) {
    try {
      if (x.kind === 'deal') deal(x.pool, x.seed, recs[x.pool], x.changed);
      else human(x.src.replace(/^human:/, ''), x.first);
    } catch (e) {
      out({ kind: 'error', src: x.seed ?? x.src, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  out({ kind: 'done', shard });
  rmSync(root, { recursive: true, force: true });
}
main();
