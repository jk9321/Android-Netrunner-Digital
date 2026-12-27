/**
 * R-502: what an Umbrella deck still lacks against the Corp's scoring server (rules: r-d/r502/rules-v2.md section 1). Measurement only, never merges.
 * Card facts and card texts, no titles. A known ice (rezzed or seen) is read by the engine's break plans on a rig with the piece on it;
 * any other ice is "facedown" and its card is never looked at.
 */
import { cardDef, hasKeyword, type CardInstance, type GameState } from '../../src/core';
import { memoryLimit } from '../../src/core/engine/cardEffects';
import { iceSubtypes, isIcebreaker } from '../../src/core/engine/ice';
import { breakPlans, planCost } from '../../src/ai/breakPlans';
import { CARDS } from '../../src/ai/cards';
import { startingCorpCards } from '../../src/ai/corp/deckPlan';
import { plannedSubroutines } from '../../src/ai/subroutineCosts';

const facts = (c: CardInstance) => CARDS[c.cardCode]?.runFacts;
const text = (c: CardInstance): string => cardDef(c).text ?? '';
const TYPES = ['barrier', 'code gate', 'sentry'];
export const power = (c: CardInstance): number => c.tokens?.power ?? 0;
export const cost = (c: CardInstance): number => cardDef(c).cost ?? 0;
export const memory = (c: CardInstance): number => cardDef(c).memory_cost ?? 0;
export const isProgram = (c: CardInstance): boolean => cardDef(c).type_code === 'program';
export const trojan = (c: CardInstance): boolean => hasKeyword(c, 'trojan');
/** Umbrella's kind: a breaker that works on ice hosting a trojan. */
export const engine = (c: CardInstance): boolean => facts(c)?.breaker?.worksOnIceHosting === 'trojan';
/** Propeller's and Revolver's kind: a breaker loaded with power counters it spends to boost or break. */
export const counterBreaker = (c: CardInstance): boolean => { const b = facts(c)?.breaker; return !!b && CARDS[c.cardCode]?.installLoads?.counter === 'power' && (b.boostPerCounter?.kind === 'power' || b.breakByCounter?.kind === 'power'); };
/** A trojan that gives its ice the types it lacks (Chromatophores). */
export const giver = (c: CardInstance): boolean => trojan(c) && /host ice gains[^.]*(barrier|code gate|sentry)/i.test(text(c).replace(/<[^>]+>/g, ''));
export const plain = (c: CardInstance): boolean => trojan(c) && !giver(c);
/** Installs a program from the hand during a run, once a turn (Arissana). */
export const inRunIdentity = (s: GameState): boolean => !!facts(s.runner.identity)?.installsInRun && !facts(s.runner.identity)?.keptInstall;
export const known = (c: CardInstance): boolean => !!(c.isRezzed || c.runnerKnows);
export const rig = (s: GameState): CardInstance[] => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
export const iceOf = (s: GameState, id: string): CardInstance[] => s.corp.servers[id]?.ice ?? [];
const purse = (c: CardInstance): number => c.tokens?.credit ?? 0;

type Zone = 'stack' | 'heap' | 'grip';
/** What a card searches, from its kept-install fact, else its text: the zones, and whether the program is installed. */
export function searches(c: CardInstance): { zones: Zone[]; fee: number; less: number; fits: (p: CardInstance) => boolean; kept: boolean } | undefined {
  const k = facts(c)?.keptInstall;
  if (k) return { zones: [k.from as Zone], fee: k.credits, less: k.less, fits: isProgram, kept: true };
  const t = text(c).replace(/<[^>]+>/g, ''), m = t.match(/search your ([^.]*?) for (?:1|an?) ([^.]*?)(program|icebreaker)/i);
  if (!m || cardDef(c).side_code !== 'runner') return undefined;
  const zones = (['stack', 'heap', 'grip'] as Zone[]).filter(z => m[1].toLowerCase().includes(z));
  const not = m[2].match(/non-(\w+)/)?.[1];
  return { zones, fee: 0, less: 0, kept: false, fits: p => isProgram(p) && (m[3] !== 'icebreaker' || isIcebreaker(p)) && (!not || !hasKeyword(p, not)) };
}
const pool = (s: GameState, by: CardInstance): CardInstance[] => { const f = searches(by); const seen = new Set<string>(); return f ? f.zones.flatMap(z => s.runner[z]).filter(p => p.instanceId !== by.instanceId && f.fits(p) && !seen.has(p.cardCode) && !!seen.add(p.cardCode)) : []; };
export const reaches = pool;

const loaded = (c: CardInstance, on?: string): CardInstance => { const l = CARDS[c.cardCode]?.installLoads; return { ...c, isRezzed: true, faceUp: true, tokens: l ? { [l.counter]: l.n } : {}, hostedOnId: on }; };
const RICH = 60;
/** The cheapest way past a known ice with exactly these programs down, or null: its credits and the counters it spends. */
function way(s: GameState, ice: CardInstance, programs: CardInstance[]): { credits: number; spends?: { id: string; n: number } } | null {
  const b: GameState = { ...s, runner: { ...s.runner, credits: RICH, rig: { ...s.runner.rig, programs } } };
  const subs = plannedSubroutines(b, ice).length;
  if (!subs) return { credits: 0 };
  let best: { credits: number; at: number; spends?: { id: string; n: number } } | null = null;
  for (const { plan, spends } of breakPlans(b, ice, subs, { nextRun: true })) {
    if (spends.gripCards || spends.trashesBreaker) continue;
    const at = planCost(plan);
    if (!best || at < best.at) best = { credits: plan.credits, at, spends: spends.counters && { id: spends.counters.cardId, n: spends.counters.n } };
  }
  return best;
}
/** The way past with these programs, `placed` a found one: loaded, and on the ice when it is a trojan. */
export const wayWith = (s: GameState, ice: CardInstance, programs: CardInstance[], placed?: CardInstance) => way(s, ice, programs.map(c => (s.runner.rig.programs.includes(c) ? c : loaded(c, trojan(c) && c === placed ? ice.instanceId : undefined))));
/** Whether an ice the Runner knows can end the run, trash programs or do damage by a subroutine: it needs an answer. */
export const stops = (ice: CardInstance): boolean => /\[subroutine\][^[]*(end the run|trash 1 installed program|(net|meat|core) damage)/i.test(text(ice).replace(/<[^>]+>/g, '').replace(/\[credits?\]|\[click\]|\[trash\]/g, ''));

export interface Answer { ice: string; known: boolean; how: 'open' | 'rig' | 'hosted' | 'hand' | 'kept' | 'identity' | 'ahead' | 'none'; cards: string[]; weak?: boolean; credits: number }
export interface List {
  big: string;
  answers: Answer[];
  /** A trojan is the answer somewhere. */
  wantsEngine: boolean;
  engineDown: boolean;
  engineInHand?: string;
  /** First missing thing first. */
  missing: ({ what: 'engine' } | { what: 'ice'; ice: string })[];
  /** Cards the list counts on: where a hand trojan goes (null: kept in hand). */
  listed: Map<string, string | null>;
  credits: number;
  clicks: number;
  facedown: number;
}

/** The iced remote with the most ice; a tie: the one with an unrezzed card in it, then the newest. */
export function bigServer(s: GameState): string | null {
  const num = (id: string) => Number(id.split('-')[1] ?? 0);
  return Object.values(s.corp.servers).filter(v => v.isRemote && v.ice.length).sort((a, b) => b.ice.length - a.ice.length || Number(b.root.some(c => !c.isRezzed)) - Number(a.root.some(c => !c.isRezzed)) || num(b.id) - num(a.id))[0]?.id ?? null;
}

/** `spent`: the identity's install is used this turn. */
export function readList(s: GameState, big: string, spent = false): List {
  const down = s.runner.rig.programs, grip = s.runner.grip.filter(isProgram);
  const used = new Set<string>(), left = new Map<string, number>(down.map(c => [c.instanceId, power(c)]));
  const live = (extra: CardInstance[] = [], without?: (c: CardInstance) => boolean): CardInstance[] => [...down.filter(c => !without?.(c)).map(c => (counterBreaker(c) ? { ...c, tokens: { ...c.tokens, power: left.get(c.instanceId) ?? 0 } } : c)), ...extra];
  const everywhere = [...down, ...s.runner.grip, ...s.runner.stack, ...s.runner.heap];
  const umbrella = everywhere.find(engine), engineDown = down.some(engine), inHand = grip.find(engine);
  const asDown = umbrella && !engineDown ? [loaded(umbrella)] : [];
  const o: List = { big, answers: [], wantsEngine: false, engineDown, engineInHand: inHand?.instanceId, missing: [], listed: new Map(), credits: 0, clicks: 1, facedown: 0 };
  const kept = [...rig(s), ...s.runner.grip].filter(c => searches(c)?.kept);
  let identity = inRunIdentity(s) && !spent;
  const spend = (w: { spends?: { id: string; n: number } }) => { if (w.spends && left.has(w.spends.id)) left.set(w.spends.id, left.get(w.spends.id)! - w.spends.n); };
  const push = (a: Answer) => { o.answers.push(a); o.credits += a.credits; };
  const free = (f: (c: CardInstance) => boolean) => grip.filter(c => f(c) && !used.has(c.instanceId)).sort((a, b) => cost(a) - cost(b) || a.instanceId.localeCompare(b.instanceId));
  // The known ice first, so a sure answer isn't used up on a facedown one while a known one stays open
  const inward = [...iceOf(s, big)].reverse();
  for (const ice of [...inward.filter(known), ...inward.filter(c => !known(c))]) {
    const id = ice.instanceId, on = down.filter(c => c.hostedOnId === id);
    if (!known(ice)) {
      o.facedown++;
      // Named amounts: 2 credits for the engine's break, 1 for the piece
      if (on.some(giver)) { o.wantsEngine = true; push({ ice: id, known: false, how: 'hosted', cards: on.filter(giver).map(c => c.instanceId), credits: 2 }); on.forEach(c => o.listed.set(c.instanceId, id)); continue; }
      const c = free(giver)[0];
      if (identity && c) { identity = false; used.add(c.instanceId); o.wantsEngine = true; o.listed.set(c.instanceId, null); push({ ice: id, known: false, how: 'identity', cards: [c.instanceId], credits: 2 + cost(c) }); continue; }
      const k = kept.find(x => !used.has(x.instanceId) && pool(s, x).some(giver));
      if (k) { used.add(k.instanceId); o.listed.set(k.instanceId, null); o.wantsEngine = true; const f = searches(k)!, g = pool(s, k).find(giver)!; const hand = s.runner.grip.includes(k); if (hand) o.clicks++; push({ ice: id, known: false, how: 'kept', cards: [k.instanceId], credits: 2 + f.fee + Math.max(0, cost(g) - f.less) + (hand ? cost(k) : 0) }); continue; }
      if (c) { used.add(c.instanceId); o.wantsEngine = true; o.listed.set(c.instanceId, id); o.clicks++; push({ ice: id, known: false, how: 'ahead', cards: [c.instanceId], credits: 2 + cost(c) }); continue; }
      const p = identity ? free(plain)[0] : undefined;
      if (p) { identity = false; used.add(p.instanceId); o.wantsEngine = true; o.listed.set(p.instanceId, null); push({ ice: id, known: false, how: 'identity', cards: [p.instanceId], weak: true, credits: 2 + cost(p) }); continue; }
      push({ ice: id, known: false, how: 'none', cards: [], credits: 3 });
      continue;
    }
    if (!stops(ice)) { push({ ice: id, known: true, how: 'open', cards: [], credits: 0 }); continue; }
    // What is down now, the engine included when it is
    const now = way(s, ice, live());
    if (now) { spend(now); on.filter(trojan).forEach(c => o.listed.set(c.instanceId, id)); if (now.spends) o.listed.set(now.spends.id, null); if (engineDown && on.some(trojan)) o.wantsEngine = true; push({ ice: id, known: true, how: 'rig', cards: on.map(c => c.instanceId), credits: now.credits }); continue; }
    // A trojan already on it, with the engine still to come
    const soon = on.some(trojan) && asDown.length ? way(s, ice, live(asDown)) : null;
    // A trojan from hand: with what is down, then with the engine to come. Plain ones first
    const hand = [...free(plain), ...free(giver)];
    let placed: { c: CardInstance; w: NonNullable<ReturnType<typeof way>>; eng: boolean } | undefined;
    for (const eng of asDown.length ? [false, true] : [engineDown]) { for (const c of hand) { const w = way(s, ice, live([loaded(c, id), ...(eng && asDown.length ? asDown : [])])); if (w) { placed = { c, w, eng: eng || (engineDown && !w.spends) }; break; } } if (placed || (!eng && soon)) break; }
    if (placed && !(placed.eng && soon)) { const { c, w } = placed; used.add(c.instanceId); spend(w); if (w.spends) o.listed.set(w.spends.id, null); if (placed.eng) o.wantsEngine = true; o.listed.set(c.instanceId, id); o.clicks++; push({ ice: id, known: true, how: 'hand', cards: [c.instanceId], credits: cost(c) + w.credits }); continue; }
    if (soon) { o.wantsEngine = true; on.filter(trojan).forEach(c => o.listed.set(c.instanceId, id)); push({ ice: id, known: true, how: 'hosted', cards: on.filter(trojan).map(c => c.instanceId), credits: soon.credits }); continue; }
    const b = grip.filter(c => isIcebreaker(c) && !engine(c) && !trojan(c) && !used.has(c.instanceId)).map(c => ({ c, w: way(s, ice, live([loaded(c)])) })).find(x => x.w);
    if (b) { used.add(b.c.instanceId); o.listed.set(b.c.instanceId, null); o.clicks++; push({ ice: id, known: true, how: 'hand', cards: [b.c.instanceId], credits: cost(b.c) + b.w!.credits }); continue; }
    let k: { by: CardInstance; p: CardInstance; w: NonNullable<ReturnType<typeof way>> } | undefined;
    for (const by of kept.filter(x => !used.has(x.instanceId))) for (const p of pool(s, by)) { if (!trojan(p) && !isIcebreaker(p)) continue; const w = way(s, ice, live([loaded(p, trojan(p) ? id : undefined), ...(trojan(p) ? asDown : [])], c => c === by)); if (w && (!k || cost(p) + w.credits < cost(k.p) + k.w.credits)) k = { by, p, w }; }
    if (k) { used.add(k.by.instanceId); o.listed.set(k.by.instanceId, null); if (trojan(k.p) && !k.w.spends) o.wantsEngine = true; const f = searches(k.by)!, inGrip = s.runner.grip.includes(k.by); if (inGrip) o.clicks++; push({ ice: id, known: true, how: 'kept', cards: [k.by.instanceId], credits: f.fee + Math.max(0, cost(k.p) - f.less) + k.w.credits + (inGrip ? cost(k.by) : 0) }); continue; }
    push({ ice: id, known: true, how: 'none', cards: [], credits: 3 });
  }
  // An ice nothing answers: what it lacks is a trojan with the engine, once a trojan is at hand
  if (o.answers.some(a => a.how === 'none') && [...down, ...grip].some(trojan)) o.wantsEngine = true;
  // The engine is asked for before a missing answer
  if (o.wantsEngine && !engineDown && umbrella) { o.credits += cost(umbrella); o.clicks++; if (inHand) o.listed.set(inHand.instanceId, null); else o.missing.push({ what: 'engine' }); }
  for (const a of o.answers) if (a.how === 'none' || a.weak) o.missing.push({ what: 'ice', ice: a.ice });
  if (engineDown) for (const c of down.filter(engine)) o.listed.set(c.instanceId, null);
  return o;
}
/** What the Runner could pay with this turn: credits, a click's credit for each spare click, hosted credits for installs, a run event's credits. */
export function funds(s: GameState, o: List): number {
  const installs = o.answers.reduce((n, a) => n + (['hand', 'ahead', 'identity'].includes(a.how) ? 1 : 0), 0) + (o.wantsEngine && !o.engineDown ? 3 : 0);
  const onInstalls = Math.min(installs, rig(s).filter(c => /spend hosted credits to install/i.test(text(c))).reduce((n, c) => n + purse(c), 0));
  const event = Math.max(0, ...s.runner.grip.filter(c => cardDef(c).type_code === 'event').map(c => Number(text(c).replace(/<[^>]+>/g, '').match(/Place (\d+)\[credits?\] on this event, then run any server/i)?.[1] ?? 0) - cost(c)));
  return s.runner.credits + onInstalls + event;
}
/** Every piece there and paid for this turn, a weak answer not counted. */
export const complete = (s: GameState, o: List): boolean => !o.missing.length && o.clicks <= s.runner.clicks && funds(s, o) + Math.max(0, s.runner.clicks - o.clicks) >= o.credits;
/** 8 or more cards of the Corp's starting list do 2 or more damage in one go. */
export const damageList = (s: GameState): boolean => startingCorpCards(s).filter(c => (CARDS[c.cardCode]?.damageAtOnce ?? 0) >= 2).length >= 8;
export const isDeck = (s: GameState): boolean => { const all = [...s.runner.grip, ...s.runner.stack, ...s.runner.heap, ...s.runner.rig.programs]; return all.some(engine) && all.filter(c => isProgram(c) && trojan(c)).length >= 3; };
export const freeMemory = (s: GameState): number => memoryLimit(s) - s.runner.memoryUnitsUsed;
export { TYPES, iceSubtypes };
