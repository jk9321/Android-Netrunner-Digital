/**
 * R-491: the whole Umbrella plan as one script around today's Runner (rules: r-d/r491/script-rules.md). Measurement only, never merges.
 * `Pilot` is a Runner agent: where a rule has nothing to say, today's Runner chooses. It reads rezzed or seen ice by its face,
 * other ice as facedown, and roots and HQ only on the Runner's own guessed boards.
 */
import { activePrompt, cardDef, executeAction, findCardAnywhere, getLegalActions, isLegalAction, type GameAction, type GameState } from '../../src/core';
import { iceStrength } from '../../src/core/engine/ice';
import { barred } from '../../src/core/engine/legalActions';
import { createAgent } from '../../src/ai';
import { inDecision } from '../../src/ai/handValues';
import { GameRunner } from '../../src/ai/playout';
import { runWorth } from '../../src/ai/runner/read';
import { replyAgents } from '../../src/ai/runnerReply';
import { guess } from './search';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const TROJANS = ['Stowaway', 'Pichação', 'Slap Vandal', 'Hush', 'Monkeywrench', 'Chromatophores'];
const CH = 'Chromatophores', SMC = 'Self-modifying Code', VERN = 'Urban Art Vernissage';
const name = (c: any): string => cardDef(c).title;
const power = (c: any): number => c.counters?.power ?? c.tokens?.power ?? 0;
const purse = (c: any): number => c.counters?.credit ?? c.tokens?.credit ?? 0;
const cost = (n: any): number => cardDef(n).cost ?? 0;
const subsOf = (c: any): number => ((cardDef(c).text ?? '').match(/\[subroutine\]/g) ?? []).length || 1;
const known = (c: any): boolean => !!(c.isRezzed || c.runnerKnows);
const rigOf = (s: GameState): any[] => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
const iceIn = (s: GameState, id: string): any[] => (s.corp.servers[id]?.ice as any[]) ?? [];
const atMain = (s: GameState) => s.activePlayer === 'runner' && s.runner.clicks > 0 && !s.activeRun && !activePrompt(s) && !s.winner;

interface Ice { c: any; seen: boolean; gate: boolean; barrier: boolean; sentry: boolean; strong: boolean; onlyBreaker: boolean; str: number; subs: number; on: string[] }
const read = (s: GameState, c: any): Ice => {
  const seen = known(c), kw = seen ? (cardDef(c).keywords ?? '').toLowerCase() : '', str = seen ? iceStrength(s, c) : 0;
  const onlyBreaker = seen && ['Bumi 1.0', 'Semak-samun'].includes(name(c));
  const on = (s.runner.rig.programs as any[]).filter(p => p.hostedOnId === c.instanceId && TROJANS.includes(name(p))).map(name);
  const all = on.includes(CH); // Chromatophores gives the ice all three types, for Propeller and Revolver too
  return { c, seen, gate: all || kw.includes('code gate'), barrier: all || kw.includes('barrier'), sentry: all || kw.includes('sentry'), str, strong: str > 5, onlyBreaker, subs: seen ? subsOf(c) : 0, on };
};
const propNeeds = (i: Ice) => Math.max(0, Math.ceil(i.str / 2));
type Fetch = { by: any; want: string; ice?: string };
export interface Check { id: string; places: { card: any; ice?: string }[]; fetch: Fetch[]; open: Ice[]; engine: boolean; flex: number; clicks: number; credits: number; umbrella: boolean; used: Set<string> }

/** What a search card can reach: Muse stack, heap and hand; Self-modifying Code the stack; Simulchip the heap. */
const reach = (s: GameState, by: any): string[] => {
  const n = name(by), t = (z: any[]) => z.map(name);
  return n === 'Muse' ? [...t(s.runner.stack), ...t(s.runner.heap), ...t(s.runner.grip)] : n === SMC ? t(s.runner.stack) : t(s.runner.heap);
};
const priceOf = (s: GameState, by: any, want: string): number => {
  const c = [...s.runner.stack, ...s.runner.heap, ...s.runner.grip].find(x => name(x) === want);
  const p = c ? cost(c) : 0, n = name(by), inHand = s.runner.grip.some(x => x.instanceId === by.instanceId);
  return n === 'Muse' ? 2 + p : n === SMC ? 2 + p : (inHand ? 1 : 0) + Math.max(0, p - 3);
};
/** The programs that may go for room or as Simulchip's cost, first to go first. */
export function spare(s: GameState, matters: Set<string>): any[] {
  const p = s.runner.rig.programs as any[];
  return [
    ...p.filter(c => name(c) === 'Muse' && !(c.hostedCardIds?.length || c.hostedCards?.length) && !p.some(x => x.hostedOnId === c.instanceId)),
    ...p.filter(c => ['Propeller', 'Revolver'].includes(name(c)) && power(c) === 0),
    ...p.filter(c => name(c) === 'Coalescence' && power(c) === 0),
    ...p.filter(c => TROJANS.includes(name(c)) && !matters.has(c.hostedOnId)),
    ...p.filter(c => name(c) === 'Azimat'),
    ...p.filter(c => name(c) === 'Conduit'),
  ];
}
const fitsIce = (i: Ice, t: string): boolean => (i.seen ? (i.gate ? t !== CH : t === CH) : true);

export class Pilot {
  readonly side = 'runner' as const;
  stats: Record<string, number> = {};
  private held: any;
  private free: any;
  private want: { name: string; ice?: string } | null = null;
  private running: string | null = null;
  private arissana = -1;
  private central = new Map<string, number>();
  private judged = new Map<string, boolean>();
  private placed = -1;
  private why = -1;
  private turn = -1;
  private follow = false;
  private targets: { key: string; id: string | null; central: boolean } = { key: '', id: null, central: false };
  damage: boolean | null = null;

  /** `sim`: the copy that plays a line out on a guessed board, its choices the reply's Runner's. */
  constructor(private sim: { target: string } | null = null) {
    this.held = sim ? replyAgents()!.runner() : createAgent('runner', 'normal');
    this.free = sim ? null : createAgent('runner', 'normal');
    if (sim) this.running = null;
  }
  private hit(k: string) { this.stats[k] = (this.stats[k] ?? 0) + 1; }

  chooseOffTurn(s: GameState) {
    this.see(s);
    // Held pieces stay held on the Corp's turn
    barred.uses = this.sim ? new Set() : new Set(rigOf(s).filter(c => [SMC, 'Simulchip'].includes(name(c))).map(c => c.instanceId));
    try { return this.held.chooseOffTurn?.({ ...s }) ?? null; } finally { barred.uses = new Set(); }
  }
  private see(s: GameState) { if (this.sim) return; for (const a of [this.held, this.free]) a.runnerContext().remember(s); }

  /** The Corp's list holds eight or more cards that print damage (public: open decklists). */
  private damages(s: GameState): boolean {
    if (this.damage === null) {
      const c = s.corp, all = [...c.hq, ...c.rd, ...c.archives.faceUp, ...c.archives.faceDown, ...c.scoreArea, ...s.runner.scoreArea, ...Object.values(c.servers).flatMap(v => [...v.ice, ...v.root])];
      this.damage = all.filter(x => /\d+ (net|meat|core) damage/.test(cardDef(x).text ?? '')).length >= 8;
    }
    return this.damage;
  }

  /** The answer check on a server; `later`: what could answer it, clicks and credits not asked, Vernissage's spare trojans in hand. */
  check(s: GameState, id: string, later = false): Check {
    const ices = [...iceIn(s, id)].reverse().map(c => read(s, c));
    const grip = s.runner.grip as any[], rig = rigOf(s);
    const matters = new Set(iceIn(s, id).map(c => c.instanceId));
    const used = new Set<string>();
    const o: Check = { id, places: [], fetch: [], open: [], engine: false, flex: 0, clicks: 0, credits: 0, umbrella: rig.some(c => name(c) === 'Umbrella'), used };
    const hand = [...grip.filter(c => TROJANS.includes(name(c))), ...(later && rig.some(c => name(c) === VERN) ? (s.runner.rig.programs as any[]).filter(c => TROJANS.includes(name(c)) && !matters.has(c.hostedOnId)) : [])];
    const take = (f: (c: any) => boolean) => hand.filter(c => !used.has(c.instanceId) && f(c)).sort((a, b) => cost(a) - cost(b))[0];
    const counters = new Map<string, number>(rig.filter(c => ['Propeller', 'Revolver'].includes(name(c))).map(c => [c.instanceId, power(c)]));
    const breakBy = (i: Ice): boolean => {
      for (const kind of [i.barrier && 'Propeller', i.sentry && 'Revolver'].filter(Boolean) as string[]) {
      const need = kind === 'Propeller' ? propNeeds(i) : i.subs;
      const boost = kind === 'Revolver' ? 2 * Math.max(0, Math.ceil((i.str - 1) / 3)) : 0;
      const pay = kind === 'Propeller' ? i.subs : boost;
      const own = rig.find(c => name(c) === kind && (counters.get(c.instanceId) ?? 0) >= need);
      if (own) { counters.set(own.instanceId, counters.get(own.instanceId)! - need); o.credits += pay; return true; }
      }
      return false;
    };
    const breakFromHand = (i: Ice): boolean => {
      const kind = i.barrier ? 'Propeller' : i.sentry ? 'Revolver' : null;
      const c = kind && grip.find(x => name(x) === kind && !used.has(x.instanceId));
      if (!c || (kind === 'Propeller' ? propNeeds(i) > 4 : i.subs > 6)) return false;
      used.add(c.instanceId);
      o.places.push({ card: c }); o.credits += cost(c) + (kind === 'Propeller' ? i.subs : 2 * Math.max(0, Math.ceil((i.str - 1) / 3)));
      return true;
    };
    const known3 = (i: Ice) => 2 * Math.ceil(i.subs / 3);
    let facedown = 0;
    // No Umbrella to be had: only Propeller and Revolver answer
    const engine = o.umbrella || grip.some(c => name(c) === 'Umbrella') || [...grip, ...rig].some(c => [SMC, 'Simulchip'].includes(name(c)) && reach(s, c).includes('Umbrella')) || grip.some(c => name(c) === 'Muse' && reach(s, c).includes('Umbrella'));
    for (const i of ices) {
      if (!i.seen) { facedown++; o.credits += 3; continue; }
      if (i.strong || i.onlyBreaker) { if (!breakBy(i) && !breakFromHand(i)) o.open.push(i); continue; }
      if (!engine) { if (!breakBy(i) && !breakFromHand(i)) o.open.push(i); continue; }
      if (i.on.some(t => i.gate || t === CH)) { o.engine = true; o.credits += known3(i); continue; }
      if (!i.gate && breakBy(i)) continue;
      const c = take(x => (i.gate ? name(x) !== CH : name(x) === CH));
      if (c) { used.add(c.instanceId); o.engine = true; o.places.push({ card: c, ice: i.c.instanceId }); o.credits += cost(c) + known3(i); continue; }
      if (!i.gate && breakFromHand(i)) continue;
      o.open.push(i);
    }
    // The search cards: the engine first, then the one open ice, then the facedown ice
    const search = [...grip.filter(c => name(c) === 'Muse'), ...[...rig, ...grip].filter(c => name(c) === SMC), ...[...rig, ...grip].filter(c => name(c) === 'Simulchip')];
    const send = (want: string, ice?: string): boolean => {
      const by = search.find(c => !used.has(c.instanceId) && reach(s, c).includes(want));
      if (!by) return false;
      used.add(by.instanceId);
      o.fetch.push({ by, want, ice }); o.credits += priceOf(s, by, want);
      if (grip.some(c => c.instanceId === by.instanceId)) o.clicks++;
      return true;
    };
    if (o.open.length === 1) {
      const i = o.open[0];
      const reachable = search.filter(c => !used.has(c.instanceId)).flatMap(c => reach(s, c));
      const wants = i.strong || i.onlyBreaker ? [] : i.gate ? TROJANS.filter(t => t !== CH && reachable.includes(t)).slice(0, 1) : [CH];
      const kind = i.barrier && propNeeds(i) <= 4 ? 'Propeller' : i.sentry && i.subs <= 6 ? 'Revolver' : null;
      for (const w of [...wants, ...(kind ? [kind] : [])]) if (send(w, TROJANS.includes(w) ? i.c.instanceId : undefined)) {
        o.open = []; o.credits += known3(i); if (TROJANS.includes(w)) o.engine = true; break;
      }
    }
    if (!o.umbrella && o.engine) {
      const u = grip.find(c => name(c) === 'Umbrella');
      if (u) { o.places.unshift({ card: u }); used.add(u.instanceId); o.credits += cost(u); o.umbrella = true; } else if (send('Umbrella')) o.umbrella = true;
    }
    if (facedown) {
      const more = grip.some(c => cardDef(c).type_code === 'program' && !used.has(c.instanceId) && [...TROJANS, 'Propeller', 'Revolver', SMC].includes(name(c)));
      let have = this.arissana !== s.turnNumber && more ? 1 : 0;
      for (const c of search.filter(x => name(x) !== 'Muse' && !used.has(x.instanceId))) {
        if (have >= facedown) break;
        used.add(c.instanceId); have++;
        if (grip.some(x => x.instanceId === c.instanceId)) { o.clicks++; o.places.push({ card: c }); o.clicks--; o.credits += cost(c); }
      }
      o.flex = have;
      if (have < facedown) o.open.push(ices.find(i => !i.seen)!);
    }
    o.clicks += o.places.length + 1;
    return o;
  }
  /** 'yes', 'overclock' where its credits are needed, or null. */
  private ready(s: GameState, o: Check): 'yes' | 'overclock' | null {
    if (o.open.length || (o.engine && !o.umbrella) || o.clicks > s.runner.clicks) return null;
    const have = s.runner.credits + (s.runner.clicks - o.clicks) + (o.places.length ? rigOf(s).filter(c => [VERN, 'Paladin Poemu'].includes(name(c))).reduce((n, c) => n + purse(c), 0) : 0);
    return have >= o.credits ? 'yes' : have + 4 >= o.credits && s.runner.grip.some(c => name(c) === 'Overclock') && s.runner.credits >= 1 ? 'overclock' : null;
  }

  /** Rule 3. */
  private target(s: GameState): { id: string | null; central: boolean } {
    if (this.sim) return { id: s.corp.servers[this.sim.target] ? this.sim.target : null, central: !s.corp.servers[this.sim.target]?.isRemote };
    const key = JSON.stringify([s.turnNumber, s.runsThisTurn.length, s.runner.score, Object.values(s.corp.servers).map(v => [v.id, v.root.map(c => [c.instanceId, known(c)])])]);
    if (this.targets.key === key) return this.targets;
    const remotes = Object.values(s.corp.servers).filter(v => v.isRemote && v.root.length);
    const boards = Array.from({ length: 8 }, (_, j) => guess(s, 20 + j));
    const rows = remotes.map(v => {
      const each = boards.map(b => (b.corp.servers[v.id]?.root ?? []).filter(c => cardDef(c).type_code === 'agenda').reduce((n, c) => n + (cardDef(c).agenda_points ?? 0), 0));
      const adv = v.root.some(c => c.advancementCounters > 0 && !(known(c) && cardDef(c).type_code !== 'agenda'));
      return { id: v.id, pts: each.reduce((a, b) => a + b, 0) / 8, likely: adv || each.filter(x => x > 0).length >= 4 };
    }).filter(r => r.likely).sort((a, b) => b.pts - a.pts);
    let id: string | null = rows[0]?.id ?? null, central = false;
    if (!id) {
      const ok = ['hq', 'rd'].filter(c => this.central.get(c) !== s.turnNumber && iceIn(s, c).length && (c !== 'hq' || s.corp.hq.length)).filter(c => { const o = this.check(s, c); return this.ready(s, o) === 'yes' && s.runner.credits >= o.credits && o.places.length + o.fetch.length <= 1; });
      if (ok.length) { central = true; id = ok.length === 1 ? ok[0] : inDecision(guess(s, 0), 'runner', () => (runWorth(guess(s, 0), 'hq') >= runWorth(guess(s, 0), 'rd') ? 'hq' : 'rd')); }
    }
    this.targets = { key, id, central };
    return this.targets;
  }
  /** The target, else the remote with the most ice. */
  big(s: GameState): string | null {
    const t = this.target(s);
    if (t.id && !t.central) return t.id;
    return Object.values(s.corp.servers).filter(v => v.isRemote && v.ice.length).sort((a, b) => b.ice.length - a.ice.length)[0]?.id ?? null;
  }
  private matters(s: GameState): Set<string> {
    return new Set([this.running, this.target(s).id, this.sim ? null : this.big(s)].flatMap(id => (id ? iceIn(s, id).map(c => c.instanceId) : [])));
  }

  /** An install of the card, on the ice given, a spare program trashed for room when it needs one. */
  private install(s: GameState, card: any, ice?: string): GameAction | null {
    const base: any = { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: card.instanceId, ...(ice ? { hostInstanceId: ice } : {}) };
    const plain = (getLegalActions(s, 'runner') as any[]).find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === card.instanceId && (!ice || a.hostInstanceId === ice) && !a.trashFirst?.length);
    if (plain) return plain;
    if (cardDef(card).type_code !== 'program') return null;
    const away = spare(s, this.matters(s));
    for (const p of away) { const a = { ...base, trashFirst: [p.instanceId] }; if (isLegalAction(s, a)) return a; }
    for (let i = 0; i < away.length; i++) for (let j = i + 1; j < away.length; j++) { const a = { ...base, trashFirst: [away[i].instanceId, away[j].instanceId] }; if (isLegalAction(s, a)) return a; }
    return null;
  }
  /** The next play of a ready line, the run last. */
  private step(s: GameState, o: Check, how: 'yes' | 'overclock'): GameAction | null {
    const legal = getLegalActions(s, 'runner') as any[];
    for (const p of o.places) { const a = this.install(s, p.card, p.ice); if (a) return a; return null; }
    for (const f of o.fetch) {
      const inHand = s.runner.grip.some(c => c.instanceId === f.by.instanceId);
      const a = inHand ? this.install(s, f.by) : legal.find(x => x.type === 'USE_ABILITY' && x.cardInstanceId === f.by.instanceId);
      if (!a) return null;
      if (!inHand || name(f.by) === 'Muse') this.want = { name: f.want, ice: f.ice };
      return a;
    }
    // Credits first where the line is short; Overclock is then the run
    const run = how === 'overclock' ? legal.find(x => x.type === 'PLAY_OPERATION_OR_EVENT' && x.cardInstanceId === s.runner.grip.find(c => name(c) === 'Overclock')?.instanceId) : legal.find(x => x.type === 'INITIATE_RUN' && x.targetServerId === o.id);
    if (s.runner.credits + (how === 'overclock' ? 4 : 0) < o.credits && s.runner.clicks > 1) { const g = legal.find(x => x.type === 'GAIN_CREDIT'); if (g) return g; }
    if (run) this.running = o.id;
    return run ?? null;
  }
  /** Rule 7's checks: the line played out on four guessed boards. */
  private sound(s: GameState, id: string): boolean {
    if (this.sim) return true;
    const key = `${s.turnNumber}|${id}|${s.runsThisTurn.length}`;
    let ok = this.judged.get(key);
    if (ok === undefined) {
      let dead = 0, inside = 0;
      for (let j = 0; j < 4; j++) {
        const b = guess(s, 40 + j);
        const p = new Pilot({ target: id }); p.arissana = this.arissana; p.damage = this.damage;
        const g = new GameRunner(b, { corp: replyAgents()!.corp(), runner: p as any }, true);
        const runs = b.runsThisTurn.length;
        for (let n = 0; n < 260 && !g.state.winner; n++) { if (g.state.runsThisTurn.length > runs && !g.state.activeRun && !activePrompt(g.state)) break; if (g.state.activePlayer !== 'runner' || !g.step()) break; }
        if (g.state.winner === 'corp') dead++;
        if (g.state.winner === 'runner' || g.state.log.slice(b.log.length).some(l => l.message.startsWith('Run successful'))) inside++;
      }
      ok = !dead && inside >= 2;
      this.judged.set(key, ok);
      this.hit(ok ? 'lineSound' : dead ? 'lineDeadly' : 'lineStopped');
    }
    return ok;
  }

  chooseAction(s: GameState): GameAction {
    this.see(s);
    const p = activePrompt(s) as any;
    if (p) return (this.follow ? null : this.answer(s, p)) ?? this.inner(s);
    if (s.activeRun) return this.inRun(s) ?? this.inner(s);
    if (!atMain(s)) {
      if (this.sim || s.activePlayer !== 'runner' || s.winner || this.follow) return this.inner(s);
      const big = this.big(s);
      return this.holding(s, big ? this.check(s, big) : null);
    }
    if (this.turn !== s.turnNumber) { this.turn = s.turnNumber; this.follow = false; this.running = null; this.want = null; }
    if (this.running) { this.running = null; }
    if (this.follow) { const a = this.free.chooseAction(s); if (this.free.planMemory.steal?.line) return a; this.follow = false; }
    // Rules 3 and 7
    const t = this.target(s);
    if (t.id) {
      const o = this.check(s, t.id), how = this.ready(s, o);
      if (how) this.hit('ready');
      else if (!this.sim && !t.central && this.why !== s.turnNumber) { this.why = s.turnNumber; this.hit(`no:${o.open.length ? (o.open[0].seen ? (o.open[0].strong || o.open[0].onlyBreaker ? 'strongIce' : o.open[0].gate ? 'gate' : 'otherIce') : 'facedown') : o.engine && !o.umbrella ? 'umbrella' : o.clicks > s.runner.clicks ? 'clicks' : 'credits'}`); }
      if (how && this.sound(s, t.id)) {
        const a = this.step(s, o, how);
        if (a) { if (a.type === 'INITIATE_RUN' || a.type === 'PLAY_OPERATION_OR_EVENT') { this.hit(t.central ? 'runCentral' : 'runRemote'); if (t.central) this.central.set(t.id, s.turnNumber); } else this.hit('lineStep'); return a; }
        this.hit('stepNotLegal');
      }
    }
    if (this.sim) return this.inner(s);
    return this.waiting(s);
  }
  /** Rules 4 to 6. */
  private waiting(s: GameState): GameAction {
    if (this.free && !this.free.planMemory.steal?.turn?.endsWith(`|${s.turnNumber}`)) {
      const a = this.free.chooseAction(s);
      if (this.free.planMemory.steal?.line) { this.follow = true; this.hit('stealLine'); return a; }
    }
    const rig = rigOf(s), grip = s.runner.grip as any[], big = this.big(s);
    const trojanDown = rig.some(c => TROJANS.includes(name(c)));
    if (trojanDown && !rig.some(c => name(c) === VERN)) { const v = grip.find(c => name(c) === VERN); const a = v && this.install(s, v); if (a) { this.hit('vernissage'); return a; } }
    if (this.covered(s) && !rig.some(c => name(c) === 'Umbrella') && !grip.some(c => name(c) === 'Umbrella')) {
      const m = grip.find(c => name(c) === 'Muse' && reach(s, c).includes('Umbrella'));
      const a = m && s.runner.credits >= 5 ? this.install(s, m) : null;
      if (a) { this.want = { name: 'Umbrella' }; this.hit('museForUmbrella'); return a; }
    }
    const o = big ? this.check(s, big) : null;
    if (big && this.damages(s) && this.placed !== s.turnNumber) {
      for (const i of [...iceIn(s, big)].reverse().map(c => read(s, c)).filter(x => !x.on.length)) for (const c of grip.filter(x => TROJANS.includes(name(x)) && (i.seen ? fitsIce(i, name(x)) : name(x) !== CH))) {
        const a = (getLegalActions(s, 'runner') as any[]).find(x => x.type === 'INSTALL_CARD' && x.cardInstanceId === c.instanceId && x.hostInstanceId === i.c.instanceId && !x.trashFirst?.length);
        if (a) { this.placed = s.turnNumber; this.hit('damagePlace'); return a; }
      }
    }
    return this.holding(s, o);
  }
  /** Today's Runner with the held pieces barred (rule 4), after the last click too. */
  private holding(s: GameState, o: Check | null): GameAction {
    const rig = rigOf(s), grip = s.runner.grip as any[], big = o?.id ?? null;
    barred.installs = new Set(grip.filter(c => name(c) === CH || (o && TROJANS.includes(name(c)) && o.used.has(c.instanceId))).map(c => c.instanceId));
    const facedown = big ? iceIn(s, big).filter(c => !known(c)).length : 0;
    barred.uses = new Set(rig.filter(c => name(c) === SMC || (name(c) === 'Simulchip' && facedown > 0)).map(c => c.instanceId));
    try {
      if (barred.installs.size || barred.uses.size) this.hit('held');
      return this.held.chooseAction({ ...s });
    } finally { barred.installs = new Set(); barred.uses = new Set(); }
  }
  /** Every rezzed ice of the big server has a trojan on it, in hand, or to take back (rule 5). */
  private covered(s: GameState): boolean {
    const big = this.big(s);
    if (!big) return false;
    const ices = iceIn(s, big).filter(known).map(c => read(s, c)).filter(i => !i.strong && !i.onlyBreaker);
    if (!ices.length) return false;
    const m = this.matters(s), vern = rigOf(s).some(c => name(c) === VERN);
    const pool: string[] = [...(s.runner.grip as any[]), ...(vern ? (s.runner.rig.programs as any[]).filter(c => !m.has(c.hostedOnId)) : [])].map(name).filter(n => TROJANS.includes(n));
    let trojans = 0;
    const all = ices.every(i => { if (i.on.length && i.gate) { trojans++; return true; } if (!i.gate && this.answered(s, i)) return true; const k = pool.findIndex(t => fitsIce(i, t)); if (k < 0) return false; pool.splice(k, 1); trojans++; return true; });
    return all && trojans > 0;
  }
  private inner(s: GameState): GameAction { return (this.follow ? this.free : this.held).chooseAction(s); }

  /** Rule 7 in the run: a flexible piece at an ice with no answer; no jacking out while every ice ahead has one. */
  private inRun(s: GameState): GameAction | null {
    const r = s.activeRun as any;
    if (!this.running || r.server !== this.running) return null;
    const enc = r.encounter && iceIn(s, r.server).find(c => c.instanceId === r.encounter.iceId);
    if (enc && r.encounter.broken.some((b: boolean) => !b)) {
      const f = this.flexFor(s, read(s, enc));
      if (f) { this.want = f.want; this.hit(`flex${f.by}`); if (f.by === 'Arissana') this.arissana = s.turnNumber; return f.a; }
    }
    const a = this.inner(s);
    if (enc && (a.type as string) === 'CONTINUE_RUN' && r.encounter.resolvingIndex === null) { const b = this.breakIt(s, enc, r.encounter); if (b) { this.hit('breakAdded'); return b; } }
    if ((a.type as string) !== 'JACK_OUT') return a;
    const rest = iceIn(s, r.server).slice(0, r.icePosition ?? 0).map(c => read(s, c));
    const fine = rest.every(i => !i.seen || i.on.some(t => i.gate || t === CH) && rigOf(s).some(c => name(c) === 'Umbrella') || (i.barrier && rigOf(s).some(c => name(c) === 'Propeller' && power(c) >= propNeeds(i))) || (i.sentry && rigOf(s).some(c => name(c) === 'Revolver' && power(c) >= i.subs)));
    const go = fine && (getLegalActions(s, 'runner') as any[]).find(x => x.type === 'CONTINUE_RUN');
    if (go) { this.hit('jackOutRefused'); return go; }
    return a;
  }
  /** The next boost or break on an ice whose unbroken subroutines could end the run, by the piece that answers it: the engine, then Propeller, then Revolver. */
  private breakIt(s: GameState, ice: any, enc: any): GameAction | null {
    const i = read(s, ice), lines = (cardDef(ice).text ?? '').split('[subroutine]').slice(1), more = enc.broken.length - lines.length;
    const left = enc.broken.flatMap((b: boolean, k: number) => (b ? [] : [k]));
    if (!left.some((k: number) => k < more || /end the run/i.test(lines[k - more]))) return null;
    const legal = getLegalActions(s, 'runner') as any[];
    for (const n of ['Umbrella', 'Propeller', 'Revolver']) for (const c of rigOf(s).filter(x => name(x) === n)) {
      if (n === 'Umbrella' ? !i.on.some(t => i.gate || t === CH) || i.strong || i.onlyBreaker : n === 'Propeller' ? !i.barrier : !i.sentry) continue;
      const strength = (n === 'Umbrella' ? 5 : n === 'Propeller' ? 0 : 1) + (enc.boosts[c.instanceId] ?? 0), short = Math.max(0, i.str + enc.iceStrengthModifier - strength);
      const boosts = Math.ceil(short / (n === 'Propeller' ? 2 : 3)), pay = n === 'Umbrella' ? 2 * Math.ceil(left.length / 3) : n === 'Propeller' ? left.length : 2 * boosts;
      if (s.runner.credits < pay || (n === 'Propeller' && power(c) < boosts) || (n === 'Revolver' && power(c) < left.length)) continue;
      if (short > 0) { const a = legal.find(x => x.type === 'BOOST_BREAKER' && x.breakerInstanceId === c.instanceId); if (a) return a; continue; }
      const a = legal.filter(x => x.type === 'BREAK_SUBROUTINE' && x.breakerInstanceId === c.instanceId).sort((x, y) => y.subroutineIndices.length - x.subroutineIndices.length)[0];
      if (a) return a;
    }
    return null;
  }
  private answered(s: GameState, i: Ice): boolean {
    const rig = rigOf(s);
    if (i.barrier && rig.some(c => name(c) === 'Propeller' && power(c) >= propNeeds(i))) return true;
    if (i.sentry && rig.some(c => name(c) === 'Revolver' && power(c) >= i.subs)) return true;
    return !i.strong && !i.onlyBreaker && rig.some(c => name(c) === 'Umbrella') && i.on.some(t => i.gate || t === CH);
  }
  private flexFor(s: GameState, i: Ice): { a: GameAction; want: { name: string; ice?: string }; by: string } | null {
    if (this.answered(s, i)) return null;
    const rig = rigOf(s), umbrella = rig.some(c => name(c) === 'Umbrella'), id = i.c.instanceId;
    const wants: { name: string; ice?: string }[] = [];
    if (!i.strong && !i.onlyBreaker) {
      if (umbrella) for (const t of i.gate ? TROJANS : [CH]) wants.push({ name: t, ice: id });
      else if (i.on.some(t => i.gate || t === CH)) wants.push({ name: 'Umbrella' });
    }
    if (i.barrier && propNeeds(i) <= 4) wants.push({ name: 'Propeller' });
    if (i.sentry && i.subs <= 6) wants.push({ name: 'Revolver' });
    const legal = getLegalActions(s, 'runner') as any[];
    const use = (c: any) => c && legal.find(a => a.type === 'USE_ABILITY' && a.cardInstanceId === c.instanceId);
    const zones: [string, any, string[]][] = [['Arissana', s.runner.identity, s.runner.grip.map(name)], ['Smc', rig.find(c => name(c) === SMC), s.runner.stack.map(name)], ['Simulchip', rig.find(c => name(c) === 'Simulchip'), s.runner.heap.map(name)]];
    for (const [by, c, zone] of zones) {
      if (by === 'Arissana' && this.arissana === s.turnNumber) continue;
      // The piece and its break have to be paid for
      const pays = (n: string) => { const d = [...s.runner.stack, ...s.runner.heap, ...s.runner.grip].find(x => name(x) === n), p = d ? cost(d) : 0; return (by === 'Smc' ? 2 + p : by === 'Simulchip' ? Math.max(0, p - 3) : p) + (n === 'Propeller' ? i.subs : n === 'Revolver' ? 2 * Math.max(0, Math.ceil((i.str - 1) / 3)) : 2 * Math.ceil(i.subs / 3)); };
      const a = use(c), w = a && wants.find(x => zone.includes(x.name) && pays(x.name) <= s.runner.credits);
      if (a && w) return { a, want: w, by };
    }
    return null;
  }

  /** The Runner's prompts the rules speak on. */
  private answer(s: GameState, p: any): GameAction | null {
    if (p.side !== 'runner') return null;
    if (p.kind === 'discard') return this.discard(s);
    const legal = (getLegalActions(s, 'runner') as any[]).filter(a => a.type === 'RESOLVE_PROMPT');
    const src = p.source ? findCardAnywhere(s, p.source.instanceId) : null, from = src ? name(src) : p.source ? cardDef({ cardCode: p.source.cardCode } as any).title : '';
    const cards = legal.filter(a => a.choice.kind === 'effect_cards');
    if (from === VERN && s.turnStep !== undefined && cards.length) {
      const m = this.matters(s);
      const back = cards.filter(a => a.choice.cardInstanceIds.length === 1 && !m.has((findCardAnywhere(s, a.choice.cardInstanceIds[0]) as any)?.hostedOnId)).sort((a, b) => Number(name(findCardAnywhere(s, b.choice.cardInstanceIds[0])!) === CH) - Number(name(findCardAnywhere(s, a.choice.cardInstanceIds[0])!) === CH))[0];
      const no = cards.find(a => a.choice.cardInstanceIds.length === 0);
      if (back) { this.hit('vernTakes'); return back; }
      if (no) { this.hit('vernDeclines'); return no; }
      return null;
    }
    if (from === 'Overclock' && this.sim === null && !this.running) return null;
    if (from === 'Overclock' && this.running) return legal.find(a => a.choice.optionId === this.running) ?? null;
    if (!['Muse', SMC, 'Simulchip', name(s.runner.identity)].includes(from)) return null;
    const hosts = legal.filter(a => a.choice.kind === 'effect_choice' && Object.values(s.corp.servers).some(v => v.ice.some(i => i.instanceId === a.choice.optionId)));
    if (hosts.length) {
      const to = this.want?.ice ?? null;
      const a = to && hosts.find(x => x.choice.optionId === to);
      return a || null;
    }
    if (!cards.length) return null;
    const rigIds = new Set(rigOf(s).map(c => c.instanceId));
    const one = cards.filter(a => a.choice.cardInstanceIds.length === 1);
    if (one.length && one.every(a => rigIds.has(a.choice.cardInstanceIds[0]))) {
      for (const c of spare(s, this.matters(s))) { const a = one.find(x => x.choice.cardInstanceIds[0] === c.instanceId); if (a) return a; }
      return null;
    }
    const want = this.want ?? (s.activeRun ? null : this.piece(s));
    if (!want) return null;
    const away = new Set(spare(s, this.matters(s)).map(c => c.instanceId));
    const pick = one.filter(a => { const c = findCardAnywhere(s, a.choice.cardInstanceIds[0]); return c && name(c) === want.name && (a.choice.trashFirst ?? []).every((x: string) => away.has(x)); }).sort((a, b) => (a.choice.trashFirst?.length ?? 0) - (b.choice.trashFirst?.length ?? 0))[0];
    if (pick) { this.want = want; this.hit(`fetch:${want.name}`); return pick; }
    this.want = null;
    return null;
  }
  /** Down to the hand size: today's pick, but the pieces the plan holds go last. */
  private discard(s: GameState): GameAction | null {
    const a: any = this.held.chooseAction(s);
    const ids: string[] | undefined = a.cardInstanceIds ?? a.choice?.cardInstanceIds;
    if (this.sim || !ids) return a;
    const big = this.big(s), used = big ? this.check(s, big).used : new Set<string>();
    const keep = (c: any) => ['Umbrella', CH, SMC].includes(name(c)) || used.has(c.instanceId);
    const out = [...ids], grip = s.runner.grip as any[];
    for (let i = 0; i < out.length; i++) if (keep(grip.find(c => c.instanceId === out[i]))) { const o = grip.find(c => !out.includes(c.instanceId) && !keep(c)); if (o) out[i] = o.instanceId; }
    const b = a.choice ? { ...a, choice: { ...a.choice, cardInstanceIds: out } } : { ...a, cardInstanceIds: out };
    if (JSON.stringify(out) !== JSON.stringify(ids) && isLegalAction(s, b)) { this.hit('discardKept'); return b; }
    return a;
  }
  /** Rule 5: what a search card used outside a line takes. */
  private piece(s: GameState): { name: string; ice?: string } | null {
    const own = new Set([...rigOf(s), ...s.runner.grip].map(name));
    if (!own.has('Umbrella') && this.covered(s)) return { name: 'Umbrella' };
    const big = this.big(s);
    const live = (n: string) => rigOf(s).some(c => name(c) === n && power(c) > 0) || s.runner.grip.some(c => name(c) === n);
    const open = big ? [...iceIn(s, big)].reverse().map(c => read(s, c)).filter(i => i.seen && !this.answered(s, i)) : [];
    if (open.length && rigOf(s).some(c => name(c) === 'Umbrella')) {
      const i = open[0], zone = [...s.runner.stack, ...s.runner.heap].map(name);
      const t = i.strong || i.onlyBreaker ? undefined : i.gate ? TROJANS.find(x => x !== CH && zone.includes(x)) : zone.includes(CH) ? CH : undefined;
      if (t && !s.runner.grip.some(c => name(c) === t)) return { name: t, ice: i.c.instanceId };
    }
    for (const i of open) { if (i.barrier && !live('Propeller')) return { name: 'Propeller' }; if (i.sentry && !live('Revolver')) return { name: 'Revolver' }; }
    return !live('Propeller') ? { name: 'Propeller' } : !live('Revolver') ? { name: 'Revolver' } : null;
  }
}
/** Whether the script is on for this list: Umbrella and three or more trojans among the Runner's cards at the start. */
export const isUmbrellaList = (s: GameState): boolean => {
  const all = [...s.runner.stack, ...s.runner.grip].map(name);
  return all.includes('Umbrella') && all.filter(n => TROJANS.includes(n)).length >= 3;
};
export { executeAction };
