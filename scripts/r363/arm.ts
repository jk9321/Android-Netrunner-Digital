import { type CardInstance, type GameState, getCardDefinition } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { onePool } from '../../src/ai/hiddenPool';
import { runLine } from '../../src/ai/runner/runLine';
import { scratchArm } from '../../src/ai/scratchArm';
import { inDecision } from '../../tests/helpers/pricing';

/** Share of the ice the Corp can pay for that it leaves unrezzed at an approach (r-d/r363/arms, rez.ts: 159 of 936). */
const LEFT = 0.17;
const DEALS = 24;

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
/** The chance the walk gets into `id` with the ice `codes` in its unseen places, each rezzed where the Corp can pay. */
function getsIn(s: GameState, id: string, codes: Map<string, string>): number {
  const v = s.corp.servers[id];
  const ice = v.ice.map(c => (codes.has(c.instanceId) ? { ...c, cardCode: codes.get(c.instanceId)!, runnerKnows: true } : c));
  const b: GameState = { ...s, corp: { ...s.corp, servers: { ...s.corp.servers, [id]: { ...v, ice } } } };
  scratchArm.told = new Set(codes.keys());
  try {
    return Math.max(0, inDecision(b, 'runner', () => runLine(b, id, {}, { line: false, worth: e => (e.kind === 'breach' ? 1 : 0) }).worth));
  } finally {
    scratchArm.told = new Set();
  }
}
const spot = (x: GameState): CardInstance | undefined => (x.activeRun?.phase === 'approach_ice' && x.activeRun.icePosition !== null ? x.corp.servers[x.activeRun.server]?.ice[x.activeRun.icePosition] : undefined);

/** One game's Runner in its arm. It reads public facts only: the Corp's list less the cards seen, and ice left unrezzed at an approach. */
export class RunnerArm {
  /** Unseen ice the Corp left unrezzed as the Runner approached it: the Corp's credits each time. */
  private left = new Map<string, number[]>();
  private open: { id: string; credits: number } | null = null;
  private kept = new Map<string, { n: number; keep: number }>();
  private yard = new Map<string, number>();
  private turn = -1;
  constructor(
    private arm: string,
    private seed: number
  ) {}

  watch(before: GameState, now: GameState) {
    const ice = spot(before);
    if (ice && hiddenFromRunner(ice) && this.open?.id !== ice.instanceId) this.open = { id: ice.instanceId, credits: before.corp.credits };
    const open = this.open;
    if (!open || spot(now)?.instanceId === open.id) return;
    const c = Object.values(now.corp.servers).flatMap(v => v.ice).find(c => c.instanceId === open.id);
    if (c && hiddenFromRunner(c)) this.left.set(open.id, [...(this.left.get(open.id) ?? []), open.credits]);
    this.open = null;
  }

  ask<T>(s: GameState, choose: (b: GameState) => T): T {
    if (this.arm === 'plain') return choose(s);
    if (this.arm === 'bare') scratchArm.bare = 0.05;
    else if (s.activePlayer === 'runner' && !s.activeRun) scratchArm.odds = this.odds(s);
    try {
      // A copy: no price kept on the board the Corp reads is shared with this arm's
      return choose({ ...s });
    } finally {
      scratchArm.bare = undefined;
      scratchArm.odds = new Map();
    }
  }

  /** The board's own yardstick: the chance one ice drawn from the Corp's unseen list, alone in front of HQ, lets this rig in. */
  private usual(s: GameState, un: CardInstance): number {
    const hq = s.corp.servers.hq;
    const b: GameState = { ...s, corp: { ...s.corp, servers: { ...s.corp.servers, hq: { ...hq, ice: [un] } } } };
    return this.chance(b, 'hq', [un], false);
  }

  /** By server, what a run there keeps of its breach worth: worked out once a turn for each set of unseen ice and programs. */
  private odds(s: GameState): Map<string, { n: number; keep: number }> {
    if (s.turnNumber !== this.turn) {
      this.turn = s.turnNumber;
      this.kept.clear();
      this.yard.clear();
    }
    const out = new Map<string, { n: number; keep: number }>();
    const rig = `${s.runner.rig.programs.map(c => c.instanceId)}`;
    for (const v of Object.values(s.corp.servers)) {
      const un = v.ice.filter(hiddenFromRunner);
      if (!un.length) continue;
      const key = `${v.id}|${v.ice.map(c => c.instanceId + (hiddenFromRunner(c) ? '?' : ''))}|${rig}`;
      let read = this.kept.get(key);
      if (!read) {
        let usual = this.yard.get(rig);
        if (usual === undefined) this.yard.set(rig, (usual = this.usual(s, un[0])));
        this.kept.set(key, (read = { n: un.length, keep: usual > 0 ? Math.min(1, this.chance(s, v.id, un) / usual) : 1 }));
      }
      out.set(v.id, read);
    }
    return out;
  }

  private chance(s: GameState, id: string, un: CardInstance[], record = true): number {
    // Shut by the ice in sight: the walk prices that itself
    if (getsIn(s, id, new Map()) <= 0) return 1;
    const pool = onePool(s, 'runner').codes.filter(c => getCardDefinition(c).type_code === 'ice');
    const like = (ice: string, code: string) => ((record && this.left.get(ice)) || []).reduce((p, cr) => p * ((getCardDefinition(code).cost ?? 0) <= cr ? LEFT : 1), 1);
    const seen = new Map<string, number>();
    let all = 0, into = 0;
    const add = (deal: string[], weight: number) => {
      const key = deal.join();
      let x = seen.get(key);
      if (x === undefined) seen.set(key, (x = getsIn(s, id, new Map(un.map((c, i) => [c.instanceId, deal[i]])))));
      const r = un.reduce((p, c, i) => p * like(c.instanceId, deal[i]), weight);
      all += r;
      into += r * x;
    };
    if (un.length === 1) for (const code of new Set(pool)) add([code], pool.filter(c => c === code).length);
    else if (pool.length >= un.length) {
      const random = rng(this.seed * 131 + s.turnNumber);
      for (let k = 0; k < DEALS; k++) {
        const bag = [...pool];
        add(un.map(() => bag.splice(Math.floor(random() * bag.length), 1)[0]), 1);
      }
    }
    return all > 0 ? into / all : 1;
  }
}
