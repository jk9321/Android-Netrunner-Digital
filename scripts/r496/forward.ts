/**
 * Pop Sound's swaps played on from the same board: `swap` = the swap made, the new tree on both sides; `keep` = beta's tree on
 * both sides, which is never offered the swap. Deal 0 is the game's own hidden order; deals 1.. shuffle the stack and the places
 * of R&D nobody knows, with fresh randomness (HQ, the grip and the board stay). One JSON line a board, deal and arm. Measurement only.
 *   ARGS: deals=<number>
 */
import { readFileSync } from 'node:fs';
/* eslint-disable @typescript-eslint/no-explicit-any */
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = Number(/deals=(\d+)/.exec(process.env.ARGS ?? '')?.[1] ?? 16), max = Number(/max=(\d+)/.exec(process.env.ARGS ?? '')?.[1] ?? 1e9);
const load = async (at: string): Promise<any> => ({ core: await import(`../../${at}/core`), ai: await import(`../../${at}/ai`), playout: await import(`../../${at}/ai/playout`), vm: await import(`../../${at}/ai/valueModel`) });
const trees: Record<string, any> = { keep: await load('srcbase'), swap: await load('src') };
const boards = readFileSync(new URL('./pop-boards.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));

/** The board with the hidden order of deal `k`; an R&D order that breaks a mark somebody holds is drawn again. */
function dealt(C: any, s0: any, seed: number, k: number): any {
  const s = structuredClone(s0);
  if (!k) return s;
  const rng = C.createRng((seed * 7919 + k * 104729) >>> 0);
  C.shuffleInPlace(rng, s.runner.stack);
  const marks = s.corp.rdKnownToRunner ?? [], known = new Set((s.corp.rdKnownToCorp ?? []).map((e: any) => e.at));
  const ok = (rd: any[]) => marks.every((e: any) => { if (e.id === undefined && e.instanceId === undefined) return true; const at = rd.findIndex(c => c.instanceId === (e.id ?? e.instanceId)); return at < 0 || (at >= e.lo && at <= e.hi); });
  const rd = s.corp.rd;
  for (let t = 0; t < 300; t++) {
    const free = rd.filter((_: any, i: number) => !known.has(i)); C.shuffleInPlace(rng, free);
    const next = rd.map((c: any, i: number) => (known.has(i) ? c : free.shift()));
    if (ok(next)) { s.corp.rd = next; break; }
  }
  s.rng = C.createRng(rng.state);
  return s;
}

function play(arm: string, x: any, k: number) {
  const T = trees[arm], C = T.core; T.vm.clearBuildTargets();
  let s = dealt(C, x.state, x.seed, k);
  const B = x.now.cardInstanceId, F = x.now.trashFirst as string[];
  const runner = T.ai.createAgent('runner', 'normal'); runner.memory = new Map(x.mem.memory); runner.planMemory = structuredClone(x.mem.planMemory);
  if (arm === 'swap') s = C.executeAction(s, x.now);
  const g = new T.playout.GameRunner(s, { corp: T.ai.createAgent('corp', 'normal'), runner });
  const o = { subs: 0, bIn: arm === 'swap' ? s.turnNumber : 0, bHost: arm === 'swap' ? x.now.hostInstanceId : '', cash: 0, cashTurn: 0, broke: 0, brokeCost: 0, allCash: 0, runsHost: 0 };
  const prog = (st: any, id: string) => st.runner.rig.programs.find((c: any) => c.instanceId === id);
  const home = Object.values(s.corp.servers).find((v: any) => v.ice.some((c: any) => c.instanceId === x.now.hostInstanceId)) as any;
  for (let n = 0; n < 20000 && !g.state.winner; n++) {
    const b = g.state as any; if (!g.step()) break;
    const a = g.state as any, m = g.last as any;
    if (m.player !== 'runner') continue;
    if (m.type === 'INSTALL_CARD' && m.cardInstanceId === B) { o.bIn = b.turnNumber; o.bHost = m.hostInstanceId; }
    const was = prog(b, B)?.tokens?.virus ?? 0, now = prog(a, B)?.tokens?.virus ?? 0;
    if (b.activeRun && prog(a, B) && now < was) o.subs += was - now;
    if (m.type === 'USE_ABILITY' && prog(b, m.cardInstanceId)?.cardCode === '30007') { const got = a.runner.credits - b.runner.credits; o.allCash += got; if (F.includes(m.cardInstanceId)) { o.cash += got; o.cashTurn = b.turnNumber; } }
    if (m.type === 'BREAK_SUBROUTINE' && F.includes(m.breakerInstanceId)) { o.broke += m.subroutineIndices?.length ?? 1; o.brokeCost += b.runner.credits - a.runner.credits; }
    if (m.type === 'INITIATE_RUN' && home && m.targetServerId === home.id) o.runsHost++;
  }
  const e = g.state as any;
  return { win: e.winner === 'runner' ? 1 : 0, dead: /flatline/i.test(e.winReason ?? '') ? 1 : 0, rp: e.runner.score, cp: e.corp.score, turns: e.turnNumber - x.state.turnNumber, ...o, bHost: undefined, sameHost: o.bHost === x.now.hostInstanceId ? 1 : 0 };
}
const jobs = boards.flatMap((_, i) => Array.from({ length: deals }, (_, k) => ({ i, k }))).sort((p, q) => p.k - q.k);
for (const { i, k } of jobs.filter((_, j) => j % shards === shard).slice(0, max)) {
  const x = boards[i], arms = k % 2 ? ['keep', 'swap'] : ['swap', 'keep'], r: any = {};
  for (const a of arms) r[a] = play(a, x, k);
  console.log(JSON.stringify({ i, k, seed: x.seed, t: x.state.turnNumber, ...r }));
}
