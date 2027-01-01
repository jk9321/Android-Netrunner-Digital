/**
 * testPlan `hold`: on an iced remote whose card is not known, not advanced and guessed
 * an agenda under 0.75, the Runner's pieces are not there for the run's line, and no move spends one.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { activePrompt, cardDef, hasKeyword, executeAction, findCardAnywhere, isLegalAction, type GameAction, type GameState } from '../core';
import { hiddenFromRunner } from '../core/engine/helpers';
import { onePool, rootAgendaBelief } from './hiddenPool';
import { metDamage } from './iceCosts';
import { gripInstaller, gripUseSpent, keptCards } from './keptInstall';
import { asSide } from './pricing';
import { inDecision } from './handValues';
import { planDeck, testPlan } from './testPlan';

/** On while the script's Runner decides (it sets ruledOut with it), for the plan's decks. */
const holdOn = (s: GameState): boolean => testPlan.hold && planDeck.is(s);
/** The turns a held view was read on, for the script's count. */
export const hold = { turns: new Set<number>() };
const COUNTER = ['33027', '33018'], KEPT = ['26090', '26085'];
const power = (s: GameState): number => s.runner.rig.programs.filter(c => COUNTER.includes(c.cardCode)).reduce((n, c) => n + (c.tokens?.power ?? 0), 0);
const cache = new WeakMap<GameState, Map<string, boolean>>();
/** Whether the ice met on `server` would take the whole hand: nothing is held there. */
const takesHand = (s: GameState, server: string): boolean => s.activeRun?.server === server && !!s.activeRun.encounter && ((n: number) => n > 0 && n >= s.runner.grip.length)(metDamage(s));
/** Whether `server` is an iced remote with no agenda known, advanced or likely there, by what the Runner may see, and the ice met there wouldn't take the whole hand. */
export function unsure(s: GameState, server: string): boolean {
  const v = s.corp.servers[server];
  if (!v?.isRemote || !v.ice.length) return false;
  let m = cache.get(s); if (!m) cache.set(s, (m = new Map()));
  const had = m.get(server); if (had !== undefined) return had;
  const read = (): boolean => {
    const hid = v.root.filter(c => hiddenFromRunner(c));
    if (v.root.some(c => !hiddenFromRunner(c) && cardDef(c).type_code === 'agenda') || hid.some(c => (c.advancementCounters ?? 0) > 0)) return false;
    if (!hid.length) return !v.root.length;
    const p = onePool(s, 'runner');
    return 1 - hid.reduce((n, c) => n * (1 - rootAgendaBelief(s, p, c)), 1) < 0.75;
  };
  const got = asSide('runner', () => inDecision(s, 'runner', () => !takesHand(s, server) && read()));
  m.set(server, got);
  return got;
}
/** The board the run's line is asked on: the pieces spent. */
export function heldView(s: GameState, server: string): GameState {
  if (!holdOn(s) || !unsure(s, server)) return s;
  const grip = gripInstaller(s), kept = new Set(keptCards(s).filter(c => KEPT.includes(c.cardCode)).map(c => c.instanceId));
  if (!grip && !kept.size && !power(s)) return s;
  hold.turns.add(s.turnNumber);
  const b = grip ? gripUseSpent(s, grip) : s, { rig } = b.runner, stays = (c: any) => !kept.has(c.instanceId);
  return { ...b, runner: { ...b.runner, rig: { ...rig, hardware: rig.hardware.filter(stays), programs: rig.programs.filter(stays).map(c => (COUNTER.includes(c.cardCode) && c.tokens?.power ? { ...c, tokens: { ...c.tokens, power: 0 } } : c)) } } };
}
/** Whether the move spends a piece on such a server. */
export function barred(s: GameState, a: GameAction): boolean {
  if (!holdOn(s) || (a as any).player !== 'runner') return false;
  const x = a as any, at = (ice: string) => Object.values(s.corp.servers).find(v => v.ice.some(i => i.instanceId === ice))?.id ?? '';
  if (x.type === 'INSTALL_CARD') { const c = x.hostInstanceId && findCardAnywhere(s, x.cardInstanceId); return !!c && hasKeyword(c, 'trojan') && unsure(s, at(x.hostInstanceId)); }
  if (x.type === 'RESOLVE_PROMPT' && !s.activeRun) { const id = x.choice?.kind === 'effect_choice' && at(x.choice.optionId); return !!id && !!activePrompt(s) && unsure(s, id); }
  const run = s.activeRun?.server;
  if (!run || !unsure(s, run)) return false;
  if (x.type === 'USE_ABILITY' && (x.cardInstanceId === s.runner.identity.instanceId || KEPT.includes(findCardAnywhere(s, x.cardInstanceId)?.cardCode ?? ''))) return true;
  const by = x.breakerInstanceId ?? x.cardInstanceId;
  return !!by && COUNTER.includes(findCardAnywhere(s, by)?.cardCode ?? '') && isLegalAction(s, a) && power(executeAction(s, a)) < power(s);
}
/** The counter was not there for the line's question, so the run leaves it as it is. */
export const heldCounter = (s: GameState, server: string, c: { cardCode: string }): boolean => holdOn(s) && COUNTER.includes(c.cardCode) && unsure(s, server);
