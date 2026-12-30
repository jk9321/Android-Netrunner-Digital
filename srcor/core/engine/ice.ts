import { CardInstance } from '../types/card';
import { GameState } from '../types/state';
import type { ChoiceOption } from '../types/prompts';
import { cardDef, hasKeyword } from '../cards';
import { getCardScript } from '../scripts';
import { BreakerScript, IceScript, IceSubtype, Subroutine } from '../scripts/types';
import { addLog } from './log';
import { endRun } from './runEnd';
import { eachActiveCard, fireTrigger } from './triggers';
import { findCardAnywhere, findInstalledCorpCard, iceAtPosition } from './helpers';
import { newRunState } from './actions/run';
import { bumpRunFlag, cannotBreakKey, clearRunFlag, EncounterFlag, encounterFlag, encounterGainedSubtypes, RunFlag, runFlagOf, turnStrengthKey } from './flags';
import { dealDamage } from './damage';
import { activeIceScript, iceHushed } from './lostAbilities';
import { emitSignal, resolveFrom, withSource } from './signals';

export function iceScript(ice: CardInstance): IceScript | undefined {
  return getCardScript(ice.cardCode)?.ice;
}

export function breakerScript(card: CardInstance): BreakerScript | undefined {
  return getCardScript(card.cardCode)?.breaker;
}

/**
 * The ice's subtypes: with `state`, every one it has now, those the Runner's programs give it among them (a hosted
 * Chromatophores, Pelangi for the encounter); without, only those it has by itself, printed or chosen as it was rezzed.
 */
export function iceSubtypes(ice: CardInstance, state?: GameState): IceSubtype[] {
  const granted: string[] = state
    ? state.runner.rig.programs.filter(p => p.hostedOnId === ice.instanceId).flatMap(p => getCardScript(p.cardCode)?.grantsIceSubtypes ?? [])
    : [];
  // Subtypes chosen as it was rezzed, while it stays rezzed (Lycian Multi-Munition)
  if (ice.isRezzed && ice.chosenSubtypes) granted.push(...ice.chosenSubtypes);
  // Subtypes it gained for the encounter in progress (Pelangi)
  const encounter = state?.activeRun?.encounter;
  if (encounter?.iceId === ice.instanceId) granted.push(...encounterGainedSubtypes(encounter));
  return (['barrier', 'code gate', 'sentry'] as const).filter(t => hasKeyword(ice, t) || granted.includes(t));
}

/** The cost of one use of a breaker's strength ability (Sang Kancil's depends on the run). */
export function boostCostOf(state: GameState, breaker: CardInstance): number {
  const cost = breakerScript(breaker)?.boostCost ?? 0;
  return typeof cost === 'function' ? cost(state, breaker) : cost;
}

/**
 * The credits one break use pays for `subCount` subroutines: the printed breakCost, or the script's cheaper second
 * ability where it is usable now and covers that many (altBreak: Euler's 0 the turn it is installed, Odore's 0 with 3
 * virtual resources). The engine charges this and the UI shows it.
 */
export function breakUseCost(state: GameState, breaker: CardInstance, subCount: number): number {
  const script = breakerScript(breaker);
  if (!script) return Infinity;
  const alt = script.altBreak?.(state, breaker);
  const printed = script.breakCost(state, breaker);
  return alt && subCount <= alt.max ? Math.min(alt.cost, printed) : printed;
}

function isFracter(card: CardInstance): boolean {
  return hasKeyword(card, 'fracter');
}

/**
 * Can a subroutine on this ice be broken by this breaker (null: by a card
 * ability that is not an icebreaker's, like Botulus)? Semak-samun only allows fracters.
 */
export function canBreakSubroutinesWith(ice: CardInstance, breaker: CardInstance | null): boolean {
  if (!iceScript(ice)?.fracterOnly) return true;
  return breaker !== null && isFracter(breaker);
}

/**
 * Why `breaker` (null: a card ability that is not an icebreaker's) can't break subroutines on this ice now, or null:
 * the ice's own limit while it still has it (Semak-samun: fracters only; lost under Hush, rules 9.1.9a), or the
 * breaker's abilities were stopped for the run (Hafrún, RunFlag.cannotBreakPrefix), or an active Corp card lets only
 * icebreakers break (NEXT Activation Command).
 */
export function breakBlocker(state: GameState, ice: CardInstance, breaker: CardInstance | null): string | null {
  if (activeIceScript(state, ice)?.fracterOnly && !(breaker && isFracter(breaker))) return `Only a fracter can break ${cardDef(ice).title}`;
  if (breaker && runFlagOf(state.activeRun, cannotBreakKey(breaker.instanceId))) return `${cardDef(breaker).title} cannot break subroutines for the rest of this run`;
  if (breaker) {
    let locked: string | null = null;
    eachActiveCard(state, 'corp', c => {
      if (!locked && getCardScript(c.cardCode)?.modifiers?.unbreakableByRunnerCards?.(state, c, ice)) locked = cardDef(c).title;
    });
    if (locked) return `Runner card abilities cannot break subroutines on ${cardDef(ice).title} (${locked})`;
  }
  return !breaker || !isIcebreaker(breaker) ? onlyIcebreakersBlocker(state) : null;
}

/** Why a non-icebreaker (a card ability, or the ice's own break ability) cannot break subroutines now (NEXT Activation Command), or null. */
export function onlyIcebreakersBlocker(state: GameState): string | null {
  let only: string | null = null;
  eachActiveCard(state, 'corp', c => {
    if (!only && getCardScript(c.cardCode)?.modifiers?.onlyIcebreakersBreak) only = cardDef(c).title;
  });
  return only ? `Only icebreakers can break subroutines (${only})` : null;
}

/**
 * The subroutines of `ice` (of `candidates`, by index; default every one) that `breaker` (null: a card ability that is not
 * an icebreaker's: Botulus, Poison Vial) may break together in an encounter with it during this run, taken greedily in
 * printed order: none while breakBlocker stops the card (Hafrún's run flag, Semak-samun's fracters); else what the ice's
 * breakRestriction allows of that encounter, the indices already broken left out. The encounter with this ice under way
 * is asked as it stands; else an encounter that begins now with nothing broken (rules 6.9.3: each encounter is new), so a
 * run flag set as the ice was rezzed (Unsmiling Tsarevna's: "during each encounter with this ice for the remainder of that
 * run") reads ahead of the encounter, and an encounter's own flag (Anvil's, set as it is encountered) does not. With no
 * run under way, a run just initiated on the ice's server (newRunState) with that fresh encounter: the printed "during each
 * encounter" limits hold for every encounter, the first included (6.9.3a, 9.8.4a; Afshar on HQ, Akhet at 3 counters,
 * Hammer), and a run's own flags are none yet. An ice on no server: every subroutine.
 * breakRestriction answers only inside an encounter; the AI reads this ahead of one (its break plans, rules 1.2.2). The
 * run and encounter asked on are an overlay on a copy of the state: the state is never written.
 */
export function breakableTogether(state: GameState, ice: CardInstance, breaker: CardInstance | null, candidates?: number[]): number[] {
  if (breakBlocker(state, ice, breaker)) return [];
  const run = state.activeRun;
  const live = run?.encounter?.iceId === ice.instanceId;
  const subs = live ? run!.encounter!.broken.length : iceSubroutines(state, ice).length;
  const list = candidates ?? Array.from({ length: subs }, (_, i) => i);
  const restrict = activeIceScript(state, ice)?.breakRestriction;
  if (!restrict) return live ? list.filter(i => !run!.encounter!.broken[i]) : list;
  const server = run ? null : findInstalledCorpCard(state, ice.instanceId)?.server.id;
  if (!run && !server) return list;
  const base = run ?? newRunState(server!);
  const asked: GameState = live
    ? state
    : { ...state, activeRun: { ...base, encounter: { iceId: ice.instanceId, broken: Array.from({ length: subs }, () => false), boosts: {}, resolvingIndex: null, iceStrengthModifier: 0 } } };
  const broken = asked.activeRun!.encounter!.broken;
  const chosen: number[] = [];
  for (const i of list) if (!broken[i] && !restrict(asked, ice, breaker, [...chosen, i])) chosen.push(i);
  return chosen;
}

export function isBioroid(ice: CardInstance): boolean {
  return hasKeyword(ice, 'bioroid');
}

export function isIcebreaker(card: CardInstance): boolean {
  return hasKeyword(card, 'icebreaker');
}

export function installedIcebreakers(state: GameState): CardInstance[] {
  return state.runner.rig.programs.filter(isIcebreaker);
}

/**
 * The ice's current strength. It can be negative (rules 1.1.3: The Tungsten
 * Tailor cares about ice "with 0 or less strength").
 */
export function iceStrength(state: GameState, ice: CardInstance): number {
  const run = state.activeRun;
  const encounterMod = run?.encounter?.iceId === ice.instanceId ? run.encounter.iceStrengthModifier : 0;
  let fromCards = 0;
  eachActiveCard(state, undefined, c => {
    fromCards += getCardScript(c.cardCode)?.modifiers?.iceStrength?.(state, c, ice) ?? 0;
  });
  const forRun = run?.iceRunStrength?.[ice.instanceId] ?? 0;
  return (cardDef(ice).strength ?? 0) + (activeIceScript(state, ice)?.strengthModifier?.(state, ice) ?? 0) + encounterMod + fromCards + runFlagOf(run, RunFlag.iceStrengthBonus) + forRun;
}

/**
 * The subroutines on the ice in this encounter, in order: ones it gained for
 * the encounter (Stick and Poke, rules 9.8.3a), then its printed ones.
 * Outside an encounter with it, just the printed ones.
 */
/** Most sets of subroutines one break choice lists before copies of the same subroutine are listed by count. */
export const SUBROUTINE_SET_LIMIT = 256;

/**
 * The sets of `min` to `max` of `indices` (subroutines of the encountered ice) a break choice offers, by size: every
 * one while there are at most SUBROUTINE_SET_LIMIT. Past that (Starlit Knight's X gained "End the run." at X tags,
 * rules 9.8.3: 2^n sets) copies of the same subroutine are interchangeable, so each count of each is listed once,
 * lowest indices first.
 */
export function subroutineSets(state: GameState, indices: number[], min: number, max: number): number[][] {
  const n = indices.length;
  const hi = Math.min(max, n);
  let total = 0;
  for (let j = 1, c = 1; j <= hi && total <= SUBROUTINE_SET_LIMIT; j++) {
    c = (c * (n - j + 1)) / j;
    if (j >= min) total += c;
  }
  if (total <= SUBROUTINE_SET_LIMIT) {
    const out: number[][] = [];
    const pick = (from: number, size: number, chosen: number[]) => {
      if (chosen.length === size) return void out.push(chosen);
      for (let i = from; i <= n - (size - chosen.length); i++) pick(i + 1, size, [...chosen, indices[i]]);
    };
    for (let size = Math.max(1, min); size <= hi; size++) pick(0, size, []);
    return out;
  }
  const ice = encounteredIce(state);
  const subs = ice ? iceSubroutines(state, ice) : [];
  const kinds = new Map<unknown, number[]>();
  for (const i of indices) kinds.set(subs[i] ?? i, [...(kinds.get(subs[i] ?? i) ?? []), i]);
  const groups = [...kinds.values()];
  const out: number[][] = [];
  const pick = (g: number, chosen: number[]) => {
    if (out.length >= SUBROUTINE_SET_LIMIT * 16) return;
    if (g === groups.length) return void (chosen.length >= Math.max(1, min) && out.push([...chosen].sort((a, b) => a - b)));
    for (let k = 0; k <= groups[g].length && chosen.length + k <= hi; k++) pick(g + 1, [...chosen, ...groups[g].slice(0, k)]);
  };
  pick(0, []);
  return out.sort((a, b) => a.length - b.length);
}

export function iceSubroutines(state: GameState, ice: CardInstance): Subroutine[] {
  const own = ownGains(state, ice);
  const printed = own.before.length || own.after.length ? [...own.before, ...(iceScript(ice)?.subroutines ?? []), ...own.after] : iceScript(ice)?.subroutines ?? [];
  const grantedSub = (g: { cardCode: string; index: number }) => getCardScript(g.cardCode)?.grantedSubroutines?.[g.index] ?? [];
  // Gained for the rest of the run, after its other subroutines (Starlit Knight, Thunderbolt Armaments)
  const after = (state.activeRun?.iceGains?.[ice.instanceId] ?? []).flatMap(grantedSub);
  const encounter = state.activeRun?.encounter;
  if (encounter?.iceId !== ice.instanceId || !encounter.grantedSubs?.length) return after.length ? [...printed, ...after] : printed;
  const granted = encounter.grantedSubs.flatMap(grantedSub);
  return [...granted, ...printed, ...after];
}

/** The subroutines the ice gains from its own constant ability now (IceScript.ownGains), before and after its printed ones. */
function ownGains(state: GameState, ice: CardInstance): { before: Subroutine[]; after: Subroutine[] } {
  const gain = activeIceScript(state, ice)?.ownGains?.(state, ice);
  const subs = gain && gain.count > 0 ? Array<Subroutine>(gain.count).fill(gain.subroutine) : [];
  return gain?.before ? { before: subs, after: [] } : { before: [], after: subs };
}

/** How many subroutines at the start of the list come before its printed ones: gained for this encounter, then its own gains placed before them. */
export function grantedBefore(state: GameState, ice: CardInstance): number {
  const encounter = state.activeRun?.encounter;
  const forEncounter = encounter?.iceId === ice.instanceId ? encounter.grantedSubs?.length ?? 0 : 0;
  return forEncounter + ownGains(state, ice).before.length;
}

/**
 * The ice gains `count` copies of a subroutine for the rest of the run, after
 * its other subroutines (Starlit Knight, Thunderbolt Armaments; rules 9.8.3e).
 * They start unbroken if it is being encountered.
 */
export function grantRunSubroutines(state: GameState, ice: CardInstance, cardCode: string, index: number, count = 1): void {
  const run = state.activeRun;
  if (!run || count <= 0 || iceHushed(state, ice)) return; // Hush: the ice cannot gain abilities (rules 9.1.9)
  run.iceGains ??= {};
  const list = (run.iceGains[ice.instanceId] ??= []);
  for (let i = 0; i < count; i++) list.push({ cardCode, index });
  if (run.encounter?.iceId === ice.instanceId) for (let i = 0; i < count; i++) run.encounter.broken.push(false);
}

/**
 * The ice gains a subroutine for this encounter, before its other subroutines
 * (rules 9.8.3a: the most recently added first). It starts unbroken.
 */
export function grantSubroutine(state: GameState, cardCode: string, index: number): void {
  const encounter = state.activeRun?.encounter;
  if (!encounter) return;
  const ice = encounteredIce(state);
  if (ice && iceHushed(state, ice)) return; // Hush: the ice cannot gain abilities (rules 9.1.9)
  encounter.grantedSubs = [{ cardCode, index }, ...(encounter.grantedSubs ?? [])];
  encounter.broken = [false, ...encounter.broken];
  if (encounter.resolvingIndex !== null) encounter.resolvingIndex += 1;
}

/**
 * Marks subroutines of the encountered ice broken (by `breaker`, or by an
 * ability that isn't an icebreaker's) and, the first time all of them are
 * broken this encounter, the Runner fully breaks the ice (rules 6.5.7a).
 */
export function markSubroutinesBroken(state: GameState, indices: number[], breaker: CardInstance | null): void {
  const encounter = state.activeRun?.encounter;
  const ice = encounteredIce(state);
  if (!encounter || !ice) return;
  encounter.brokenBy ??= {};
  for (const i of indices) {
    encounter.broken[i] = true;
    encounter.brokenBy[i] = breaker?.instanceId ?? 'other';
  }
  bumpRunFlag(state, RunFlag.subsBroken, indices.length);
  fireTrigger(state, { type: 'subroutines_broken', ice, breaker, count: indices.length, indices });
  if (!encounter.fullyBroken && state.activeRun?.encounter === encounter && encounter.broken.every(Boolean)) {
    encounter.fullyBroken = true;
    fireTrigger(state, { type: 'ice_fully_broken', ice });
  }
}

/** Current breaker strength, including boosts for the encounter in progress. */
export function breakerStrength(state: GameState, breaker: CardInstance): number {
  let fromCards = 0;
  eachActiveCard(state, undefined, c => {
    fromCards += getCardScript(c.cardCode)?.modifiers?.breakerStrength?.(state, c, breaker) ?? 0;
  });
  const base = (cardDef(breaker).strength ?? 0) + (breakerScript(breaker)?.strengthModifier?.(state, breaker) ?? 0) + fromCards;
  // Hosted hardware (GAMEDRAGON™ Pro) can change strength too
  const hosted = state.runner.rig.hardware
    .filter(h => h.hostedOnId === breaker.instanceId)
    .reduce((n, h) => n + (getCardScript(h.cardCode)?.modifiers?.hostStrength ?? 0), 0);
  const run = state.activeRun;
  // Strength for the remainder of the turn (Gauss, Cybertrooper Talut)
  const forTurn = state.turnFlags[turnStrengthKey(breaker.instanceId)] ?? 0;
  return base + hosted + forTurn + (run?.encounter?.boosts[breaker.instanceId] ?? 0) + (run?.runBoosts?.[breaker.instanceId] ?? 0);
}

/**
 * Adds strength to an icebreaker for this encounter, or for the rest of the
 * run if it hosts a card that says so (GAMEDRAGON™ Pro).
 */
export function addBreakerStrength(state: GameState, breaker: CardInstance, amount: number): void {
  const run = state.activeRun;
  if (!run) return;
  const forRun = state.runner.rig.hardware.some(
    h => h.hostedOnId === breaker.instanceId && getCardScript(h.cardCode)?.modifiers?.boostsLastForRun
  );
  if (forRun) run.runBoosts[breaker.instanceId] = (run.runBoosts[breaker.instanceId] ?? 0) + amount;
  else if (run.encounter) run.encounter.boosts[breaker.instanceId] = (run.encounter.boosts[breaker.instanceId] ?? 0) + amount;
}

/** The ice being encountered, if any. */
export function encounteredIce(state: GameState): CardInstance | undefined {
  const run = state.activeRun;
  if (!run?.encounter) return undefined;
  const id = run.encounter.iceId;
  // An encounter another effect began (Konjin, Ganked!) can be with ice anywhere
  if (run.encounterStack?.length) return Object.values(state.corp.servers).flatMap(s => s.ice).find(c => c.instanceId === id);
  if (run.icePosition === null) return undefined;
  return state.corp.servers[run.server].ice.find(c => c.instanceId === id);
}

/**
 * "The Runner encounters that ice" (Konjin, Ganked!): an encounter with a piece of ice not at the Runner's position.
 * When it ends, the Runner finishes what was interrupted: the encounter in progress, or accessing cards (rules 6.9.3).
 */
export function encounterOtherIce(state: GameState, ice: CardInstance): void {
  const run = state.activeRun;
  if (!run || !ice.isRezzed) return;
  (run.encounterStack ??= []).push({ encounter: run.encounter, phase: run.phase });
  beginEncounter(state, ice);
}

/** Picks up the access an encounter with other ice interrupted (set by engine/actions/run.ts, which this file can't import). */
export const resumeAccessAfterEncounter: { resume?: (state: GameState) => void } = {};

/** An encounter encounterOtherIce() began ends: the run goes back to what it interrupted. */
function endOtherEncounter(state: GameState): void {
  const run = state.activeRun!;
  const ice = encounteredIce(state);
  const back = run.encounterStack!.pop()!;
  if (run.encounterStack!.length === 0) delete run.encounterStack;
  run.encounter = back.encounter;
  run.phase = back.phase;
  if (ice) {
    addLog(state, 'runner', `The encounter with ${cardDef(ice).title} ends.`, ice.cardCode);
    endEncounter(state, ice);
  }
  if (state.activeRun === run && !state.winner && run.phase === 'access' && state.pendingPrompts.length === 0) resumeAccessAfterEncounter.resume?.(state);
}

/** Starts an encounter with the approached (rezzed) ice and fires "when encountered" effects. */
export function beginEncounter(state: GameState, ice: CardInstance): void {
  const run = state.activeRun!;
  run.encounter = null;
  const subs = iceSubroutines(state, ice);
  run.phase = 'encounter_ice';
  bumpRunFlag(state, RunFlag.encounters);
  run.encounter = {
    iceId: ice.instanceId,
    broken: subs.map(() => false),
    boosts: {},
    resolvingIndex: null,
    iceStrengthModifier: 0,
    onEncounterPending: true,
  };
  addLog(state, 'system', `Runner encounters ${cardDef(ice).title} (strength ${iceStrength(state, ice)}).`);
  // The Runner is the active player, so their "when you encounter" abilities resolve first (Fransofia Ward)
  fireTrigger(state, { type: 'encounter_ice', ice });
  resumeOnEncounter(state);
}

/** Resolves the encountered ice's own "when encountered" ability once nothing else is pending. */
export function resumeOnEncounter(state: GameState): void {
  const encounter = state.activeRun?.encounter;
  if (!encounter?.onEncounterPending || state.pendingPrompts.length > 0 || state.winner) return;
  encounter.onEncounterPending = false;
  const ice = encounteredIce(state);
  if (ice) resolveFrom(state, ice, () => activeIceScript(state, ice)?.onEncounter?.({ state, card: ice, side: 'corp' }));
}

/** Bypass the encountered ice: pass it with no subroutines or further "when encountered" abilities. */
export function bypassIce(state: GameState): void {
  const ice = encounteredIce(state);
  if (!ice) return;
  addLog(state, 'runner', `Runner bypassed ${cardDef(ice).title}.`);
  activeIceScript(state, ice)?.onBypassed?.({ state, card: ice, side: 'corp' });
  if (!state.activeRun || state.winner) return;
  fireTrigger(state, { type: 'ice_bypassed', ice });
  if (!state.activeRun || state.winner) return;
  passIce(state);
}

/**
 * The Runner is done breaking: resolve unbroken subroutines in order. A
 * subroutine may queue a prompt; resolution then pauses and resumes from
 * resumeEncounter() once the prompt is answered.
 */
export function startSubroutineResolution(state: GameState): void {
  state.activeRun!.encounter!.resolvingIndex = 0;
  continueSubroutines(state);
}

/** Called after any prompt is answered, to pick up a paused encounter. */
export function resumeEncounter(state: GameState): void {
  if (state.pendingPrompts.length > 0 || state.winner) return;
  if (state.activeRun?.encounter?.resolvingIndex != null) continueSubroutines(state);
}

/**
 * The Corp resolves `sub` of `ice`: during the encounter (continueSubroutines) or from another card (ZATO City Grid,
 * Nanisivik Grid, which name `source`). It counts as a subroutine resolving during the run, and during Tsakhia
 * "Bankhar" Gantulga's encounter it is replaced by "Do 1 net damage." while still counting as this ice's (rules 9.8.9).
 */
export function resolveSubroutine(state: GameState, ice: CardInstance, sub: Subroutine, source?: string): void {
  bumpRunFlag(state, RunFlag.subroutineResolved);
  if (encounterFlag(state.activeRun?.encounter, EncounterFlag.subroutinesAsNetDamage) > 0) {
    addLog(state, 'corp', `${cardDef(ice).title} subroutine resolves as "Do 1 net damage." instead (Tsakhia "Bankhar" Gantulga).`);
    emitSignal(state, { type: 'sub_fired', iceId: ice.instanceId, label: 'Do 1 net damage.' });
    dealDamage(state, 'net', 1, true, { source: ice });
    return;
  }
  addLog(state, 'corp', source ? `${source} resolves ${cardDef(ice).title}'s subroutine: ${sub.label}` : `${cardDef(ice).title} subroutine fires: ${sub.label}`);
  emitSignal(state, { type: 'sub_fired', iceId: ice.instanceId, label: sub.label });
  withSource(ice, () => sub.resolve({ state, card: ice, side: 'corp' }));
}

function continueSubroutines(state: GameState): void {
  while (true) {
    const run = state.activeRun;
    const encounter = run?.encounter;
    if (!run || !encounter || encounter.resolvingIndex === null) return; // run ended
    const ice = encounteredIce(state);
    const subs = ice ? iceSubroutines(state, ice) : [];
    const i = encounter.resolvingIndex;
    if (!ice || i >= subs.length) break;
    encounter.resolvingIndex = i + 1;
    if (encounter.broken[i]) continue;
    resolveSubroutine(state, ice, subs[i]);
    if (state.winner) return;
    if (state.pendingPrompts.length > 0) return; // resumes after the answer
  }
  passIce(state);
}

/**
 * Finishes the encounter (or the approach of unrezzed ice): the Runner passes
 * the ice and the run moves to the Movement Phase, where they may jack out
 * before going on (rules 6.9.4a-c).
 */
export function passIce(state: GameState): void {
  const run = state.activeRun;
  if (!run) return;
  if (run.encounterStack?.length) return endOtherEncounter(state);
  const encounter = run.encounter;
  const server = state.corp.servers[run.server];
  // An uninstalled ice is not passed: the Runner passes its position (rules 8.5.10). Nor is ice that took the
  // encountered ice's place during the encounter (Project Yagi-Uda; rules 6.2.7c, the 6.2.7e example)
  const atPosition = iceAtPosition(state);
  const ice = atPosition && (!encounter || encounter.iceId === atPosition.instanceId) ? atPosition : undefined;
  run.encounter = null;
  run.icePassed += 1;
  enterMovement(state);
  if (!ice) return;
  if (ice.isRezzed) addLog(state, 'runner', `Runner passed ${cardDef(ice).title}.`, ice.cardCode);
  if (encounter) endEncounter(state, ice);
  if (state.activeRun !== run || state.winner) return;
  // "When the Runner passes this ice" (Vertigo), then cards that care (Sipa)
  if (ice.isRezzed) resolveFrom(state, ice, () => activeIceScript(state, ice)?.onPass?.({ state, card: ice, side: 'corp' }, encounter));
  if (state.activeRun !== run || state.winner) return;
  const outermost = server.ice[server.ice.length - 1]?.instanceId === ice.instanceId;
  fireTrigger(state, { type: 'ice_passed', ice, server: run.server, fullyBroken: !!encounter?.fullyBroken, outermost });
}

/** "Whenever an encounter with this ice ends" (Knowledge Seeker): when it is passed, or the run ends during it. */
function endEncounter(state: GameState, ice: CardInstance): void {
  resolveFrom(state, ice, () => activeIceScript(state, ice)?.onEncounterEnds?.({ state, card: ice, side: 'corp' }));
}

/** The Movement Phase: the Runner chooses to jack out or go on (CONTINUE_RUN). */
export function enterMovement(state: GameState): void {
  const run = state.activeRun;
  if (!run) return;
  run.encounter = null;
  run.phase = 'movement';
}

/**
 * The Runner declined to jack out: they move to the next position inward and
 * approach that ice, or, past the innermost ice, get ready to approach the
 * server. The Corp may rez cards before that approach (rules 6.9.4d-f).
 */
export function moveInward(state: GameState): void {
  const run = state.activeRun;
  if (!run) return;
  const next = run.icePosition === null ? -1 : run.icePosition - 1;
  if (next >= 0 && state.corp.servers[run.server].ice[next]) {
    approachIce(state, next);
    return;
  }
  run.phase = 'approach_server';
  run.icePosition = null;
  delete run.positionEmpty;
  run.serverApproached = false;
}

/** The Runner approaches the ice at this position of the attacked server ("whenever the Runner approaches"). */
export function approachIce(state: GameState, position: number): void {
  const run = state.activeRun!;
  run.icePosition = position;
  delete run.positionEmpty;
  run.phase = 'approach_ice';
  run.encounter = null;
  const ice = state.corp.servers[run.server].ice[position];
  if (ice) fireTrigger(state, { type: 'approach_ice', ice, server: run.server });
}

/**
 * Moves the Runner to the outermost position of a server, approaching its
 * outermost ice or, with no ice, the server (Proprionegation).
 */
export function moveRunnerTo(state: GameState, serverId: string): void {
  const run = state.activeRun;
  if (!run) return;
  run.server = serverId;
  const last = state.runsThisTurn[state.runsThisTurn.length - 1];
  if (last) last.server = serverId;
  const ice = state.corp.servers[serverId].ice;
  addLog(state, 'corp', `The Runner moved to the outermost position of ${state.corp.servers[serverId].name}.`);
  if (ice.length > 0) approachIce(state, ice.length - 1);
  else {
    // No ice: the Runner has no position and the run goes to the Movement Phase (rules 6.2.8b)
    run.icePosition = null;
    enterMovement(state);
  }
}

/**
 * The Runner approaches the attacked server ("whenever the Runner approaches
 * this server"). The run becomes successful once these abilities resolve.
 */
export function approachServer(state: GameState): void {
  const run = state.activeRun!;
  if (runFlagOf(run, RunFlag.bakerRedirect) > 0) {
    // Baker: "When you would approach Archives, you may pay ... to instead change the attacked server"
    clearRunFlag(run, RunFlag.bakerRedirect);
    run.phase = 'approach_server';
    run.icePosition = null;
    for (const source of run.runEffects) {
      const card = findCardAnywhere(state, source.instanceId);
      if (card && getCardScript(source.cardCode)?.onWouldApproachServer?.({ state, card, side: 'runner' })) return;
    }
  }
  if (runFlagOf(run, RunFlag.redirectToHq) > 0 && run.server === 'archives') {
    // Maintenance Access: the attacked server becomes HQ
    run.server = 'hq';
    clearRunFlag(run, RunFlag.redirectToHq);
    const last = state.runsThisTurn[state.runsThisTurn.length - 1];
    if (last) last.server = 'hq';
    addLog(state, 'runner', 'The attacked server changed to HQ.');
  }
  run.phase = 'approach_server';
  run.icePosition = null;
  run.serverApproached = true;
  fireTrigger(state, { type: 'approach_server', server: run.server });
}

export { endRun };

/** Unbroken subroutines of the encountered ice that `card` may break one at a time (none when the ice blocks it). */
export function subroutinesCardCanBreak(state: GameState, card: CardInstance): number[] {
  const ice = encounteredIce(state);
  const encounter = state.activeRun?.encounter;
  if (!ice || !encounter || breakBlocker(state, ice, card)) return [];
  return encounter.broken.flatMap((b, i) => (b || activeIceScript(state, ice)?.breakRestriction?.(state, ice, card, [i]) ? [] : [i]));
}

/** "Break up to 2 subroutines" choices for `card`: every allowed pair, then every single one; ids are comma lists of indexes. */
export function breakUpToTwoOptions(state: GameState, card: CardInstance): ChoiceOption[] {
  const open = subroutinesCardCanBreak(state, card);
  const ice = encounteredIce(state);
  if (!ice) return [];
  const pairs: number[][] = [];
  for (let i = 0; i < open.length; i++) for (let j = i + 1; j < open.length; j++) pairs.push([open[i], open[j]]);
  const allowed = [...pairs.filter(p => !activeIceScript(state, ice)?.breakRestriction?.(state, ice, card, p)), ...open.map(i => [i])];
  return allowed.map(p => ({ id: p.join(','), label: `Subroutine${p.length > 1 ? 's' : ''} ${p.map(i => i + 1).join(' and ')}` }));
}
