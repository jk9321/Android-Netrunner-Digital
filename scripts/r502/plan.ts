/**
 * R-502: the Umbrella deck plan as a script around today's Runner (rules: r-d/r502/rules-v2.md). Measurement only, never merges.
 * Where a rule has nothing to say today's Runner chooses, with the moves the plan rules out taken off its legal moves (ruledOut).
 */
import { activePrompt, cardDef, findCardAnywhere, getLegalActions, isLegalAction, maxHandSize, type CardInstance, type GameAction, type GameState } from '../../src/core';
import { ruledOut } from '../../src/core/engine/legalActions';
import { createAgent } from '../../src/ai';
import { onePool, rootAgendaOdds } from '../../src/ai/hiddenPool';
import { bigServer, complete, cost, counterBreaker, damageList, engine, funds, giver, iceOf, isDeck, isProgram, known, plain, power, reaches, readList, rig, searches, trojan, wayWith, type List } from './list';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Want = { code: string; ice?: string; what: string };
const atMain = (s: GameState) => s.activePlayer === 'runner' && s.runner.clicks > 0 && !s.activeRun && !activePrompt(s) && !s.winner;
const recalls = (c: CardInstance): boolean => /add 1 installed[^.]*trojan[^.]*to your grip/i.test((cardDef(c).text ?? '').replace(/<[^>]+>/g, ''));
const isKept = (c: CardInstance): boolean => !!searches(c)?.kept;

export class Plan {
  readonly side = 'runner' as const;
  stats: Record<string, number> = {};
  /** Turns begun with the list complete and an agenda likely on the big server: what became of them. */
  chances: { turn: number; big: string; ran: boolean; credits: number; need: number }[] = [];
  private held: any = createAgent('runner', 'normal');
  private free: any = createAgent('runner', 'normal');
  private on = false;
  private turn = -1;
  private follow = false;
  private inRunUsed = -1;
  private want: Want | null = null;
  private deck: boolean | null = null;
  private damage = false;
  private holds = true;
  private hit(k: string) { this.stats[k] = (this.stats[k] ?? 0) + 1; }

  private list(s: GameState): List | null {
    if (!this.on) {
      const iced = bigServer(s), r = s.runner.rig.programs, trojans = [...r, ...s.runner.grip].some(trojan);
      this.on = !!iced && (r.some(counterBreaker) || !this.holds || r.some(engine) || (trojans && s.runner.grip.some(engine)));
      if (this.on) this.stats.onAt = s.turnNumber;
    }
    const big = this.on ? bigServer(s) : null;
    return big ? readList(s, big, this.damage || this.inRunUsed === s.turnNumber) : null;
  }

  /** Whether the plan rules the move out for today's Runner (section 2, "kept"). */
  private bars(o: List): (s: GameState, a: GameAction) => boolean {
    const bigIce = new Set(o.answers.map(a => a.ice));
    const mine = new Set([...o.listed.keys()]);
    return (s, a: any) => {
      const programs = s.runner.rig.programs, server = s.activeRun?.server;
      if ((a.trashFirst ?? a.choice?.trashFirst ?? []).some((id: string) => mine.has(id))) return true;
      if (a.type === 'USE_ABILITY') {
        const c = rig(s).find(x => x.instanceId === a.cardInstanceId);
        return !!c && isKept(c) && (!server || (server !== o.big && mine.has(c.instanceId)));
      }
      if (a.type === 'INSTALL_CARD') {
        const c = s.runner.grip.find(x => x.instanceId === a.cardInstanceId);
        if (!c || !trojan(c) || !mine.has(c.instanceId)) return false;
        const to = o.listed.get(c.instanceId);
        if (to) return a.hostInstanceId !== to;
        return !(plain(c) && !bigIce.has(a.hostInstanceId) && rig(s).some(recalls) && !s.corp.servers[o.big]?.root.some(x => !x.isRezzed));
      }
      if (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards') {
        const p: any = activePrompt(s), src = p?.source && findCardAnywhere(s, p.source.instanceId), back = !!src && recalls(src);
        return a.choice.cardInstanceIds.some((id: string) => {
          if (!mine.has(id)) return false;
          const down = programs.find(c => c.instanceId === id);
          if (down && back) return !(giver(down) && s.runner.grip.some(plain) && /code gate/i.test(cardDef(iceOf(s, o.big).find(i => i.instanceId === down.hostedOnId && known(i)) ?? down).keywords ?? ''));
          return down ? true : !!server && server !== o.big;
        });
      }
      return false;
    };
  }
  private today(s: GameState, o: List | null): GameAction {
    if (!o) return this.held.chooseAction(s);
    ruledOut.is = this.bars(o);
    // Legal moves are kept once a state: a copy, so neither reader sees the other's
    try { return this.held.chooseAction({ ...s }); } finally { ruledOut.is = undefined; }
  }

  /** What a search takes: the first missing thing it reaches (section 2, "takes"). */
  private take(s: GameState, by: CardInstance, o: List | null): Want | null {
    const pool = reaches(s, by), r = s.runner.rig.programs, all = [...r, ...s.runner.grip];
    const big = bigServer(s), outer = big ? iceOf(s, big).at(-1) : undefined;
    if (this.holds && !all.some(counterBreaker) && !r.some(engine)) {
      const c = outer && known(outer) ? pool.filter(counterBreaker).map(p => ({ p, w: wayWith(s, outer, [...r, p]) })).filter(x => x.w).sort((a, b) => a.w!.credits + cost(a.p) - b.w!.credits - cost(b.p))[0]?.p : undefined;
      return c ? { code: c.cardCode, what: 'breaker' } : null;
    }
    if (!o) return null;
    if (o.missing.some(m => m.what === 'engine') && all.some(trojan)) { const u = pool.find(engine); if (u) return { code: u.cardCode, what: 'engine' }; }
    for (const m of o.missing) {
      if (m.what === 'engine') { const u = pool.find(engine); if (u) return { code: u.cardCode, what: 'engine' }; continue; }
      const ice = iceOf(s, o.big).find(i => i.instanceId === m.ice)!;
      if (!known(ice)) { const g = pool.find(giver); if (g) return { code: g.cardCode, ice: m.ice, what: 'giver' }; continue; }
      const u = r.some(engine) ? [] : [...s.runner.stack, ...s.runner.heap, ...s.runner.grip].filter(engine).slice(0, 1);
      const best = pool.filter(p => trojan(p) || (cardDef(p).keywords ?? '').includes('Icebreaker')).map(p => ({ p, w: wayWith(s, ice, [...r, p, ...(trojan(p) ? u : [])], p) })).filter(x => x.w).sort((a, b) => cost(a.p) + a.w!.credits - cost(b.p) - b.w!.credits || Number(giver(a.p)) - Number(giver(b.p)))[0]?.p;
      if (best) return { code: best.cardCode, ...(trojan(best) ? { ice: m.ice } : {}), what: 'answer' };
    }
    return null;
  }

  /** The programs that may go for room, first to go first (section 5). */
  private spare(s: GameState, o: List): CardInstance[] {
    const p = s.runner.rig.programs.filter(c => !o.listed.has(c.instanceId)), ice = new Set(o.answers.map(a => a.ice));
    const rank = (c: CardInstance) => (searches(c) && !isKept(c) && !(c.hostedCards ?? []).length && !s.runner.rig.programs.some(x => x.hostedOnId === c.instanceId) ? 0 : counterBreaker(c) && !power(c) ? 1 : trojan(c) && !ice.has(c.hostedOnId ?? '') ? 2 : !counterBreaker(c) && !isKept(c) && !trojan(c) ? 3 : 4);
    return p.filter(c => !(c.hostedCards ?? []).some(h => o.listed.has(h.instanceId)) && !s.runner.rig.programs.some(x => x.hostedOnId === c.instanceId && o.listed.has(x.instanceId))).sort((a, b) => rank(a) - rank(b));
  }
  private install(s: GameState, card: CardInstance, o: List, ice?: string): GameAction | null {
    const legal = (getLegalActions(s, 'runner') as any[]).find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === card.instanceId && (!ice || a.hostInstanceId === ice) && !a.trashFirst?.length);
    if (legal) return legal;
    if (!isProgram(card)) return null;
    const base: any = { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: card.instanceId, ...(ice ? { hostInstanceId: ice } : {}) }, away = this.spare(s, o);
    for (const x of away) { const a = { ...base, trashFirst: [x.instanceId] }; if (isLegalAction(s, a)) return a; }
    for (let i = 0; i < away.length; i++) for (let j = i + 1; j < away.length; j++) { const a = { ...base, trashFirst: [away[i].instanceId, away[j].instanceId] }; if (isLegalAction(s, a)) return a; }
    return null;
  }

  chooseOffTurn(s: GameState) {
    this.see(s);
    const o = this.deck ? this.list(s) : null;
    if (o) ruledOut.is = this.bars(o);
    try { return this.held.chooseOffTurn?.({ ...s }) ?? null; } finally { ruledOut.is = undefined; }
  }
  private see(s: GameState) {
    if (this.deck === null) { this.deck = isDeck(s); this.damage = damageList(s); this.holds = [...s.runner.stack, ...s.runner.grip].some(counterBreaker); }
    for (const a of [this.held, this.free]) a.runnerContext().remember(s);
  }

  chooseAction(s: GameState): GameAction {
    this.see(s);
    if (!this.deck) return this.held.chooseAction(s);
    const a = this.pick(s);
    if (s.activeRun && a.type === 'USE_ABILITY' && a.cardInstanceId === s.runner.identity.instanceId) this.inRunUsed = s.turnNumber;
    if (a.type === 'INITIATE_RUN' || (s.activeRun && s.activePlayer === 'runner')) { const c = this.chances.at(-1), id = (a as any).targetServerId ?? s.activeRun?.server; if (c && c.turn === s.turnNumber && id === c.big) c.ran = true; }
    return a;
  }
  private pick(s: GameState): GameAction {
    const p = activePrompt(s) as any;
    if (p) { if (this.follow) return this.free.chooseAction(s); return this.answer(s, p) ?? this.today(s, s.activePlayer === 'runner' || s.activeRun ? this.list(s) : null); }
    if (!atMain(s)) return this.follow ? this.free.chooseAction(s) : this.today(s, this.list(s));
    this.want = null;
    if (this.turn !== s.turnNumber) { this.turn = s.turnNumber; this.follow = false; this.begin(s); }
    if (this.follow) { const a = this.free.chooseAction(s); if (this.free.planMemory.steal?.line) return a; this.follow = false; }
    const o = this.list(s);
    if (!o) return this.today(s, null);
    // A steal line of today's Runner first: it may use anything
    if (!this.free.planMemory.steal?.turn?.endsWith(`|${s.turnNumber}`)) {
      const a = this.free.chooseAction({ ...s });
      if (this.free.planMemory.steal?.line) { this.follow = true; this.hit('stealLine'); return a; }
    }
    return this.forced(s, o) ?? this.idle(s, o, this.today(s, o));
  }
  private begin(s: GameState) {
    const o = this.list(s);
    if (!o) return;
    this.hit('turns'); if (complete(s, o)) this.hit('complete');
    const root = s.corp.servers[o.big].root.filter(c => !c.isRezzed);
    if (!complete(s, o) || !root.length) return;
    const odds = Math.max(...root.map(c => rootAgendaOdds(s, onePool(s, 'runner'), c)));
    if (odds >= 0.5 || root.some(c => (c.advancementCounters ?? 0) > 0)) this.chances.push({ turn: s.turnNumber, big: o.big, ran: false, credits: funds(s, o), need: o.credits });
  }
  private forced(s: GameState, o: List): GameAction | null {
    const grip = s.runner.grip, first = o.missing[0], legal = getLegalActions(s, 'runner') as any[];
    // A search card from hand for the first missing thing it reaches
    if (first) for (const by of grip.filter(c => searches(c) && !isKept(c) && isProgram(c))) {
      const w = this.take(s, by, o); if (!w) continue;
      const found = reaches(s, by).find(c => c.cardCode === w.code)!, left = s.runner.credits - cost(by) - cost(found);
      if (left < 0 || (w.what !== 'engine' && left < o.credits - cost(found))) continue;
      const a = this.install(s, by, o);
      if (a) { this.want = w; this.hit(`search:${w.what}`); return a; }
    }
    // The engine by a kept search card, where nothing in hand brings it
    const trojans = [...s.runner.rig.programs, ...grip].some(trojan);
    if (first?.what === 'engine' && trojans && !grip.some(c => searches(c) && !isKept(c) && reaches(s, c).some(engine))) for (const by of rig(s).filter(isKept)) {
      const u = reaches(s, by).find(engine), f = searches(by)!;
      if (!u || s.runner.credits < f.fee + Math.max(0, cost(u) - f.less)) continue;
      const a = legal.find(x => x.type === 'USE_ABILITY' && x.cardInstanceId === by.instanceId);
      if (a) { this.want = { code: u.cardCode, what: 'engine' }; this.hit('keptForEngine'); return a; }
    }
    // The engine from hand, where it is the last thing missing (before that it waits for an idle click)
    if (o.engineInHand && o.wantsEngine && trojans && o.missing.every(m => m.what === 'engine')) { const a = this.install(s, grip.find(c => c.instanceId === o.engineInHand)!, o); if (a) { this.hit('engineFromHand'); return a; } }
    return null;
  }
  /**
   * An idle click (today's credit or draw): a listed search card from hand goes on the table. Behind two or more ice also the engine and the listed
   * trojans; then, with a piece missing, a draw where the run's credits are there. Today's draw stays.
   */
  private idle(s: GameState, o: List, a: GameAction): GameAction {
    if (a.type !== 'GAIN_CREDIT' && a.type !== 'DRAW_CARD') return a;
    for (const c of s.runner.grip.filter(x => isKept(x) && o.listed.has(x.instanceId) && cost(x) <= s.runner.credits)) { const put = this.install(s, c, o); if (put) { this.hit('searchOnTable'); return put; } }
    if (iceOf(s, o.big).length < 2) return a;
    const u = o.engineInHand && o.wantsEngine && [...s.runner.rig.programs, ...s.runner.grip].some(trojan) && s.runner.grip.find(c => c.instanceId === o.engineInHand), down = u && cost(u) <= s.runner.credits && this.install(s, u, o);
    if (down) { this.hit('engineIdle'); return down; }
    // A listed trojan whose ice is named goes on it: the look-ahead sees no use for it before the last piece is there
    for (const [id, ice] of o.listed) { const c = ice && s.runner.grip.find(x => x.instanceId === id), put = c && cost(c) <= s.runner.credits && this.install(s, c, o, ice); if (put) { this.hit('trojanOnIce'); return put; } }
    if (a.type === 'GAIN_CREDIT' && funds(s, o) >= o.credits && o.missing.length && s.runner.grip.length < maxHandSize(s, 'runner')) { const d: GameAction = { type: 'DRAW_CARD', player: 'runner' }; if (isLegalAction(s, d)) { this.hit('drawForCredit'); return d; } }
    return a;
  }

  private answer(s: GameState, p: any): GameAction | null {
    if (p.side !== 'runner') return null;
    const o = this.list(s);
    if (p.kind === 'discard') return o && this.discard(s, o);
    if (s.activeRun) return null;
    const legal = (getLegalActions(s, 'runner') as any[]).filter(a => a.type === 'RESOLVE_PROMPT');
    const src = p.source ? findCardAnywhere(s, p.source.instanceId) ?? ({ cardCode: p.source.cardCode, instanceId: p.source.instanceId } as CardInstance) : null;
    if (!src || !searches(src)) return null;
    const ices = new Set(Object.values(s.corp.servers).flatMap(v => v.ice.map(i => i.instanceId)));
    const hosts = legal.filter(a => a.choice.kind === 'effect_choice' && ices.has(a.choice.optionId));
    if (hosts.length) return (this.want?.ice && hosts.find(a => a.choice.optionId === this.want!.ice)) || null;
    const one = legal.filter(a => a.choice.kind === 'effect_cards' && a.choice.cardInstanceIds.length === 1);
    const down = new Set(rig(s).map(c => c.instanceId));
    if (!one.length || one.every(a => down.has(a.choice.cardInstanceIds[0]))) return null;
    const w = this.want ?? this.take(s, src, o);
    if (!w) return null;
    const away = new Set(o ? this.spare(s, o).map(c => c.instanceId) : []), order = o ? this.spare(s, o).map(c => c.instanceId) : [];
    const hit = one.filter(a => findCardAnywhere(s, a.choice.cardInstanceIds[0])?.cardCode === w.code && (a.choice.trashFirst ?? []).every((x: string) => away.has(x)))
      .sort((a, b) => (a.choice.trashFirst?.length ?? 0) - (b.choice.trashFirst?.length ?? 0) || (a.choice.trashFirst ?? []).reduce((n: number, x: string) => n + order.indexOf(x), 0) - (b.choice.trashFirst ?? []).reduce((n: number, x: string) => n + order.indexOf(x), 0))[0];
    if (hit) { this.want = w; this.hit(`takes:${w.what}`); } else this.hit(`cantTake:${w.what}`);
    return hit ?? null;
  }
  /** Down to the hand size: today's pick, with the plan's cards last (section 5). */
  private discard(s: GameState, o: List): GameAction {
    const a: any = this.held.chooseAction(s), ids: string[] | undefined = a.cardInstanceIds ?? a.choice?.cardInstanceIds;
    if (!ids) return a;
    const grip = s.runner.grip, plains = grip.filter(plain).map(c => c.instanceId);
    const keep = (c: CardInstance) => (engine(c) || giver(c) ? 3 : o.listed.has(c.instanceId) || isKept(c) ? 2 : plains[0] === c.instanceId ? 1 : 0);
    const out = [...ids];
    for (let i = 0; i < out.length; i++) { const mine = keep(grip.find(c => c.instanceId === out[i])!); const less = grip.filter(c => !out.includes(c.instanceId) && keep(c) < mine).sort((x, y) => keep(x) - keep(y))[0]; if (less) out[i] = less.instanceId; }
    const b = a.choice ? { ...a, choice: { ...a.choice, cardInstanceIds: out } } : { ...a, cardInstanceIds: out };
    if (JSON.stringify(out) !== JSON.stringify(ids) && isLegalAction(s, b)) { this.hit('discardKept'); return b; }
    return a;
  }
}
