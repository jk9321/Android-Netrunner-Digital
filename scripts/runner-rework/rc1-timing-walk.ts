/**
 * R-C1 Part 0 item 3 (brief netrunner-ai/runner-rework/briefs/rc1-part0-timing.md rev 0; plan r-c1/plan-draft-1.md
 * 4.1 shape (B)): ONE traversal of the walk over a reading object. A MEASURING TOOL ONLY: this copy of the traversal is
 * deleted when W1 lands, and nothing in src imports it. rc1-timing.ts uses it twice:
 *  - in tree B, `Walk` of hold.ts is replaced by a subclass of ReadingWalk bound to CORP (today's numbers and today's
 *    cuts), so every Corp question is answered by it and its time is read against tree C (D1's test);
 *  - in arm B, ReadingWalk with a Runner reading (runnerReading below): the pool carried, cuts 2, 3 and 5 off, the
 *    bypass as an option, jack-outs, the Corp's choices as the least of the worth, and a stand-in worth on the end board.
 *
 * The traversal is hold.ts's Walk (bb2dabc, `:617-1104`) line for line: the rules of each step are unchanged, and only
 * the folds and cuts the cut table (r-c1/timing/cut-table.md) gives a reading of its own go through `this.r`. Types only
 * are imported (the file is copied into tree B's src/ai/corp as rc1Walk.ts, its type imports rewritten; no runtime import,
 * so no import cycle with hold.ts).
 */
import type { SearchIce, SearchTarget, WalkBoard, WalkPlan, WalkState } from '../../src/ai/corp/hold';
import type { SubEffect, SubFacts } from '../../src/ai/runs';

/** The Runner's carried extras (the Runner's reading only; the Corp's walk states never have them). */
export interface RunnerExtra {
  /** The Runner's pool, carried (row 1). */
  pool: number;
  /** The run locks the pool (Aircheck): readable, not spendable (rule 1.2.2; row 12). */
  locked: boolean;
  /** Bypass uses left, by use index (row 13): the reading's `uses`. */
  uses: number[];
  /** Effects the walk does not carry, resolved on this line (row 2): sorted labels. */
  labels: string;
  /** Nothing is stolen or trashed at the breach (row 19). */
  noSteal: boolean;
}
export type RState = WalkState & Partial<RunnerExtra>;

/** How the end of a line is reached (the Runner's reading prices the end board). */
export type EndKind = 'in' | 'out' | 'jack';

/**
 * A reading: the value algebra, the cuts and the options that differ by reading (cut table rows 1-3, 5, 9-14, 16-19).
 * The Corp's (CORP): the least pool, `runner` = min, `corp` = max, FAIL = Infinity. The Runner's: the best worth,
 * `runner` = max, `corp` = min, FAIL = -Infinity.
 */
export interface Reading {
  fail: number;
  /** The Runner's choice of two values (Corp: min of the need; Runner: max of the worth). */
  runner(a: number, b: number): number;
  /** The Corp's choice (Corp: max of the need; Runner: min of the worth). */
  corp(a: number, b: number): number;
  /** The identity of the Corp's fold (Corp: -Infinity; Runner: Infinity). */
  corpStart: number;
  /** n credits from the pool (after the run-only sources): Corp adds n to the need; Runner pays from the carried pool. */
  poolPay(ws: RState, n: number, then: (w: RState) => number): number;
  /** The pool loses n (a loss takes no more than the pool holds). */
  lose(ws: RState, n: number, then: (w: RState) => number): number;
  /** The pool gains n before what follows. */
  gain(ws: RState, n: number, then: (w: RState) => number): number;
  /** A run whose last target is breached (Corp: 0). */
  breach(ws: RState): number;
  /** A run that ended before its breach, no retry (Corp: FAIL). */
  ended(ws: RState): number;
  /** More damage than the grip (10.4.4): a flatline. */
  flatline: number;
  /** "If the Runner has n credits or less, end the run". */
  creditsAtMost(ws: RState, n: number, next: (w: RState) => number, end: () => number): number;
  /** "End the run if you have more credits than the Runner". */
  corpRicher(ws: RState, next: (w: RState) => number, end: () => number): number;
  /** Row 2: inert subroutines are left out of the break choice and resolve to nothing. */
  cutInert: boolean;
  /** Row 3 (first half): a break set that leaves an always-ending subroutine unbroken is skipped (no retries). */
  cutAlwaysEnds: boolean;
  /** Row 5: clicks always in the memo key. */
  clicksAlways: boolean;
  /** Rows 9, 17, 18, 19: the Corp's "or end" choices and the facts the Corp's question folds into the end. */
  bothWays: boolean;
  /** Row 14: jack-outs (6.9.4c) as options. */
  jackOuts: boolean;
  /** The end board's worth (the Runner's reading); Corp: unused. */
  end(ws: RState, kind: EndKind): number;
  /** Row 16: the extra memo key part. */
  key(ws: RState): string;
  /** Row 13: the bypass uses that fit an ice (indexes into RState.uses); null for none. */
  bypassFits(iceId: string): number[] | null;
  /** Row 2: the rig indexes a trashInstalled of `what` may take (the Corp's choice). */
  trashable(what: Extract<SubEffect, { kind: 'trashInstalled' }>['what']): number[];
}

/** No way through, the Corp's reading. */
const FAIL = Infinity;
/** The pool needed before losing n credits from it, `after` needed after (hold.ts `lose`). */
const loseNeed = (after: number, n: number): number => (after > 0 ? after + n : 0);

/** Today's numbers and cuts (hold.ts as on bb2dabc). */
export const CORP: Reading = {
  fail: FAIL,
  runner: (a, b) => (a < b ? a : b),
  corp: (a, b) => (a > b ? a : b),
  corpStart: -Infinity,
  poolPay: (ws, n, then) => then(ws) + n,
  lose: (ws, n, then) => loseNeed(then(ws), n),
  gain: (ws, n, then) => Math.max(0, then(ws) - n),
  breach: () => 0,
  ended: () => FAIL,
  flatline: FAIL,
  creditsAtMost: (ws, n, next, end) => {
    const ended = end();
    return Math.min(Math.max(next(ws), n + 1), ended <= n ? ended : FAIL);
  },
  corpRicher: (ws, next, end) => {
    const ended = end();
    return Math.min(Math.max(next(ws), ws.corp), ended < ws.corp ? ended : FAIL);
  },
  cutInert: true,
  cutAlwaysEnds: true,
  clicksAlways: false,
  bothWays: false,
  jackOuts: false,
  end: () => 0,
  key: () => '',
  bypassFits: () => null,
  trashable: () => [],
};

/** What the walk does not carry (hold.ts INERT). */
const INERT = new Set<SubEffect['kind']>(['trashInstalled', 'toGrip', 'iceStrengthThisRun', 'corpSide', 'mayJackOut', 'unknown']);
const inert = (f: SubFacts) => !f.orEndRun && f.does.every(e => INERT.has(e.kind));
const alwaysEnds = (f: SubFacts) => !f.when && !f.unless && (f.orEndRun || f.does.some(e => e.kind === 'endRun' && !e.if));
const lends = (types: string[], subtype: string): boolean => types.includes(subtype);

type Lender = WalkBoard['lenders'][number];
interface Step {
  key: string;
  j: number;
}

/** Thrown when a question passes its step cap (the Runner's reading only; rc1-timing.ts counts it as capped). */
export class StepCap extends Error {}

/** hold.ts's Walk with its folds and cuts read from `r` (see the file comment). */
export class ReadingWalk {
  private readonly inner: string[][];
  private readonly later: string[];
  private readonly counted: number[];
  private readonly clicksRead: boolean[];
  private readonly lenders: Lender[];
  private readonly drawUseful: boolean;
  private readonly tagUseful: boolean;
  /** Steps taken (approaches and encounters), against `cap`. */
  steps = 0;

  constructor(
    protected readonly r: Reading,
    private readonly board: WalkBoard,
    private readonly targets: SearchTarget[],
    private readonly memo = new Map<string, number>(),
    private readonly retries = false,
    private readonly cap = Infinity,
  ) {
    const flags = (i: SearchIce) => `${i.inS ? 1 : 0}${i.bypassed ? 1 : 0}`;
    this.inner = targets.map(t => t.ice.map((_, pos) => `${t.server}:${t.ice.slice(0, retries ? t.ice.length : pos + 1).map(flags).join('')}`));
    this.later = targets.map((_, j) => targets.slice(j + 1).map(t => `${t.server}:${t.ice.map(flags).join('')}`).join('/'));
    this.clicksRead = targets.map((t, j) => r.clicksAlways || retries || j < targets.length - 1 || t.ice.some(i => i.bioroid || i.encounterFacts?.unless?.clicks !== undefined));
    this.counted = board.rig.flatMap((x, i) => (x.counted ? [i] : []));
    const facts = targets.flatMap(t => t.ice.flatMap(i => (i.rezGains ? [...i.subs, i.rezGains] : i.subs)));
    const effects = facts.flatMap(f => f.does);
    const borrows = effects.filter(e => e.kind === 'borrow').length;
    this.lenders = borrows ? board.lenders : [];
    const lent = this.lenders.flatMap(l => l.facts);
    const all = [...facts, ...lent];
    const allEffects = all.flatMap(f => f.does);
    const encounters = targets.flatMap(t => t.ice.flatMap(i => (i.encounterFacts ? [i.encounterFacts] : [])));
    const most = (list: number[]) => list.reduce((a, b) => Math.max(a, b), 0);
    const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
    const tagsOf = (f: SubFacts) => sum(f.does.map(e => (e.kind === 'tags' && typeof e.n === 'number' ? e.n : 0)));
    const tagGains = targets.flatMap(t => t.ice.map(i => (i.rezFacts?.tags ?? 0) + (i.encounterFacts?.toll?.tags ?? 0) + (i.encounterFacts?.unless?.tags ?? 0)));
    const tagsMost = board.tags + sum(tagGains) + sum(facts.map(tagsOf)) + borrows * most(lent.map(tagsOf));
    const gripOf = (f: SubFacts) => sum(f.does.map(e => (e.kind === 'damage' ? (e.n === 'runnerTags' ? tagsMost : e.n) : 0))) + (f.unless?.netDamage ?? 0);
    const gripMost = sum(facts.map(gripOf)) + sum(encounters.map(e => e.unless?.netDamage ?? 0)) + borrows * most(lent.map(gripOf));
    const doubling = allEffects.some(e => e.kind === 'tags' && e.n === 'runnerTags');
    this.drawUseful = doubling || allEffects.some(e => e.kind === 'endRun' && e.if?.kind === 'hqMoreThanGrip') || Object.values(board.plans).some(list => list.some(p => p.grip > 0)) || gripMost > board.grip || (retries && gripMost > 0);
    this.tagUseful = all.some(f => f.when?.kind === 'runnerTagsAtLeast') || allEffects.some(e => (e.kind === 'endRun' && e.if?.kind === 'runnerTagsAtLeast') || ((e.kind === 'damage' || e.kind === 'tags') && e.n === 'runnerTags') || (e.kind === 'corpGainsCredits' && e.n === 'perRunnerTag'));
  }

  private wsKey(ws: RState, j: number): string {
    return `${this.clicksRead[j] ? ws.clicks : '-'}|${ws.tags}|${ws.grip}|${this.retries || j < this.targets.length - 1 ? ws.stack : '-'}|${ws.corp}|${ws.fund}|${ws.hosted}|${ws.stealth}|${this.counters(ws)}|${ws.gone}|${ws.up}|${ws.spike ? 1 : 0}|${ws.mayfly}|${ws.drew ? 1 : 0}|${ws.chose}|${ws.trashed}|${ws.bp}${this.runKey(ws)}${this.retries ? (ws.moved ? '|1' : '|0') : ''}${this.r.key(ws)}`;
  }

  private runKey(ws: RState): string {
    const list = this.board.runBegins;
    if (!list.length) return '';
    return `|${list.some(b => b.credits && !ws.gone.includes(b.idx)) ? ws.runs : Math.min(ws.runs, 1)}`;
  }

  private counters(ws: RState): string {
    let s = '';
    for (const i of this.counted) s += `${ws.virus[i]},${ws.power[i]};`;
    return s;
  }

  turn(ws: RState): number {
    return this.beforeRun(ws, 0);
  }

  fromIce(ws: RState, pos: number): number {
    return this.approach(ws, 0, pos);
  }

  private beforeRun(ws: RState, j: number): number {
    const runs = this.targets.length - j;
    if (ws.clicks < runs) return this.r.fail;
    const key = `b|${this.inner[j][this.targets[j].ice.length - 1] ?? this.targets[j].server}|${this.later[j]}|${ws.clicks}|${ws.tags}|${ws.grip}|${ws.stack}|${ws.corp}|${ws.hosted}|${ws.stealth}|${this.counters(ws)}|${ws.gone}|${ws.up}|${ws.drew ? 1 : 0}|${ws.chose}|${ws.trashed}|${ws.bp}${this.runKey(ws)}${this.r.key(ws)}`;
    const hit = this.memo.get(key);
    if (hit !== undefined) return hit;
    const fund = this.board.badPublicity + ws.bp;
    let best = this.runBegins({ ...ws, clicks: ws.clicks - 1, spike: false, fund, moved: false }, w => this.approach(w, j, this.targets[j].ice.length - 1));
    if (ws.clicks > runs) {
      if (this.drawUseful && ws.stack > 0) {
        const n = Math.min(ws.stack, ws.drew ? 1 : this.board.firstDraw);
        best = this.r.runner(best, this.beforeRun({ ...ws, clicks: ws.clicks - 1, grip: ws.grip + n, stack: ws.stack - n, drew: true }, j));
      }
      // 5.2.7g: a click and 2 credits from the pool
      if (this.tagUseful && ws.tags > 0) best = this.r.runner(best, this.r.poolPay({ ...ws, clicks: ws.clicks - 1, tags: ws.tags - 1 }, 2, w => this.beforeRun(w, j)));
    }
    this.memo.set(key, best);
    return best;
  }

  private runBegins(ws: RState, then: (w: RState) => number): number {
    const list = this.board.runBegins;
    if (!list.length) return then(ws);
    const draw = (x: RState, n: number): RState => {
      const k = Math.min(n, x.stack);
      return { ...x, grip: x.grip + k, stack: x.stack - k };
    };
    let w: RState = { ...ws, runs: ws.runs + 1 };
    let gain = 0;
    for (const b of list) {
      if (w.gone.includes(b.idx)) continue;
      if (b.credits) {
        const held = b.credits.hosted + b.credits.place * w.runs;
        w = { ...w, moved: true };
        if (held >= b.credits.takeAllAt) {
          gain += held;
          w = draw({ ...w, gone: [...w.gone, b.idx].sort((x, y) => x - y) }, b.credits.draw);
        }
      }
      // Row 21: Knickknack's gain as the bound (the largest cost, the card kept), both readings in the prototype
      if (b.trashForCost && ws.runs === 0 && !b.trashForCost.used) {
        gain += b.trashForCost.costs.reduce((n, c, i) => (i === b.idx || w.gone.includes(i) ? n : Math.max(n, c)), 0);
        w = { ...draw(w, b.trashForCost.draw), moved: true };
      }
    }
    return this.r.gain(w, gain, then);
  }

  private breach(ws: RState, j: number): number {
    if (j + 1 >= this.targets.length) return this.r.breach(ws);
    return this.beforeRun({ ...ws, fund: 0, gone: [...ws.gone, ...ws.mayfly].sort((a, b) => a - b), mayfly: [] }, j + 1);
  }

  private ended(ws: RState, j: number): number {
    if (!this.retries || !ws.moved) return this.r.ended(ws);
    return this.beforeRun({ ...ws, fund: 0, gone: [...ws.gone, ...ws.mayfly].sort((a, b) => a - b), mayfly: [] }, j);
  }

  private approach(ws: RState, j: number, pos: number): number {
    if (++this.steps > this.cap) throw new StepCap();
    const ice0 = this.targets[j].ice;
    // Row 14: the Movement Phase after an ice (6.9.4c): the Runner may jack out (the Runner's reading)
    const jack = this.r.jackOuts && pos < ice0.length - 1;
    if (pos < 0) return jack ? this.r.runner(this.breach(ws, j), this.r.end(ws, 'jack')) : this.breach(ws, j);
    const at = `${pos}|${this.inner[j][pos]}|${this.later[j]}`;
    const key = `${at}|${this.wsKey(ws, j)}`;
    const hit = this.memo.get(key);
    if (hit !== undefined) return hit;
    const ice = ice0[pos];
    const next = (w: RState) => this.approach(w, j, pos - 1);
    let v: number;
    if (ws.trashed.includes(ice.id)) v = next(ws);
    else if (!ice.rezzed && !ws.up.includes(ice.id)) {
      const paid = ws.corp - ice.rezCost;
      const pays = (w: RState) => ice.rezPays.reduce((n, [i, c]) => (w.gone.includes(i) ? n : n + c), 0);
      v = ice.inS && paid >= 0 ? this.liability({ ...ws, corp: paid, up: [...ws.up, ice.id].sort(), moved: true }, ice, w => this.r.gain(w, pays(w), x => this.rezzed(x, ice, next, { key: at, j }))) : next(ws);
    } else v = ice.bypassed ? next(ws) : this.encounter(ws, ice, next, { key: at, j });
    if (jack) v = this.r.runner(v, this.r.end(ws, 'jack'));
    this.memo.set(key, v);
    return v;
  }

  private liability(ws: RState, ice: SearchIce, then: (w: RState) => number): number {
    if (!ice.liability) return then(ws);
    const bp = then({ ...ws, bp: ws.bp + 1 });
    return ws.tags > 0 ? this.r.corp(bp, then({ ...ws, tags: ws.tags - 1 })) : bp;
  }

  private rezzed(ws: RState, ice: SearchIce, next: (w: RState) => number, at: Step): number {
    if (ice.choices && this.choiceOf(ice, ws) === '') {
      let worst = this.r.corpStart;
      ice.choices.forEach((_, k) => (worst = this.r.corp(worst, this.rezzed({ ...ws, chose: [...ws.chose, `${ice.id}:${k}`].sort() }, ice, next, at))));
      return worst;
    }
    let w = ws;
    if (ice.rezFacts?.purgeVirus) {
      const purged = this.board.rig.flatMap((x, i) => (x.purgeTrash ? [i] : []));
      w = { ...w, virus: w.virus.map(() => 0), gone: [...new Set([...w.gone, ...purged])].sort((a, b) => a - b) };
    }
    if (ice.rezFacts?.tags) w = { ...w, tags: w.tags + ice.rezFacts.tags };
    const met = ice.rezGains ? { ...ice, subs: [...ice.subs, ice.rezGains] } : ice;
    const go = (x: RState) => (ice.bypassed ? next(x) : this.encounter(x, met, next, at));
    if (ice.rezFacts?.corpMayTrashInstalled === 'trojan') {
      let worst = go(w);
      this.board.rig.forEach((x, i) => {
        if (!w.gone.includes(i) && x.trojan) worst = this.r.corp(worst, go({ ...w, gone: [...w.gone, i].sort((a, b) => a - b) }));
      });
      return worst;
    }
    return go(w);
  }

  private encounter(ws: RState, ice: SearchIce, next: (w: RState) => number, at: Step): number {
    if (++this.steps > this.cap) throw new StepCap();
    const subs = ice.subs;
    const types = this.typesOf(ice, ws);
    let best = this.r.fail;
    if (this.board.bypass && !ice.begun) {
      for (const b of ice.bypassers) if (!ws.gone.includes(b.idx) && !types.includes(b.unless)) best = this.r.runner(best, this.pay(ws, b.per * subs.length, next));
    }
    // Row 13: the rig's bypass uses as options (the Runner's reading; the Corp's has its flags set before the search)
    if (!ice.begun && ws.uses) {
      const fits = this.r.bypassFits(ice.id);
      if (fits) for (const u of fits) if (ws.uses[u] > 0) best = this.r.runner(best, next({ ...ws, uses: ws.uses.map((n, k) => (k === u ? n - 1 : n)) }));
    }
    return this.r.runner(best, this.tolls(ws, ice, w => this.breaks(w, ice, types, next, at), at));
  }

  private typesOf(ice: SearchIce, ws: RState): string[] {
    const off = ice.granters.filter(i => ws.gone.includes(i));
    const k = this.choiceOf(ice, ws);
    return off.length || k !== '' ? this.board.types[`${ice.id}|${off}|${k}`] : ice.types;
  }

  private choiceOf(ice: SearchIce, ws: RState): string {
    if (!ice.choices) return '';
    const c = ws.chose.find(x => x.startsWith(`${ice.id}:`));
    return c ? c.slice(ice.id.length + 1) : '';
  }

  private tolls(ws: RState, ice: SearchIce, then: (w: RState) => number, at: Step): number {
    const e = ice.encounterFacts;
    if (!e || ice.begun || (e.threatAtLeast !== undefined && this.board.threat < e.threatAtLeast)) return then(ws);
    if (e.loses) return this.r.lose(ws, e.loses, w => this.toll(w, e, then, at));
    return this.toll(ws, e, then, at);
  }

  private toll(ws: RState, e: NonNullable<SearchIce['encounterFacts']>, then: (w: RState) => number, at: Step): number {
    if (!e.toll) return then(ws);
    const t = e.toll;
    let best = t.endRun ? this.ended(ws, at.j) : t.loses ? this.r.lose(ws, t.loses, then) : then({ ...ws, tags: ws.tags + (t.tags ?? 0) });
    const u = e.unless ?? {};
    if (u.tags) best = this.r.runner(best, then({ ...ws, tags: ws.tags + u.tags }));
    if (u.netDamage !== undefined && u.netDamage <= ws.grip) best = this.r.runner(best, then({ ...ws, grip: ws.grip - u.netDamage }));
    if (u.clicks !== undefined && u.clicks <= ws.clicks) best = this.r.runner(best, then({ ...ws, clicks: ws.clicks - u.clicks }));
    return best;
  }

  private breaks(ws: RState, ice: SearchIce, types: string[], next: (w: RState) => number, at: Step): number {
    const subs = ice.subs;
    let best = this.r.fail;
    // Row 2: the Corp's reading leaves inert subroutines out of the choice; the Runner's may break them
    const open = subs.map((_, i) => i).filter(i => !ice.broken?.[i] && !(this.r.cutInert && inert(subs[i])));
    for (let set = 0; set < (ice.resolving ? 1 : 1 << open.length); set++) {
      const unbroken = open.filter((_, k) => !(set & (1 << k)));
      const first = unbroken.find(i => alwaysEnds(subs[i]));
      // Row 3 (first half) is the Corp's reading's cut; row 3b (a break after the first ending subroutine) is both's
      if (first !== undefined && ((this.r.cutAlwaysEnds && !this.retries) || open.some((i, k) => i > first && set & (1 << k)))) continue;
      const b = open.length - unbroken.length;
      const resolve = (w: RState) => this.resolve(w, ice, types, unbroken, 0, next, at);
      if (b === 0) {
        best = this.r.runner(best, resolve(ws));
        continue;
      }
      const hosted = ice.anyBreaker ? ice.botulus.filter(i => !ws.gone.includes(i)) : [];
      const counters = hosted.reduce((n, i) => n + ws.virus[i], 0);
      for (let x = 0; x <= Math.min(b, counters); x++) {
        const w1 = x ? this.spendBotulus(ws, hosted, x) : ws;
        for (let y = 0; y <= b - x; y++) {
          if (y > 0 && !ice.bioroid && ice.selfCredits === undefined) break;
          const clicks = ice.bioroid && y > 0 ? ice.breakClicks[y] : 0;
          if (clicks > w1.clicks) break;
          const w2 = clicks ? { ...w1, clicks: w1.clicks - clicks } : w1;
          const self = (w: RState, then: (w: RState) => number) => (ice.selfCredits !== undefined && y > 0 ? this.pay(w, y * ice.selfCredits, then) : then(w));
          const z = b - x - y;
          if (z === 0) {
            best = this.r.runner(best, self(w2, resolve));
            continue;
          }
          for (const p of this.planList(ice, z, w2)) if (this.usable(w2, p)) best = this.r.runner(best, self(w2, w => this.payPlan(w, p, resolve)));
        }
      }
    }
    return best;
  }

  private spendBotulus(ws: RState, hosted: number[], x: number): RState {
    const virus = [...ws.virus];
    let left = x;
    for (const i of hosted) {
      const n = Math.min(left, virus[i]);
      virus[i] -= n;
      left -= n;
    }
    return { ...ws, virus };
  }

  private planList(ice: SearchIce, z: number, ws: RState): WalkPlan[] {
    return this.board.plans[`${ice.id}|${z}|${ice.granters.filter(i => ws.gone.includes(i))}|${this.choiceOf(ice, ws)}`] ?? [];
  }

  private usable(ws: RState, p: WalkPlan): boolean {
    if (ws.gone.includes(p.breaker) || (p.spike && ws.spike) || p.stealth > ws.stealth || p.grip > ws.grip) return false;
    return !p.counter || (p.counter.kind === 'virus' ? ws.virus : ws.power)[p.counter.idx] >= p.counter.n;
  }

  private payPlan(ws: RState, p: WalkPlan, then: (w: RState) => number): number {
    const w: RState = { ...ws, stealth: ws.stealth - p.stealth, spike: ws.spike || p.spike, grip: ws.grip - p.grip };
    if (p.counter) {
      const list = [...(p.counter.kind === 'virus' ? w.virus : w.power)];
      list[p.counter.idx] -= p.counter.n;
      if (p.counter.kind === 'virus') w.virus = list;
      else w.power = list;
    }
    if (p.mayfly && !w.mayfly.includes(p.breaker)) w.mayfly = [...w.mayfly, p.breaker].sort((a, b) => a - b);
    return this.pay(w, p.credits - p.stealth, then);
  }

  /** hold.ts `pay`: the run-only sources in the engine's order, then the pool (row 1 by the reading). */
  private pay(ws: RState, n: number, then: (w: RState) => number): number {
    const fund = Math.min(n, ws.fund);
    const hosted = Math.min(n - fund, ws.hosted);
    const stealth = Math.min(n - fund - hosted, ws.stealth);
    const w = fund || hosted || stealth ? { ...ws, fund: ws.fund - fund, hosted: ws.hosted - hosted, stealth: ws.stealth - stealth } : ws;
    return this.r.poolPay(w, n - fund - hosted - stealth, then);
  }

  private resolve(ws: RState, ice: SearchIce, types: string[], list: number[], k: number, next: (w: RState) => number, at: Step): number {
    if (k >= list.length) return next(ws);
    const go = () => this.subroutine(ws, ice.id, types, ice.subs[list[k]], w => this.resolve(w, ice, types, list, k + 1, next, at), at);
    if (k === 0 || !ice.subs.some(f => f.does.some(e => e.kind === 'borrow'))) return go();
    const key = `s|${at.key}|${ice.subs.length}|${list}|${k}|${this.wsKey(ws, at.j)}`;
    const hit = this.memo.get(key);
    if (hit !== undefined) return hit;
    const v = go();
    this.memo.set(key, v);
    return v;
  }

  private subroutine(ws: RState, card: string, types: string[], f: SubFacts, then: (w: RState) => number, at: Step): number {
    if (f.when && !(f.when.kind === 'iceIs' ? types.includes(f.when.subtype) : f.when.kind === 'runnerTagsAtLeast' && ws.tags >= f.when.n)) return then(ws);
    // Row 9: "X or end the run": the Corp's reading takes the end (ruling 6); the Runner's, the Corp's choice of the two
    if (f.orEndRun) return this.r.bothWays ? this.r.corp(this.ended(ws, at.j), this.effects(ws, card, f.does, 0, then, at)) : this.ended(ws, at.j);
    let best = this.effects(ws, card, f.does, 0, then, at);
    if (f.unless?.credits !== undefined) best = this.r.runner(best, this.pay(ws, f.unless.credits, then));
    if (f.unless?.trashInstalled) {
      this.board.rig.forEach((_, i) => {
        if (!ws.gone.includes(i)) best = this.r.runner(best, then({ ...ws, gone: [...ws.gone, i].sort((a, b) => a - b) }));
      });
    }
    if (f.unless?.netDamage !== undefined && f.unless.netDamage <= ws.grip) best = this.r.runner(best, then({ ...ws, grip: ws.grip - f.unless.netDamage }));
    // Row 14b: "unless the Runner jacks out" (the Runner's reading)
    if (f.unless?.jackOut && this.r.jackOuts) best = this.r.runner(best, this.r.end(ws, 'jack'));
    return best;
  }

  private effects(ws: RState, card: string, does: SubEffect[], i: number, then: (w: RState) => number, at: Step): number {
    if (i >= does.length) return then(ws);
    const e = does[i];
    const next = (w: RState) => this.effects(w, card, does, i + 1, then, at);
    const end = () => this.ended(ws, at.j);
    switch (e.kind) {
      case 'endRun': {
        const c = e.if;
        if (!c) return end();
        if (c.kind === 'runnerCreditsAtMost') return this.r.creditsAtMost(ws, c.n, next, end);
        if (c.kind === 'corpCreditsMoreThanRunner') return this.r.corpRicher(ws, next, end);
        if (c.kind === 'runnerTagsAtLeast') return ws.tags >= c.n ? end() : next(ws);
        if (c.kind === 'threatAtLeast') return this.board.threat >= c.n ? end() : next(ws);
        if (c.kind === 'hqMoreThanGrip') return this.board.hq > ws.grip ? end() : next(ws);
        // Row 17: Diviner's odd cost, unknown: the Corp's reading goes on (its safe side); the Runner's, the worse of the two
        return this.r.bothWays ? this.r.corp(next(ws), end()) : next(ws);
      }
      case 'runnerLosesClicks':
        return next({ ...ws, clicks: Math.max(0, ws.clicks - e.n) });
      case 'runnerLosesCredits':
        return this.r.lose(ws, e.n, next);
      case 'corpGainsCredits':
        return next({ ...ws, corp: ws.corp + (e.n === 'perRunnerTag' ? ws.tags : e.n), moved: true });
      case 'damage': {
        const n = e.n === 'runnerTags' ? ws.tags : e.n;
        return n > ws.grip ? this.r.flatline : next({ ...ws, grip: ws.grip - n });
      }
      case 'tags':
        return next({ ...ws, tags: ws.tags + (e.n === 'runnerTags' ? ws.tags : e.n) });
      case 'cannotStealOrTrash':
        // Row 19: the Corp's reading ends the run here; the Runner's goes on with nothing stolen or trashed at the breach
        return this.r.bothWays ? next({ ...ws, noSteal: true }) : end();
      case 'trashThisIce':
        return next({ ...ws, trashed: [...ws.trashed, card].sort(), moved: true });
      case 'corpMayTrashHqToEndRun':
        // Row 18: the Corp's choice; its reading takes the end
        return this.board.hq > 0 ? (this.r.bothWays ? this.r.corp(end(), next(ws)) : end()) : next(ws);
      case 'borrow':
        return this.borrow(ws, card, e.subtype, next, at);
      default:
        return this.r.cutInert ? next(ws) : this.inertEffect(ws, e, next);
    }
  }

  /** Row 2, the Runner's reading: what the Corp's walk does not carry, resolved on the line. */
  private inertEffect(ws: RState, e: SubEffect, next: (w: RState) => number): number {
    switch (e.kind) {
      case 'trashInstalled': {
        // The Corp's choice among the eligible rig cards
        let worst = this.r.corpStart;
        let any = false;
        for (const i of this.r.trashable(e.what)) {
          if (ws.gone.includes(i)) continue;
          any = true;
          worst = this.r.corp(worst, next({ ...ws, gone: [...ws.gone, i].sort((a, b) => a - b) }));
        }
        return any ? worst : next(ws);
      }
      case 'mayJackOut':
        return this.r.runner(next(ws), this.r.end(ws, 'jack'));
      default: {
        // toGrip, iceStrengthThisRun, corpSide, unknown: a label on the end board, priced once at the end (4.2)
        const label = e.kind;
        const labels = ws.labels ? `${ws.labels},${label}` : label;
        return next({ ...ws, labels: labels.split(',').sort().join(',') });
      }
    }
  }

  private borrow(ws: RState, card: string, subtype: string, next: (w: RState) => number, at: Step): number {
    let worst = this.r.corpStart;
    let any = false;
    for (const l of this.lenders) {
      if (l.id === card || ws.trashed.includes(l.id) || !(l.rezzed || ws.up.includes(l.id)) || !lends(l.types, subtype)) continue;
      for (const f of l.facts) {
        any = true;
        worst = this.r.corp(worst, this.subroutine(ws, l.id, l.types, f, next, at));
      }
    }
    return any ? worst : next(ws);
  }
}
