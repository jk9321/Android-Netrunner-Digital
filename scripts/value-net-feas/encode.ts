/**
 * Card-level inputs for the step 2 feasibility test (plan rev 2.1, "Inputs: card-level, no card names"). Every card
 * enters as its properties, pooled by zone; no card name or code is an input. Every input reads an existing owner, read
 * only (RULE-ONE-OWNER): plannedSubroutines, subroutineFacts, bestBreakPlan (runs.ts), cardSynergy (synergyTags.ts),
 * runnerHidden (hiddenPool.ts), runnerUnknownSlots (runnerReply.ts), unseenInHand (handValues.ts), certainHandCards and
 * hiddenFromRunner (core helpers), iceStrength, iceSubtypes, breakerStrength (core ice).
 *
 * Hidden information (RULE-HIDDEN-INFO): a view's encoder runs inside that side's decision frame (asSide through
 * agentDecision: runs.ts gripTypeMost reads the real grip when no side is acting) on that side's decision view
 * (turnPlanner.ts corpDecisionView / runnerDecisionView). The Corp's HQ is read through the leaf's mask (unseenInHand:
 * cards drawn since the turn's first decision are unknown cards). The Runner's view reads a Corp card it can't see
 * (hiddenFromRunner, not in its memory) as an unknown card: its dealt guess is never read. Only the critic copies read
 * hidden cards, from the true board.
 *
 * Shared by the collector (stage A0) and, in stage B, the net-in-play copy, so training and use encode alike.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { CardInstance, GameState } from '../../src/core';
import type { DeckList } from '../../src/data/decks';

export type Loaded = {
  ai: any; po: any; core: any; decks: any; hv: any; evaluate: any; hidden: any; reply: any; planner: any; pricing: any; runs: any; syn: any; helpers: any;
  clear: () => void;
};
type Side = 'corp' | 'runner';

const TYPES = ['agenda', 'asset', 'upgrade', 'ice', 'operation', 'event', 'hardware', 'program', 'resource'] as const;
const BREAKERS = ['fracter', 'decoder', 'killer', 'ai'] as const;
const SUBTYPE_OF: Record<string, string> = { fracter: 'barrier', decoder: 'code gate', killer: 'sentry' };
const SUBS = ['etr', 'net', 'meat', 'core', 'tag', 'trashProg', 'loseCred', 'loseClick', 'trace'] as const;
const CAP = 15;
const now = () => performance.now();
const r2 = (x: number) => Math.round(x * 100) / 100;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** A named vector: names are taken on the first board, and every later board must push the same sequence. */
class Vec {
  names: string[] = [];
  vals: number[] = [];
  prefix = '';
  push(name: string, v: number | boolean) {
    this.names.push(this.prefix + name);
    const x = typeof v === 'boolean' ? (v ? 1 : 0) : v;
    this.vals.push(Number.isFinite(x) ? r2(x) : 0);
  }
}

export class Encoder {
  names: { enc: string[]; criticNow: string[]; criticFuture: string[]; parts: string[] } | null = null;
  errors: string[] = [];
  private ms = new Map<string, number>();
  private corpCodes: string[];
  private runnerCodes: string[];

  constructor(private t: Loaded, c: DeckList, r: DeckList) {
    const setup = t.decks.deckGameSetup(0, c, r);
    this.corpCodes = setup.corpDeck;
    this.runnerCodes = setup.runnerDeck;
  }

  private time<T>(group: string, f: () => T): T {
    const t0 = now();
    try {
      return f();
    } finally {
      this.ms.set(group, (this.ms.get(group) ?? 0) + now() - t0);
    }
  }
  /** Encoder ms by input group, this game so far. */
  groupMs(): Record<string, number> {
    return Object.fromEntries([...this.ms].map(([k, v]) => [k, Math.round(v)]));
  }

  private def = (c: CardInstance | string) => (typeof c === 'string' ? this.t.core.getCardDefinition(c) : this.t.core.cardDef(c));
  private kw = (c: CardInstance | string) => (this.def(c).keywords ?? '').toLowerCase();
  private breakerKind(c: CardInstance | string): number {
    const d = this.def(c);
    if (d.type_code !== 'program' || !this.kw(c).includes('icebreaker')) return -1;
    for (let i = 0; i < 3; i++) if (this.kw(c).includes(BREAKERS[i])) return i;
    return /\bai\b/.test(this.kw(c)) ? 3 : -1;
  }

  /** Counts by type, agenda points, breakers by kind and synergy gives (summed), for a list of cards or codes. */
  private pool(v: Vec, name: string, cards: (CardInstance | string)[], opts: { themes?: boolean } = {}) {
    v.push(`${name}_n`, cards.length);
    const types = TYPES.map(() => 0);
    const brk = BREAKERS.map(() => 0);
    let pts = 0;
    const themes = this.t.syn.THEMES.map(() => 0);
    for (const c of cards) {
      const d = this.def(c);
      const ti = TYPES.indexOf(d.type_code);
      if (ti >= 0) types[ti]++;
      if (d.type_code === 'agenda') pts += d.agenda_points ?? 0;
      const b = this.breakerKind(c);
      if (b >= 0) brk[b]++;
      if (opts.themes) {
        const gives = this.t.syn.cardSynergy(d).gives ?? {};
        this.t.syn.THEMES.forEach((th: string, i: number) => (themes[i] += gives[th] ?? 0));
      }
    }
    TYPES.forEach((ty, i) => v.push(`${name}_${ty}`, types[i]));
    v.push(`${name}_agendaPts`, pts);
    BREAKERS.forEach((b, i) => v.push(`${name}_brk_${b}`, brk[i]));
    if (opts.themes) this.t.syn.THEMES.forEach((th: string, i: number) => v.push(`${name}_gives_${th}`, themes[i]));
  }

  /** Deck profiles (constant through a game; also M0's inputs): one vector a side. */
  profiles(): { corp: number[]; runner: number[]; names: string[] } {
    const one = (codes: string[]) => {
      const v = new Vec();
      this.pool(v, 'deck', codes, { themes: true });
      const sub = [0, 0, 0];
      for (const c of codes) if (this.def(c).type_code === 'ice') ['barrier', 'code gate', 'sentry'].forEach((k, i) => this.kw(c).includes(k) && sub[i]++);
      ['barrier', 'codegate', 'sentry'].forEach((k, i) => v.push(`deck_ice_${k}`, sub[i]));
      return v;
    };
    const c = one(this.corpCodes);
    const r = one(this.runnerCodes);
    return { corp: c.vals, runner: r.vals, names: c.names };
  }

  /** What one known ice is (as the viewer reads it, in its frame): strength, subtypes, subroutine kinds, the rig's way past. */
  private ice(view: GameState, ice: CardInstance) {
    const { core, runs } = this.t;
    const subtypes: string[] = core.iceSubtypes(ice, view);
    const subs = runs.plannedSubroutines(view, ice) as { label: string }[];
    const kinds: Record<string, number> = Object.fromEntries(SUBS.map(k => [k, 0]));
    for (const s of subs) {
      const f = runs.subroutineFacts(s.label);
      if (f.trace) kinds.trace++;
      if (f.orEndRun) kinds.etr++;
      for (const e of f.does) {
        if (e.kind === 'endRun') kinds.etr++;
        else if (e.kind === 'damage') kinds[e.type === 'meat' ? 'meat' : e.type === 'core' || e.type === 'brain' ? 'core' : 'net']++;
        else if (e.kind === 'tags') kinds.tag++;
        else if (e.kind === 'trashInstalled' || e.kind === 'runnerTrashesInstalled') kinds.trashProg++;
        else if (e.kind === 'runnerLosesCredits') kinds.loseCred++;
        else if (e.kind === 'runnerLosesClicks') kinds.loseClick++;
      }
    }
    const str: number = core.iceStrength(view, ice);
    // The rig's best breaker of a fitting kind (an AI breaker fits any): the strength gap; none: no breaker of the kind
    let best = -Infinity;
    for (const b of core.installedIcebreakers(view) as CardInstance[]) {
      const k = this.breakerKind(b);
      if (k < 0) continue;
      if (k === 3 || subtypes.includes(SUBTYPE_OF[BREAKERS[k]])) best = Math.max(best, core.breakerStrength(view, b));
    }
    const plan = subs.length ? runs.bestBreakPlan(view, ice, subs.length) : null;
    return {
      rez: ice.isRezzed ? 1 : 0, str, cost: this.def(ice).cost ?? 0,
      bar: subtypes.includes('barrier') ? 1 : 0, cg: subtypes.includes('code gate') ? 1 : 0, sen: subtypes.includes('sentry') ? 1 : 0,
      kinds, nsubs: subs.length, typed: best > -Infinity ? 1 : 0, gap: best > -Infinity ? clamp(str - best, -5, 10) : 10,
      canBreak: subs.length === 0 || plan ? 1 : 0, brCred: subs.length === 0 ? 0 : plan ? Math.min(CAP, plan.credits) : CAP,
    };
  }

  /** The server slots: HQ, R&D, Archives, three remotes (agenda or advanced card first as the viewer knows, then most ice), the rest pooled. */
  private slots(view: GameState, knows: (c: CardInstance) => boolean): string[][] {
    const remotes = Object.values(view.corp.servers).filter((v: any) => v.isRemote) as any[];
    const key = (v: any) => [v.root.some((c: CardInstance) => (knows(c) && this.def(c).type_code === 'agenda') || (c.advancementCounters ?? 0) > 0) ? 1 : 0, v.ice.length];
    remotes.sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i];
      return a.id < b.id ? -1 : 1;
    });
    return [['hq'], ['rd'], ['archives'], ...[0, 1, 2].map(i => (remotes[i] ? [remotes[i].id] : [])), remotes.slice(3).map(v => v.id)];
  }

  private server(v: Vec, view: GameState, ids: string[], knows: (c: CardInstance) => boolean, outer: boolean) {
    const svs = ids.map(id => view.corp.servers[id]).filter(Boolean) as any[];
    const ice: CardInstance[] = svs.flatMap(s => s.ice);
    const known = ice.filter(knows);
    const facts = new Map<CardInstance, ReturnType<Encoder['ice']>>();
    for (const c of known) {
      try {
        facts.set(c, this.ice(view, c));
      } catch (e) {
        this.errors.push(`ice ${c.cardCode}: ${(e as Error).message.slice(0, 120)}`);
      }
    }
    const F = [...facts.values()];
    const sum = (f: (x: (typeof F)[number]) => number) => F.reduce((n, x) => n + f(x), 0);
    v.push('n', ice.length);
    v.push('rez', ice.filter(c => c.isRezzed).length);
    v.push('unk', ice.length - known.length);
    v.push('bar', sum(x => x.bar));
    v.push('cg', sum(x => x.cg));
    v.push('sen', sum(x => x.sen));
    v.push('unrezCost', sum(x => (x.rez ? 0 : x.cost)));
    v.push('maxStr', F.length ? Math.max(...F.map(x => x.str)) : 0);
    for (const k of SUBS) v.push(`sub_${k}`, sum(x => x.kinds[k]));
    v.push('cantBreak', sum(x => 1 - x.canBreak));
    v.push('breakCred', sum(x => x.brCred));
    v.push('noTyped', sum(x => 1 - x.typed));
    v.push('maxGap', F.length ? Math.max(...F.map(x => x.gap)) : -5);
    // The outermost 3 ice in order (outermost first; server.ice's last is outermost)
    for (let j = 0; j < 3; j++) {
      const c = outer ? ice[ice.length - 1 - j] : undefined;
      const x = c ? facts.get(c) : undefined;
      v.push(`o${j}_present`, !!c);
      v.push(`o${j}_known`, !!x);
      v.push(`o${j}_rez`, c?.isRezzed ?? false);
      v.push(`o${j}_str`, x?.str ?? 0);
      v.push(`o${j}_cost`, x?.cost ?? 0);
      v.push(`o${j}_bar`, x?.bar ?? 0);
      v.push(`o${j}_cg`, x?.cg ?? 0);
      v.push(`o${j}_sen`, x?.sen ?? 0);
      v.push(`o${j}_etr`, x?.kinds.etr ?? 0);
      v.push(`o${j}_dmg`, x ? x.kinds.net + x.kinds.meat + x.kinds.core : 0);
      v.push(`o${j}_canBreak`, x?.canBreak ?? 0);
      v.push(`o${j}_breakCred`, x?.brCred ?? 0);
    }
    // The root: what the viewer knows of it (the Corp all of it; the Runner what is faceup or accessed)
    const rootCards: CardInstance[] = svs.flatMap(s => s.root);
    const kr = rootCards.filter(knows);
    const ofType = (ty: string) => kr.filter(c => this.def(c).type_code === ty);
    const agendas = ofType('agenda');
    v.push('root_n', rootCards.length);
    v.push('root_unk', rootCards.length - kr.length);
    v.push('root_adv', rootCards.reduce((n, c) => n + (c.advancementCounters ?? 0), 0));
    v.push('root_agendaPts', agendas.reduce((n, c) => n + (this.def(c).agenda_points ?? 0), 0));
    v.push('root_agendas', agendas.length);
    v.push('root_assets', ofType('asset').length);
    v.push('root_upgrades', ofType('upgrade').length);
    v.push('root_rez', rootCards.filter(c => c.isRezzed).length);
    v.push('root_traps', kr.filter(c => this.t.runs.isTrap(c.cardCode)).length);
    v.push('root_advNeed', agendas.length ? Math.min(...agendas.map(c => Math.max(0, (this.def(c).advancement_cost ?? 0) - (c.advancementCounters ?? 0)))) : 0);
  }

  /** One viewer's inputs, on its decision view (`view`), inside its frame. `mem`: the Runner's accessed cards. */
  encode(view: GameState, viewer: Side, mem: Map<string, string> | undefined): Vec {
    const { core, hv, hidden, reply, helpers } = this.t;
    const v = new Vec();
    const knows = viewer === 'corp' ? () => true : (c: CardInstance) => !helpers.hiddenFromRunner(c) || !!mem?.has(c.instanceId);
    this.time('globals', () => {
      v.prefix = 'g_';
      v.push('turn', view.turnNumber);
      v.push('corpActive', view.activePlayer === 'corp');
      v.push('cCred', view.corp.credits);
      v.push('rCred', view.runner.credits);
      v.push('cClk', view.corp.clicks);
      v.push('rClk', view.runner.clicks);
      v.push('cScore', view.corp.score);
      v.push('rScore', view.runner.score);
      v.push('cToWin', helpers.pointsToWin(view, 'corp') - view.corp.score);
      v.push('rToWin', helpers.pointsToWin(view, 'runner') - view.runner.score);
      v.push('tags', view.runner.tags);
      v.push('coreDmg', view.runner.coreDamage);
      v.push('bp', view.corp.badPublicity ?? 0);
      v.push('hq', view.corp.hq.length);
      v.push('grip', view.runner.grip.length);
      v.push('rd', view.corp.rd.length);
      v.push('stack', view.runner.stack.length);
      v.push('heap', view.runner.heap.length);
      v.push('archUp', view.corp.archives.faceUp?.length ?? 0);
      v.push('archDown', view.corp.archives.faceDown.length);
    });
    this.time('servers', () => {
      const slots = this.slots(view, knows);
      slots.forEach((ids, i) => {
        v.prefix = `s${i}_`;
        this.server(v, view, ids, knows, i < 6);
      });
    });
    this.time('rig', () => {
      v.prefix = 'rig_';
      const rig = view.runner.rig;
      const brk = BREAKERS.map(() => ({ n: 0, str: 0 }));
      for (const p of rig.programs) {
        const k = this.breakerKind(p);
        if (k < 0) continue;
        brk[k].n++;
        brk[k].str = Math.max(brk[k].str, core.breakerStrength(view, p));
      }
      BREAKERS.forEach((b, i) => {
        v.push(`${b}_n`, brk[i].n);
        v.push(`${b}_str`, brk[i].str);
      });
      v.push('otherProgs', rig.programs.filter((p: CardInstance) => this.breakerKind(p) < 0).length);
      v.push('hardware', rig.hardware.length);
      v.push('resources', rig.resources.length);
      v.push('memFree', view.runner.memoryUnitsTotal - view.runner.memoryUnitsUsed);
      const all: CardInstance[] = [...rig.programs, ...rig.hardware, ...rig.resources];
      v.push('virus', all.reduce((n, c) => n + (c.tokens?.virus ?? 0), 0));
      v.push('hostedCred', all.reduce((n, c) => n + (c.tokens?.credit ?? 0), 0));
      const themes = this.t.syn.THEMES.map(() => 0);
      for (const c of all) {
        const gives = this.t.syn.cardSynergy(this.def(c)).gives ?? {};
        this.t.syn.THEMES.forEach((th: string, i: number) => (themes[i] += gives[th] ?? 0));
      }
      this.t.syn.THEMES.forEach((th: string, i: number) => v.push(`gives_${th}`, themes[i]));
    });
    this.time('hands', () => {
      v.prefix = '';
      // Own hand through the leaf's mask; the other hand: its size and the cards the viewer surely knows
      const own: CardInstance[] = viewer === 'corp' ? view.corp.hq : view.runner.grip;
      const unseen = new Set((hv.unseenInHand(view, viewer) as CardInstance[]).map(c => c.instanceId));
      this.pool(v, 'own_hand', own.filter(c => !unseen.has(c.instanceId)), { themes: true });
      v.push('own_hand_unknown', unseen.size);
      const other: CardInstance[] = viewer === 'corp' ? (hidden.runnerHidden(view, 'reply').seen as CardInstance[]) : (helpers.certainHandCards(view, 'corp') as CardInstance[]);
      v.push('opp_hand_size', viewer === 'corp' ? view.runner.grip.length : view.corp.hq.length);
      this.pool(v, 'opp_hand_known', other);
    });
    this.time('decks', () => {
      v.prefix = '';
      // Own deck as a set (its order is not read); the other side's unseen pool (its decklist less what the viewer has seen)
      this.pool(v, 'own_deck', viewer === 'corp' ? view.corp.rd : view.runner.stack, { themes: true });
      const opp: CardInstance[] =
        viewer === 'corp'
          ? (hidden.runnerHidden(view, 'reply').unseen as CardInstance[])
          : (() => {
              const s = reply.runnerUnknownSlots(view, mem);
              return [...s.ice, ...s.root, ...s.loose];
            })();
      this.pool(v, 'opp_unseen', opp, { themes: true });
    });
    return v;
  }

  /** Critic-now (hidden cards as they stand, as sets) and Critic-future (deck orders): from the true board, both views' hidden sides. */
  critics(board: GameState): { now: Vec; future: Vec } {
    const now = new Vec();
    // The Corp view's hidden: the Runner's true grip
    this.pool(now, 'cr_grip', board.runner.grip, { themes: true });
    // The Runner view's hidden: true HQ, and per slot the true root agenda points and the true subroutine kinds of ice it can't see
    this.pool(now, 'cr_hq', board.corp.hq);
    const slots = this.slots(board, () => true);
    slots.forEach((ids, i) => {
      const svs = ids.map(id => board.corp.servers[id]).filter(Boolean) as any[];
      now.push(`cr_s${i}_agendaPts`, svs.flatMap(s => s.root).filter((c: CardInstance) => this.def(c).type_code === 'agenda').reduce((n: number, c: CardInstance) => n + (this.def(c).agenda_points ?? 0), 0));
      let etr = 0;
      let dmg = 0;
      for (const c of svs.flatMap(s => s.ice) as CardInstance[]) {
        if (!this.t.helpers.hiddenFromRunner(c)) continue;
        for (const s of this.t.core.iceSubroutines(board, c) as { label: string }[]) {
          const f = this.t.runs.subroutineFacts(s.label);
          if (f.orEndRun || f.does.some((e: any) => e.kind === 'endRun')) etr++;
          if (f.does.some((e: any) => e.kind === 'damage')) dmg++;
        }
      }
      now.push(`cr_s${i}_hiddenEtr`, etr);
      now.push(`cr_s${i}_hiddenDmg`, dmg);
    });
    const future = new Vec();
    for (let j = 0; j < 5; j++) {
      const c = board.corp.rd[j];
      const d = c && this.def(c);
      future.push(`rd${j}_agendaPts`, d?.type_code === 'agenda' ? d.agenda_points ?? 0 : 0);
      future.push(`rd${j}_ice`, d?.type_code === 'ice');
      future.push(`rd${j}_op`, d?.type_code === 'operation');
      future.push(`rd${j}_assetUpg`, d?.type_code === 'asset' || d?.type_code === 'upgrade');
    }
    for (let j = 0; j < 5; j++) {
      const c = board.runner.stack[j];
      const d = c && this.def(c);
      future.push(`st${j}_event`, d?.type_code === 'event');
      future.push(`st${j}_hardware`, d?.type_code === 'hardware');
      future.push(`st${j}_breaker`, !!c && this.breakerKind(c) >= 0);
      future.push(`st${j}_program`, d?.type_code === 'program' && this.breakerKind(c) < 0);
      future.push(`st${j}_resource`, d?.type_code === 'resource');
    }
    return { now, future };
  }

  /**
   * One side's read of `board`, as its planner's leaf reads a line end: its decision (agentDecision: asSide), its decision
   * view, its decision frame (inDecision) with the hand mask (`knownIds`: the hand at its turn's first decision), then the
   * leaves frame, frozen, with the decision's seed (turnPlanner.ts planTurn, lineLeaf, leafValue). Returns evaluate, its
   * parts (the side's own sideStrength terms, then the other side's, in the side's view) and the inputs.
   */
  read(board: GameState, side: Side, knownIds: string[], mem: Map<string, string> | undefined) {
    const { pricing: Pr, planner: PL, hv, evaluate: EV } = this.t;
    return Pr.agentDecision(side, () => {
      const view: GameState = side === 'corp' ? this.time('view', () => PL.corpDecisionView(board)) : this.time('view', () => PL.runnerDecisionView(board, mem));
      return hv.inDecision(view, side, () => {
        const hand: CardInstance[] = side === 'corp' ? view.corp.hq : view.runner.grip;
        const ids = hand.map(c => c.instanceId).filter(id => knownIds.includes(id));
        return Pr.withPricing({ known: { ...Pr.pricing().known, [side]: Pr.valueSet(ids) } }, () =>
          Pr.withPricing({ frozen: true, decisionSeed: PL.decisionSeedFor(board, side) }, () => {
            const ev: number = this.time('evaluate', () => PL.leafValue(view, side));
            const other: Side = side === 'corp' ? 'runner' : 'corp';
            const parts: number[] = this.time('evaluate', () =>
              Pr.withPricing({ leaves: [...Pr.pricing().leaves, { side, plan: Pr.plan() }] }, () => [...EV.__fxSideParts(view, side, side), ...EV.__fxSideParts(view, other, side)]),
            );
            const enc = this.encode(view, side, mem);
            return { ev: r2(ev), parts: parts.map(r2), enc };
          }),
        );
      });
    });
  }

  /** One logged board: [kind, turn, corpActive, evC, partsC, evR, partsR, encC, encR, criticNow, criticFuture]. */
  board(kind: string, board: GameState, knownCorp: string[], knownRunner: string[], mem: Map<string, string> | undefined): unknown[] {
    const C = this.read(board, 'corp', knownCorp, mem);
    const R = this.read(board, 'runner', knownRunner, mem);
    const cr = this.time('critics', () => this.critics(board));
    if (!this.names) {
      if (C.enc.names.join() !== R.enc.names.join()) throw new Error('the two views encode different names');
      this.names = { enc: C.enc.names, criticNow: cr.now.names, criticFuture: cr.future.names, // The parts: the viewer's own sideStrength terms then the other side's (Corp 5: credits, hand+clicks, points, board,
      // counters; Runner 7: credits, hand+clicks, points, -tags, -core, -damage clock, rig), so their meaning is by viewer
      parts: Array.from({ length: 12 }, (_, i) => `p${i}`) };
    } else if (C.enc.vals.length !== this.names.enc.length || R.enc.vals.length !== this.names.enc.length) throw new Error('an encoding changed length');
    return [kind, board.turnNumber, board.activePlayer === 'corp' ? 1 : 0, C.ev, C.parts, R.ev, R.parts, C.enc.vals, R.enc.vals, cr.now.vals, cr.future.vals];
  }
}
