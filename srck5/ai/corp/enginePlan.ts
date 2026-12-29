import { CardInstance, GameAction, GameState, ServerState, cardDef, getCardScript, getLegalActions, rezCostOf } from '../../core';
import { iceFitsRig } from '../iceFit';
import { plannedSubroutines, subroutineBlocks } from '../subroutineCosts';
import { threatDamage } from '../damageClock';
import { engineCard } from './deckPlan';
import { isAgenda, isIce, remotes, typeOf } from './kinds';

/*
 * The engine deck's play (deckPlan 'engine'): engine cards behind ice, rezzed at their window, Archives guarded, digging
 * for engine cards. SimpleCorpAI (simpleCorp.ts) puts it over its own final pick.
 */

/** An engine card that acts as the Corp's discard phase ends (rezzed at the end of the Corp's turn), not as it begins. */
const endsTurn = (c: CardInstance): boolean => !!getCardScript(c.cardCode)?.triggers?.discard_phase_ends;
/** Remotes holding an engine card in the root. */
const engineHomes = (s: GameState): ServerState[] => remotes(s).filter(v => v.root.some(engineCard));
/** The titles of the engine cards in a remote's root, rezzed or not. */
const titlesOut = (s: GameState): Set<string> => new Set(engineHomes(s).flatMap(v => v.root).map(c => cardDef(c).title));
/** The engine cards in HQ worth a home: not another copy of a unique card (Phật) that is out already. */
const placeable = (s: GameState): CardInstance[] => {
  const out = titlesOut(s);
  return s.corp.hq.filter(c => engineCard(c) && !(cardDef(c).uniqueness && out.has(cardDef(c).title)));
};
// The engine plan's numbers: it stops placing engine cards at ENGINE_HOMES engine remotes and digs for them until ENGINE_DIG
// are out; it digs in place of a credit only with DIG_CREDITS or more; and it installs ice whose rez cost is within its
// credits or DIG_CREDITS, whichever is more (ice it can rez by its next turn's money). They are one fixed set, the play
// script's that was tested whole against today's Corp, so they are not learnable settings: a new value is a new play to test
const ENGINE_HOMES = 3;
const ENGINE_DIG = 2;
const DIG_CREDITS = 5;

/**
 * The credits held back for a kill: the play cost of an operation in HQ whose damage on the Corp's turn (damageClock
 * threatDamage, the clock's one reader of what a Corp card deals there) is more than the Runner's grip (rule 10.4.4:
 * flatlined on damage beyond the grip); 0 when none.
 */
function killMoney(s: GameState): number {
  let keep = 0;
  for (const c of s.corp.hq) {
    if (typeOf(c) !== 'operation' || threatDamage(s, c.cardCode, true) <= s.runner.grip.length) continue;
    keep = Math.max(keep, cardDef(c).cost ?? 0);
  }
  return keep;
}

/** Ice that can end the run on this board: one of its subroutines blocks (subroutineBlocks, the walk's own read). */
const endsRun = (s: GameState, ice: CardInstance): boolean => plannedSubroutines(s, ice).some(sub => subroutineBlocks(s, sub.label, ice));

/** One engine-plan board: the Corp's view, its legal actions, the credits it keeps for a kill, today's pick. */
type EngineBoard = { s: GameState; legal: GameAction[]; keep: number; own: GameAction };

/**
 * The engine card's rez at its window: a turn-start card as the Corp's turn begins (its turn-start step), a discard-phase
 * card once the turn's clicks are spent, with the kill's money kept.
 */
function engineRez({ s, legal, keep }: EngineBoard): GameAction | undefined {
  const card = engineHomes(s)
    .flatMap(v => v.root)
    .find(c => engineCard(c) && !c.isRezzed && (endsTurn(c) ? !s.turnStep && s.corp.clicks === 0 : !!s.turnStep) && s.corp.credits - rezCostOf(s, c) >= keep && legal.some(a => a.type === 'REZ_CARD' && a.cardInstanceId === c.instanceId));
  return card && { type: 'REZ_CARD', player: 'corp', cardInstanceId: card.instanceId };
}

/** The legal install of `card` from HQ into `server` (a new remote when null), trashing nothing. */
const installOf = ({ legal }: EngineBoard, card: CardInstance, server: string | null): GameAction | undefined =>
  legal.find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === card.instanceId && !a.trashFirst?.length && (server ? a.targetServerId === server : a.asNewRemote));

/**
 * The ice from HQ to install on `server`, in order: one the Runner's rig can't break (iceFitsRig), then one that ends the
 * run, then one it can rez now, then the strongest; only ice whose rez is within reach (DIG_CREDITS). None while the credits
 * are short of a kill's cost: the install is free but its click is not, and today's credit for the kill stands.
 */
function engineIce({ s, keep }: EngineBoard, server: string | null): CardInstance | undefined {
  const have = s.corp.credits;
  const keys = (c: CardInstance) => [iceFitsRig(s, c, server), endsRun(s, c), rezCostOf(s, c) <= have, cardDef(c).strength ?? 0].map(Number);
  // By the keys in turn, each higher first (ties keep HQ's order)
  const order = (a: CardInstance, b: CardInstance) => {
    const [x, y] = [keys(a), keys(b)];
    const i = x.findIndex((v, k) => v !== y[k]);
    return i < 0 ? 0 : y[i] - x[i];
  };
  return s.corp.hq.filter(c => isIce(c) && rezCostOf(s, c) <= Math.max(have, DIG_CREDITS) && have >= keep).sort(order)[0];
}

/** An agenda facedown in an Archives with no ice: ice goes on Archives. */
function guardArchives(b: EngineBoard): GameAction | undefined {
  const { s } = b;
  if (!s.corp.archives.faceDown.some(isAgenda) || s.corp.servers.archives.ice.length) return undefined;
  const ice = engineIce(b, 'archives');
  return ice && installOf(b, ice, 'archives');
}

/**
 * The home of one of `cards` (placeable): into the open iced remote the rig breaks least (a card not out already first,
 * then a discard-phase card, it grows each turn); with no open iced remote, ice on a new remote first, unless HQ has no
 * ice and two agendas (today's pick then stands).
 */
function engineHome(b: EngineBoard, cards: CardInstance[]): GameAction | undefined {
  const { s } = b;
  const open = remotes(s).filter(v => v.ice.length && !v.root.length);
  if (open.length) {
    const up = titlesOut(s);
    const card = [...cards].sort((x, y) => Number(up.has(cardDef(x).title)) - Number(up.has(cardDef(y).title)) || Number(endsTurn(y)) - Number(endsTurn(x)))[0];
    const fits = (v: ServerState) => v.ice.filter(i => iceFitsRig(s, i, null)).length;
    const home = [...open].sort((x, y) => fits(y) - fits(x) || y.ice.length - x.ice.length)[0];
    return installOf(b, card, home.id);
  }
  const ice = s.corp.servers.hq.ice.length || s.corp.hq.filter(isAgenda).length < 2 ? engineIce(b, null) : undefined;
  return ice && installOf(b, ice, null);
}

/**
 * Digging: a draw in place of a credit (with DIG_CREDITS or more) or of an engine card installed bare, while fewer than
 * ENGINE_DIG engine cards are out and HQ has room.
 */
function engineDig({ s, legal, own }: EngineBoard): GameAction | undefined {
  const bare = own.type === 'INSTALL_CARD' && s.corp.hq.some(c => c.instanceId === own.cardInstanceId && engineCard(c));
  if (engineHomes(s).length >= ENGINE_DIG || s.corp.hq.length >= s.corp.handSizeLimit || !(bare || (own.type === 'GAIN_CREDIT' && s.corp.credits >= DIG_CREDITS))) return undefined;
  return legal.find(a => a.type === 'DRAW_CARD');
}

/**
 * The engine deck's play (engineDamageDeck) on the Corp's view, over today's final pick `own`: the engine card's rez at
 * its window first; then, only in place of a click today's Corp spends on a credit, a draw or an install that is no
 * agenda: Archives guarded, the engine card's home (up to ENGINE_HOMES engine remotes), and with no engine card to place or
 * no ice to put one behind, digging. Wins, scores, advances, operations, agenda installs, prompts and runs stay today's.
 * Undefined: today's pick. Exported for tests/simpleCorpEngine.test.ts.
 */
export function enginePlay(s: GameState, own: GameAction): GameAction | undefined {
  const b: EngineBoard = { s, legal: getLegalActions(s, 'corp'), keep: killMoney(s), own };
  const rez = engineRez(b);
  if (rez) return rez;
  if (s.turnStep || s.corp.clicks < 1) return undefined;
  const inst = own.type === 'INSTALL_CARD' ? s.corp.hq.find(c => c.instanceId === own.cardInstanceId) : undefined;
  if (!(own.type === 'GAIN_CREDIT' || own.type === 'DRAW_CARD' || (inst && !isAgenda(inst)))) return undefined;
  const guard = guardArchives(b);
  if (guard) return guard;
  if (engineHomes(s).length >= ENGINE_HOMES) return undefined;
  const cards = placeable(s);
  if (!cards.length) return engineDig(b);
  return engineHome(b, cards) ?? (s.corp.hq.some(isIce) || remotes(s).some(v => v.ice.length && !v.root.length) ? undefined : engineDig(b));
}
