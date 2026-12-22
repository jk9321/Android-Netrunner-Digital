/**
 * The hold walk's outside model (R-C1 W1, brief rc1-w1-runner-question.md rev 1, S3): the brute force of
 * tests/holdWalkReference.test.ts, moved here unchanged so W1's comparison runs it too. A forward model with the pool
 * carried as a number: every line tried, no memo and no pruning (that file's header says what it models and why).
 *
 * The Corp side's condition (2026-11-28 23:46Z): this helper imports NO value from src/ai/corp/hold.ts or src/ai/walk/,
 * so it stays a model outside the traversal: its types are `import type` only (erased), and the gathered facts (the
 * walk's board, an ice's subtypes and plans: walkIce, walkBoard, Walk's typesOf and planList, which the engine oracle
 * tests in tests/holdWalk.test.ts) are handed in by the test through `factsOf`. tests/runnerWalkHidden.test.ts checks the
 * import rule.
 */
import type { CardInstance, GameState } from '../../src/core';
import { cardDef } from '../../src/core';
import { counters, threatLevel } from '../../src/core/engine/cardEffects';
import { iceSubroutines, iceSubtypes } from '../../src/core/engine/ice';
import type { BypassCard, WalkBoard, WalkIce, WalkPlan, WalkState, WalkTarget, walkStart } from '../../src/ai/corp/hold';
import { bioroidBreakClicks } from '../../src/ai/iceCosts';
import { subroutineFacts, type SubEffect, type SubFacts } from '../../src/ai/subroutineCosts';
import type { TollFacts } from '../../src/ai/cards/types';
import { CARDS } from '../../src/ai/cards';

/** The gathered facts the model reads (the walk's own; a Walk instance is one). */
export interface WalkFacts {
  board: WalkBoard;
  typesOf(ice: WalkIce, ws: WalkState): string[];
  planList(ice: WalkIce, z: number, ws: WalkState): WalkPlan[];
}
/** Builds the facts for a board, a start and the targets (the test passes the walk's own gathering). */
export type FactsOf = (state: GameState, start: ReturnType<typeof walkStart>, targets: WalkTarget[]) => WalkFacts;

type S = WalkState & { pool: number };
type Next = (w: S) => boolean;
const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);

/** Every way to take up to `max` counters from the hosts `hosted` (by rig index): the counters left on each. */
function counterSplits(virus: number[], hosted: number[], max: number): number[][] {
  const out: number[][] = [];
  const go = (k: number, left: number, v: number[]) => {
    if (k >= hosted.length) return void out.push(v);
    const i = hosted[k];
    for (let n = 0; n <= Math.min(left, virus[i]); n++) {
      const w = [...v];
      w[i] -= n;
      go(k + 1, left - n, w);
    }
  };
  go(0, max, [...virus]);
  return out;
}

/** The brute force over the facts `factsOf` gathers (the class as it was in holdWalkReference.test.ts). */
export function bruteWith(factsOf: FactsOf) {
  /** The model of the walk, forward, with the pool as a number: does any line of the Runner's get through every target? */
  return class Brute {
    private readonly walk: WalkFacts;
    /** Knickknack's first run of the turn is over (from the rest of a turn where a run has begun; rules 9.6.5b, 10.11.5). */
    private readonly knickUsed: boolean;
    constructor(
      private readonly state: GameState,
      private readonly start: ReturnType<typeof walkStart>,
      private readonly targets: WalkTarget[],
      /** Off for the run under way ('thisRun', follow-up 3): a run that ends is over, no new run follows. */
      private readonly retries = true,
    ) {
      this.walk = factsOf(state, start, targets);
      this.knickUsed = start.runnerTurn && !start.fresh && state.runsThisTurn.length > 0;
    }

    /**
     * The run begins (6.9.1c), forward, from the card facts and the board: each Side Hustle places its credit (all taken
     * into the pool at its payout, then trashed and a card drawn), and on the turn's first run Knickknack's bound (the
     * largest printed install cost among the other installed cards, the card kept, a card drawn).
     */
    private begin(ws: S): S {
      let w: S = { ...ws, runs: ws.runs + 1 };
      const draw = (x: S, n: number): S => ({ ...x, grip: x.grip + Math.min(n, x.stack), stack: x.stack - Math.min(n, x.stack) });
      this.start.rig.forEach((c, i) => {
        const f = CARDS[c.cardCode]?.holdFacts;
        if (w.gone.includes(i)) return;
        if (f?.runBeginCredits) {
          const held = counters(c, 'credit') + f.runBeginCredits.place * w.runs;
          if (held >= f.runBeginCredits.takeAllAt) w = draw({ ...w, pool: w.pool + held, gone: sorted([...w.gone, i]) }, f.runBeginCredits.draw);
        }
        if (f?.firstRunTrashForCost && ws.runs === 0 && !this.knickUsed) {
          const most = Math.max(0, ...this.start.rig.map((r, k) => (k === i || w.gone.includes(k) ? 0 : (cardDef(r).cost ?? 0))));
          w = draw({ ...w, pool: w.pool + most }, f.firstRunTrashForCost.draw);
        }
      });
      return w;
    }

    /** The run under way from the ice at `pos` (approached next): does a line get in on this one run? */
    thisRun(ws: S, pos: number): boolean {
      return this.approach(ws, 0, pos);
    }

    /** R-33a (R-D 2d item 1): the first target is the server of the board's turn-start run (Alarm Clock's HQ). */
    get startsTurn(): boolean {
      const t = (this.walk['board'] as WalkBoard).turnStart;
      return !!t && this.targets[0]?.server === t.server;
    }

    /**
     * R-33a, forward: the turn begins with the turn-start run (5.7.1d), before any action (5.7.1f): no click spent, the
     * pool what the Runner has as the turn begins (the caller's: its credits and the turn-start payments), the clicks'
     * earnings `later` put in the pool as the next action comes (beforeRun), the run's first-ice uses the board's turnStart.
     */
    turnStart(ws: S, later: number): boolean {
      if (!this.startsTurn || ws.clicks < this.targets.length - 1) return false;
      return this.approach(this.begin({ ...ws, spike: false, usedRun: [], enc: 0, fund: this.state.corp.badPublicity + ws.bp, startRun: true, owed: later }), 0, this.targets[0].ice.length - 1);
    }

    beforeRun(ws0: S, j: number): boolean {
      // R-33a: the earnings come to the pool once the turn-start run is over
      const ws: S = ws0.owed || ws0.startRun ? { ...ws0, pool: ws0.pool + (ws0.owed ?? 0), owed: 0, startRun: false } : ws0;
      const runs = this.targets.length - j;
      if (ws.clicks < runs) return false;
      if (this.approach(this.begin({ ...ws, clicks: ws.clicks - 1, spike: false, usedRun: [], enc: 0, fund: this.state.corp.badPublicity + ws.bp }), j, this.targets[j].ice.length - 1)) return true;
      if (ws.clicks > runs) {
        // 5.2.7c, 5.2.7g: a draw, or a click and 2 credits for a tag, with a click kept for each run left
        // The turn's first draw may give more (Verbal Plasticity)
        const n = Math.min(ws.stack, ws.drew ? 1 : this.walk['board'].firstDraw);
        if (ws.stack > 0 && this.beforeRun({ ...ws, clicks: ws.clicks - 1, grip: ws.grip + n, stack: ws.stack - n, drew: true }, j)) return true;
        if (ws.tags > 0 && ws.pool >= 2 && this.beforeRun({ ...ws, clicks: ws.clicks - 1, tags: ws.tags - 1, pool: ws.pool - 2 }, j)) return true;
      }
      return false;
    }

    /** A run that ends: the turn goes on from the state it left, the same target run again (the walk's `ended`). */
    private ended(ws: S, j: number): boolean {
      if (!this.retries) return false;
      return this.beforeRun({ ...ws, fund: 0, gone: sorted([...ws.gone, ...ws.mayfly]), mayfly: [] }, j);
    }

    private approach(ws: S, j: number, pos: number): boolean {
      if (pos < 0) return this.atServer(ws, j, 0);
      const ice = this.targets[j].ice[pos];
      const moved: Next = w => this.approach(w, j, pos - 1);
      const end: Next = w => this.ended(w, j);
      // Passing the ice met rezzed (6.9.4a; bypassed too, 6.5.8a): its pass facts while their click condition holds
      // (Vertigo); an unrezzed ice passed has no abilities, an ice trashed in its own encounter is not passed
      const f = ice.passFacts;
      const next: Next = f ? w => (!w.trashed.includes(ice.card.instanceId) && (f.if?.clicksAtMost === undefined || w.clicks <= f.if.clicksAtMost) ? this.effects(w, ice.card, f.does, 0, moved, end) : moved(w)) : moved;
      // An ice that trashed itself on an earlier run is not there
      if (ws.trashed.includes(ice.card.instanceId)) return moved(ws);
      if (!ice.rezzed && !ws.up.includes(ice.card.instanceId)) {
        if (ice.inS && ws.corp >= ice.rezCost) {
          // A hosted card that pays the Runner as its host is rezzed (Saci, holdFacts.hostRezPays): into the pool at the rez
          const pays = ice.rezPays.reduce((n, [i, c]) => (ws.gone.includes(i) ? n : n + c), 0);
          const w: S = { ...ws, corp: ws.corp - ice.rezCost, up: [...ws.up, ice.card.instanceId].sort(), pool: ws.pool + pays };
          // A liability rez: the Corp takes 1 bad publicity (the fund from the next run on) or removes 1 tag, its choice
          if (!ice.liability) return this.rezzed(w, ice, next, end);
          return this.rezzed({ ...w, bp: w.bp + 1 }, ice, next, end) && (w.tags === 0 || this.rezzed({ ...w, tags: w.tags - 1 }, ice, next, end));
        }
        return moved(ws);
      }
      return this.encounter(ws, ice, next, end);
    }

    /**
     * 6.9.4g (R-C1 W0b commit 2): the server's approach tolls, read here from the board (its rezzed root cards with an
     * approach toll; none once the run under way has approached it), each in turn, then the breach.
     */
    private atServer(ws: S, j: number, k: number): boolean {
      const server = this.targets[j].server;
      const run = this.state.activeRun;
      const root = run?.server === server && run.serverApproached ? [] : (this.state.corp.servers[server]?.root ?? []);
      const tolls = root.flatMap(c => (c.isRezzed && CARDS[c.cardCode]?.holdFacts?.approach?.toll ? [CARDS[c.cardCode].holdFacts!.approach!] : []));
      if (k < tolls.length) return this.toll(ws, tolls[k], w => this.atServer(w, j, k + 1), w => this.ended(w, j));
      return j + 1 >= this.targets.length || this.beforeRun({ ...ws, fund: 0, gone: sorted([...ws.gone, ...ws.mayfly]), mayfly: [] }, j + 1);
    }

    private rezzed(ws: S, ice: WalkIce, next: Next, end: Next): boolean {
      // Lycian: the Corp chooses the subtypes as it rezzes; the Runner gets through only if it gets through every choice
      if (ice.choices && !ws.chose.some(c => c.startsWith(`${ice.id}:`))) return ice.choices.every((_, k) => this.rezzed({ ...ws, chose: [...ws.chose, `${ice.id}:${k}`].sort() }, ice, next, end));
      let w = ws;
      if (ice.rezFacts?.purgeVirus) {
        const purged = this.start.rig.flatMap((c, i) => (CARDS[c.cardCode]?.holdFacts?.trashedOnPurge ? [i] : []));
        w = { ...w, virus: w.virus.map(() => 0), gone: sorted([...new Set([...w.gone, ...purged])]) };
      }
      if (ice.rezFacts?.tags) w = { ...w, tags: w.tags + ice.rezFacts.tags };
      const met = ice.rezGains ? { ...ice, subs: [...ice.subs, ice.rezGains] } : ice;
      const go = (x: S) => this.encounter(x, met, next, end);
      // The Corp's choice: the Runner gets through only if it gets through whatever the Corp trashes
      if (ice.rezFacts?.corpMayTrashInstalled === 'trojan') {
        return go(w) && this.start.rig.every((c, i) => w.gone.includes(i) || !/\btrojan\b/i.test(cardDef(c).keywords ?? '') || go({ ...w, gone: sorted([...w.gone, i]) }));
      }
      return go(w);
    }

    /**
     * An encounter, counted as it begins (the encounter under way is counted already); as it begins, every bypass the
     * Runner may take (R-C1 W0b commit 1, 6.5.8a-b): S-Dobrado's first is the run's rule; Physarum's for its price; the
     * run's first-ice click uses; each rig card's uses, every mode that applies (condition, counters, once flag; R-24),
     * taken where that mode fits the ice. Taking one passes the ice.
     */
    private encounter(ws0: S, ice: WalkIce, next: Next, end: Next): boolean {
      const board = this.walk['board'] as WalkBoard;
      // R-33a: the turn-start run's first-ice uses on that run only, else the run under way's
      const f = ws0.startRun ? board.turnStart : board.firstIce;
      const ws = f && !ice.broken ? { ...ws0, enc: Math.min(ws0.enc + 1, f.cap) } : ws0;
      const types = this.walk['typesOf'](ice, ws);
      if (!ice.begun) {
        const uses = f ? f.uses.filter(u => u.at === ws.enc) : [];
        if (!ice.broken && uses.some(u => u.forced)) return next(ws);
        // R-284: a program's bypass (Physarum) is its own ability's cost: the program-only payers first
        for (const b of ice.bypassers) {
          if (ws.gone.includes(b.idx) || types.includes(b.unless)) continue;
          const n = b.per * ice.subs.length;
          const own = b.program ? Math.min(n, ws.programs) : 0;
          if (this.pay({ ...ws, programs: ws.programs - own }, n - own, next)) return true;
        }
        if (uses.some(u => u.clicks <= ws.clicks && next({ ...ws, clicks: ws.clicks - u.clicks }))) return true;
        let k = 0;
        for (const c of board.bypasses) {
          const flat = c.modes.map((_, i) => k + i);
          k += c.modes.length;
          if (ws.gone.includes(c.idx)) continue;
          const held = (m: BypassCard['modes'][number]) => !m.counter || (m.counter.kind === 'virus' ? ws.virus : ws.power)[c.idx] >= m.counter.n;
          const free = (m: BypassCard['modes'][number], i: number) => !m.once || (m.free && !(m.once === 'turn' ? ws.used : ws.usedRun).includes(flat[i]));
          // R-C1 S fault R-24: every mode that applies and fits the ice is an option (the Runner chooses), not the first that applies
          for (const [i, m] of c.modes.entries()) {
            if (!(m.met && held(m) && free(m, i)) || !((ice.fits ?? 0) & (1 << flat[i]))) continue;
            const w: S = { ...ws };
            if (m.counter) {
              const list = [...(m.counter.kind === 'virus' ? w.virus : w.power)];
              list[c.idx] -= m.counter.n;
              if (m.counter.kind === 'virus') w.virus = list;
              else w.power = list;
            }
            if (m.spent) w.gone = sorted([...w.gone, c.idx]);
            if (m.once === 'turn') w.used = sorted([...w.used, flat[i]]);
            if (m.once === 'run') w.usedRun = sorted([...w.usedRun, flat[i]]);
            if (next(w)) return true;
          }
        }
      }
      return this.tolls(ws, ice, w => this.breaks(w, ice, types, next, end), end);
    }

    private tolls(ws: S, ice: WalkIce, then: Next, end: Next): boolean {
      const e = ice.encounterFacts;
      if (!e || ice.broken) return then(ws);
      return this.toll(ws, e, then, end);
    }

    private toll(ws: S, e: TollFacts, then: Next, end: Next): boolean {
      if (e.threatAtLeast !== undefined && threatLevel(this.state) < e.threatAtLeast) return then(ws);
      const w0 = e.loses ? { ...ws, pool: Math.max(0, ws.pool - e.loses) } : ws;
      if (!e.toll) return then(w0);
      const t = e.toll;
      const u = e.unless ?? {};
      if (t.endRun ? end(w0) : then({ ...w0, pool: Math.max(0, w0.pool - (t.loses ?? 0)), tags: w0.tags + (t.tags ?? 0) })) return true;
      if (u.tags && then({ ...w0, tags: w0.tags + u.tags })) return true;
      if (u.netDamage !== undefined && u.netDamage <= w0.grip && then({ ...w0, grip: w0.grip - u.netDamage })) return true;
      if (u.credits !== undefined && this.pay(w0, u.credits, then)) return true;
      return u.clicks !== undefined && u.clicks <= w0.clicks && then({ ...w0, clicks: w0.clicks - u.clicks });
    }

    /** Every set of subroutines to break, every way: Botulus counters, bioroid clicks or the ice's own price, a plan. */
    private breaks(ws: S, ice: WalkIce, types: string[], next: Next, end: Next): boolean {
      const open = ice.subs.map((_, i) => i).filter(i => !ice.broken?.[i]);
      // Resolving (6.9.3c): no more breaking
      for (let set = 0; set < (ice.resolving ? 1 : 1 << open.length); set++) {
        const unbroken = open.filter((_, k) => !(set & (1 << k)));
        const b = open.length - unbroken.length;
        const resolve: Next = w => this.resolve(w, ice, types, unbroken, 0, next, end);
        const hosted = ice.anyBreaker ? ice.botulus.filter(i => !ws.gone.includes(i)) : [];
        for (const virus of counterSplits(ws.virus, hosted, b)) {
          const x = hosted.reduce((n, i) => n + ws.virus[i] - virus[i], 0);
          const w1 = { ...ws, virus };
          for (let y = 0; y <= b - x; y++) {
            if (y > 0 && !ice.bioroid && ice.selfCredits === undefined) break;
            const clicks = ice.bioroid && y > 0 ? bioroidBreakClicks(ice.card, y) : 0;
            if (clicks > w1.clicks) break;
            const w2 = { ...w1, clicks: w1.clicks - clicks };
            const self = (w: S, then: Next) => (ice.selfCredits !== undefined && y > 0 ? this.pay(w, y * ice.selfCredits, then) : then(w));
            const z = b - x - y;
            if (z === 0) {
              if (self(w2, resolve)) return true;
              continue;
            }
            // One plan breaks every subroutine: its breaker's full-break counter (Curupira; Lobisomem on a code gate; 6.5.7a)
            const whole = z === b && b === ice.subs.length && !ice.broken?.some(Boolean);
            const gain = (w: S, i: number): S => {
              const g = ((this.walk['board'] as WalkBoard).fullBreakGains ?? []).find(x => x.idx === i);
              return g && !w.gone.includes(i) && (!g.subtype || types.includes(g.subtype)) ? { ...w, power: w.power.map((n, k) => (k === i ? n + 1 : n)) } : w;
            };
            for (const p of this.walk['planList'](ice, z, w2) as WalkPlan[]) if (this.usable(w2, p) && self(w2, w => this.payPlan(w, p, whole ? x => resolve(gain(x, p.breaker)) : resolve))) return true;
          }
        }
      }
      return false;
    }

    private usable(ws: S, p: WalkPlan): boolean {
      // R-284: a program's stealth part may come from the program-only payers (Taka, Mantle: Stealth cards)
      if (ws.gone.includes(p.breaker) || (p.spike && ws.spike) || p.stealth > ws.stealth + ws.programs || p.grip > ws.grip) return false;
      // R-D 2d-2: the lowering cards' counters (Leech), pooled, a card gone holding none
      if (p.lower && p.lower.idxs.filter(i => !ws.gone.includes(i)).reduce((n, i) => n + ws.virus[i], 0) < p.lower.n) return false;
      return !p.counter || (p.counter.kind === 'virus' ? ws.virus : ws.power)[p.counter.idx] >= p.counter.n;
    }

    private payPlan(ws: S, p: WalkPlan, then: Next): boolean {
      // R-284 (rules 1.10.4b): the stealth part from the program-only payers first (the engine's creditSources puts the
      // restricted stealth cards first), then the other stealth cards
      const fromPrograms = Math.min(p.stealth, ws.programs);
      const w: S = { ...ws, programs: ws.programs - fromPrograms, stealth: ws.stealth - (p.stealth - fromPrograms), spike: ws.spike || p.spike, grip: ws.grip - p.grip };
      if (p.counter) {
        const list = [...(p.counter.kind === 'virus' ? w.virus : w.power)];
        list[p.counter.idx] -= p.counter.n;
        if (p.counter.kind === 'virus') w.virus = list;
        else w.power = list;
      }
      if (p.lower) {
        const virus = [...w.virus];
        let left = p.lower.n;
        for (const i of p.lower.idxs.filter(x => !ws.gone.includes(x))) {
          const n = Math.min(left, virus[i]);
          virus[i] -= n;
          left -= n;
        }
        w.virus = virus;
      }
      if (p.mayfly && !w.mayfly.includes(p.breaker)) w.mayfly = sorted([...w.mayfly, p.breaker]);
      // R-284: a break or boost is a program's cost: the program-only payers pay first, before the fund (the engine's
      // autoSpendCredits: sources that do not pay during runs, then the fund), then the plain order
      const rest = p.credits - p.stealth;
      const own = Math.min(rest, w.programs);
      return this.pay({ ...w, programs: w.programs - own }, rest - own, then);
    }

    /**
     * The engine's order (spendCredits): the fund, then the credits on cards that pay during runs, the stealth cards' last of
     * them, then the pool. Never the program-only payers' (R-284): no cost paid here is a program's.
     */
    private pay(ws: S, n: number, then: Next): boolean {
      const fund = Math.min(n, ws.fund);
      const hosted = Math.min(n - fund, ws.hosted);
      const stealth = Math.min(n - fund - hosted, ws.stealth);
      const rest = n - fund - hosted - stealth;
      return rest <= ws.pool && then({ ...ws, fund: ws.fund - fund, hosted: ws.hosted - hosted, stealth: ws.stealth - stealth, pool: ws.pool - rest });
    }

    private resolve(ws: S, ice: WalkIce, types: string[], list: number[], k: number, next: Next, end: Next): boolean {
      if (k >= list.length) return next(ws);
      return this.subroutine(ws, ice.card, types, ice.subs[list[k]], w => this.resolve(w, ice, types, list, k + 1, next, end), end);
    }

    private subroutine(ws: S, card: CardInstance, types: string[], f: SubFacts, then: Next, end: Next): boolean {
      if (f.when && !(f.when.kind === 'iceIs' ? types.includes(f.when.subtype) : f.when.kind === 'runnerTagsAtLeast' && ws.tags >= f.when.n)) return then(ws);
      if (f.orEndRun) return end(ws);
      if (this.effects(ws, card, f.does, 0, then, end)) return true;
      // Attini at threat 3: no credit is spent while its subroutines resolve (1.17.1a, 9.3.6f, 1.2.2)
      const noSpend = (CARDS[card.cardCode]?.holdFacts?.resolvingNoSpend?.threatAtLeast ?? Infinity) <= threatLevel(this.state);
      if (f.unless?.credits !== undefined && !noSpend && this.pay(ws, f.unless.credits, then)) return true;
      if (f.unless?.netDamage !== undefined && f.unless.netDamage <= ws.grip && then({ ...ws, grip: ws.grip - f.unless.netDamage })) return true;
      // Pulse: "unless the Runner spends [click]"
      if (f.unless?.clicks !== undefined && f.unless.clicks <= ws.clicks && then({ ...ws, clicks: ws.clicks - f.unless.clicks })) return true;
      return !!f.unless?.trashInstalled && this.start.rig.some((_, i) => !ws.gone.includes(i) && then({ ...ws, gone: sorted([...ws.gone, i]) }));
    }

    /** R-290: HQ's size on this line: the board's, moved by the Corp's draws and Boto's trash (WalkState.hqd). */
    private hq(ws: S): number {
      return this.state.corp.hq.length + (ws.hqd ?? 0);
    }

    private effects(ws: S, card: CardInstance, does: SubEffect[], i: number, then: Next, end: Next): boolean {
      if (i >= does.length) return then(ws);
      const e = does[i];
      const next: Next = w => this.effects(w, card, does, i + 1, then, end);
      // The run ends where the condition holds, and goes on where it does not
      const ends = (cond: boolean) => (cond ? end(ws) : next(ws));
      switch (e.kind) {
        case 'endRun': {
          const c = e.if;
          if (!c) return end(ws);
          if (c.kind === 'runnerCreditsAtMost') return ends(ws.pool <= c.n);
          if (c.kind === 'corpCreditsMoreThanRunner') return ends(ws.corp > ws.pool);
          if (c.kind === 'runnerTagsAtLeast') return ends(ws.tags >= c.n);
          if (c.kind === 'threatAtLeast') return ends(threatLevel(this.state) >= c.n);
          if (c.kind === 'hqMoreThanGrip') return ends(this.hq(ws) > ws.grip);
          return next(ws);
        }
        case 'runnerLosesClicks':
          return next({ ...ws, clicks: Math.max(0, ws.clicks - e.n) });
        case 'runnerLosesCredits':
          return next({ ...ws, pool: Math.max(0, ws.pool - e.n) });
        case 'corpGainsCredits':
          return next({ ...ws, corp: ws.corp + (e.n === 'perRunnerTag' ? ws.tags : e.n) });
        case 'damage': {
          const n = e.n === 'runnerTags' ? ws.tags : e.n;
          return n <= ws.grip && next({ ...ws, grip: ws.grip - n });
        }
        case 'tags':
          return next({ ...ws, tags: ws.tags + (e.n === 'runnerTags' ? ws.tags : e.n) });
        case 'cannotStealOrTrash':
          return end(ws);
        case 'trashThisIce':
          return next({ ...ws, trashed: [...ws.trashed, card.instanceId].sort() });
        case 'corpMayTrashHqToEndRun':
          // The Corp trashes a card from HQ to end the run (R-290: HQ a card smaller for the turn's later runs)
          return this.hq(ws) > 0 ? end({ ...ws, hqd: (ws.hqd ?? 0) - 1 }) : next(ws);
        case 'corpSide': {
          // R-290, from the card text: the Corp draws (no more than R&D holds, 1.7.2c); a "may" draw is the Corp's
          // choice, so the Runner gets through only if it gets through whether or not the Corp draws
          const draws: Record<string, [number, boolean]> = { 'draw 1 card': [1, false], 'you may draw 1 card': [1, true], 'you may draw 1 or 2 cards': [2, true], 'you may draw 2 cards': [2, true] };
          const d = draws[e.text];
          if (!d) return next(ws);
          const [n0, may] = d;
          const left = this.state.corp.rd.length - (ws.cd ?? 0);
          const drawn = (n: number): S => ({ ...ws, hqd: (ws.hqd ?? 0) + n, cd: (ws.cd ?? 0) + n });
          if (!may) return next(drawn(n0));
          // Every count the Corp may draw, none to the most R&D gives
          for (let n = 0; n <= Math.min(n0, left); n++) if (!next(drawn(n))) return false;
          return true;
        }
        case 'borrow': {
          // The Corp picks the subroutine: the Runner gets through only if it gets through each one
          const walked = new Map(this.targets.flatMap(t => t.ice.map(x => [x.card.instanceId, x] as const)));
          let any = false;
          for (const sv of Object.values(this.state.corp.servers)) {
            for (const c of sv.ice) {
              if (c.instanceId === card.instanceId || ws.trashed.includes(c.instanceId)) continue;
              const w = walked.get(c.instanceId);
              if (!(w ? w.rezzed || ws.up.includes(c.instanceId) : c.isRezzed)) continue;
              const up = w ? w.card : c;
              const types = w ? w.types : iceSubtypes(c, this.state);
              if (!types.includes(e.subtype)) continue;
              for (const sub of iceSubroutines(this.state, up)) {
                if (subroutineFacts(sub.label).does.some(x => x.kind === 'borrow')) continue;
                any = true;
                if (!this.subroutine(ws, up, types, subroutineFacts(sub.label), next, end)) return false;
              }
            }
          }
          return any || next(ws);
        }
        default:
          return next(ws);
      }
    }
  };
}
