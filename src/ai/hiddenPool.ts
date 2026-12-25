import { CardInstance, GameState, SideCode, getCardDefinition } from '../core';
import { certainInArchives, findInstalledCorpCard, hiddenFromRunner, isAdvanceableCode, runnerRootKinds, seenInHand, sureInHand } from '../core/engine/helpers';
import { certainRdMarks } from '../core/engine/rdKnowledge';
import { memo, stateEntries } from './valueModel';
import { corpSeenGrip } from './oracle';
import { P } from './pricing';
import { K } from './params';

/**
 * Owner of the Corp's hidden-card pool, per viewer (registry row "The Corp's hidden-card
 * pool"). Every reader that asks "what could an
 * unseen Corp card be" (agenda odds and points, trap odds, the ice pool, the tag punisher share, a remote root card's
 * odds, the Corp's own R&D) reads this pool, so they count "unseen" one way.
 *
 * The pool, as a multiset of card codes:
 *  - Runner: the codes of HQ, R&D, facedown Archives, the facedown root cards and the facedown installed ice the Runner
 *    can't see (hiddenFromRunner), less what the engine's marks hold certain: the facedown Archives cards
 *    (certainInArchives), the HQ cards surely there (sureHqCodes), the R&D marks still certain (certainRdMarks). As a
 *    multiset that is the decklist less the public cards less the marks, so no hidden card is read (rule 10.2.2a; a card
 *    seen in a hidden zone is known while surely there, 10.2.2b, 1.12.3). Inside a reply sample it is the sample's own
 *    deal (built from the sample's zones, which the deal only permutes).
 *  - Corp: its R&D (the Corp knows HQ, its installed cards and Archives; as a multiset R&D is the decklist less every card
 *    the Corp knows is elsewhere; never R&D's order, 10.2.2a).
 * Out of every pool: a Corp card removed from the game (rules 4.9.4-4.9.6: inactive, open) and a facedown card hosted on
 * another card (4.1.7c: its location is its host, so no breach reaches it, 7.4.1a; 1.13.2b: it may be on a Runner card).
 *
 * The viewer is always passed by the reader: a Runner-view reader, and the Corp's models of the Runner
 * (boardNeed, the reply's Runner, the Runner's rig in the Corp's leaf, passOdds' steal worth), pass 'runner'; only the Corp's own card
 * formulas and Spin Doctor's `spent` pass 'corp' (tests/u5Pools.test.ts pins the list).
 */
export interface HiddenPool {
  /** The codes the viewer can't place. */
  codes: string[];
  /** Facedown installed ice in `codes`: ice by its position, so out of an unseen central card's odds. */
  hiddenIce: number;
  /** The codes the engine's marks took out (Runner: surely in facedown Archives, HQ or R&D; none for the Corp). */
  removed: string[];
  viewer: SideCode;
}

const pools = new WeakMap<GameState, Map<string, HiddenPool>>();
const typeOf = (code: string): string => getCardDefinition(code).type_code;
const isAgenda = (code: string): boolean => typeOf(code) === 'agenda';

/**
 * The pool for `viewer`, built once per board (a board is never changed after the AI reads it: RULE-NO-MUTATE-AFTER-LEGALITY;
 * through stateEntries, so the test runs freeze an asked board and a test that marks a board after reading it fails loudly).
 * A function of the board alone: no pricing frame in the key.
 */
export function onePool(state: GameState, viewer: SideCode): HiddenPool {
  const entries = stateEntries(pools, state);
  let p = entries.get(viewer);
  if (!p) entries.set(viewer, (p = build(state, viewer)));
  return p;
}

/**
 * The HQ cards the Runner surely knows are there, by code: the agendas and the rest, each class by its sure count
 * (sureInHand), as hqKnown below counts them. Known approximation (step 0's note 2, kept): the count is by class,
 * so the code taken out can be a copy that left; it only removes a code present in a hidden zone, so it never adds a card.
 */
export function sureHqCodes(state: GameState): string[] {
  const seen = seenInHand(state, 'corp').map(e => e.code);
  const agendas = seen.filter(isAgenda).slice(0, sureInHand(state, 'corp', isAgenda));
  const rest = seen.filter(c => !isAgenda(c)).slice(0, sureInHand(state, 'corp', c => !isAgenda(c)));
  return [...agendas, ...rest];
}

/**
 * HQ's size and the HQ cards the Runner surely knows are there (sureInHand; 10.2.2b, 1.12.3): the agendas, all of
 * them (agendas and the rest, at most HQ's size), and the cards it can't place (`unseen`). The one count of HQ's split
 * into sure and unseen cards: the HQ access prices (serverOdds.ts hqAgendaOdds, breachWorth.ts hqAgendaWorth, the breach's win chance, the
 * trap price) read it.
 */
export function hqKnown(state: GameState): { size: number; agendas: number; known: number; unseen: number } {
  const size = state.corp.hq.length;
  const agendas = sureInHand(state, 'corp', isAgenda);
  const known = Math.min(size, agendas + sureInHand(state, 'corp', c => !isAgenda(c)));
  return { size, agendas, known, unseen: size - known };
}

/**
 * One random HQ access as the Runner prices it: the cards it surely knows are in HQ at what `sure` sums for them (given
 * hqKnown's counts), the other cards at what `rest` gives for their count, over HQ's size (10.2.2b, 1.12.3); `empty` for an empty HQ. The one
 * statement of the HQ mix for serverOdds.ts hqAgendaOdds, hqAgendaWorth, serverWorth's HQ win chance and centralTraps' HQ traps.
 */
export function hqMix(state: GameState, sure: (k: ReturnType<typeof hqKnown>) => number, rest: (unseen: number) => number, empty = 0): number {
  const k = hqKnown(state);
  return k.size === 0 ? empty : (sure(k) + rest(k.unseen)) / k.size;
}

function build(state: GameState, viewer: SideCode): HiddenPool {
  const corp = state.corp;
  if (viewer === 'corp') return { codes: corp.rd.map(c => c.cardCode), hiddenIce: 0, removed: [], viewer };
  const servers = Object.values(corp.servers);
  const ice = servers.flatMap(s => s.ice.filter(hiddenFromRunner));
  const codes = [...corp.hq, ...corp.rd, ...corp.archives.faceDown, ...servers.flatMap(s => s.root.filter(hiddenFromRunner)), ...ice].map(c => c.cardCode);
  const removed: string[] = [];
  const out = (code: string) => {
    const at = codes.indexOf(code);
    if (at >= 0) removed.push(...codes.splice(at, 1));
  };
  for (const [code, n] of certainInArchives(state)) for (let i = 0; i < n; i++) out(code);
  for (const code of sureHqCodes(state)) out(code);
  for (const e of certainRdMarks(state)) out(e.code);
  return { codes, hiddenIce: ice.length, removed, viewer };
}

/**
 * The Runner's cards hidden from the Corp, as the Corp's guesses deal them (runnerReply.ts guessHidden, the reply's and
 * the decision view's deal): `seen`, the grip cards the Corp surely knows are there (corpSeenGrip, rules 10.2.2b,
 * 1.12.3); `unseen`, the rest of the grip then the stack, each in its zone's order (as a multiset the Runner's deck list
 * less its public cards and the seen ones, 10.2.2a: one board's answer is its decision view's); `grip`, how many of
 * `unseen` are in the grip (a public count).
 */
export function runnerHidden(state: GameState, channel: 'threat' | 'reply' = 'reply'): { seen: CardInstance[]; unseen: CardInstance[]; grip: number } {
  const known = corpSeenGrip(state, channel);
  const seen = state.runner.grip.filter(c => known.has(c.instanceId));
  const unseen = [...state.runner.grip.filter(c => !known.has(c.instanceId)), ...state.runner.stack];
  return { seen, unseen, grip: state.runner.grip.length - seen.length };
}

// ------------------------------------------------------------------------------------------------ readings
/** The pool's agenda codes. */
export const poolAgendas = (p: HiddenPool): string[] => p.codes.filter(isAgenda);

/**
 * The unseen central cards: the pool less its facedown installed ice. The hidden ice
 * are `hiddenIce` of the pool's ice codes (`iceIn`), and the Runner can't tell which, so a central card is ice with the
 * pool's ice share left over: `factor` = (iceIn - hiddenIce) / iceIn (0 with no ice code, or fewer than are hidden: a
 * sure-card removal took one). One denominator for both readings below.
 */
export function centralBase(p: HiddenPool): { unseen: number; factor: number } {
  const iceIn = p.codes.filter(c => typeOf(c) === 'ice').length;
  return { unseen: Math.max(0, p.codes.length - Math.min(p.hiddenIce, iceIn)), factor: iceIn > 0 ? Math.max(0, iceIn - p.hiddenIce) / iceIn : 0 };
}
const share = (x: number, n: number): number => (n > 0 ? Math.min(1, Math.max(0, x / n)) : 0);

/** An unseen central card (HQ, R&D, facedown Archives): the chance it is an agenda (never ice), and the count that divides. */
export function centralOdds(p: HiddenPool): { odds: number; unseen: number } {
  const { unseen } = centralBase(p);
  return { odds: share(poolAgendas(p).length, unseen), unseen };
}

/** An unseen HQ card's and an unseen R&D card's agenda odds, Runner view (zoneAgendaOdds). */
export interface ZoneOdds {
  hq: number;
  rd: number;
}

/**
 * The one owner of the Runner view's agenda odds by central zone (registry row "Agenda odds, Runner view"): the chance an
 * HQ card the Runner can't place is an agenda, and the same for an R&D card. Both are the pool's odds (centralOdds of
 * onePool: the Corp's decklist less the agendas the Runner has seen, over the cards it can't place; RULE-HIDDEN-INFO).
 * Every unseen central card is alike: the Runner can't tell how long the Corp has held a drawn card, and a read fitted on
 * our own Corp's habits lost to the pool on Jeff's games (r-d/r476/step2/offline.md). Every Runner-view reader of an HQ or
 * R&D card's odds (breachWorth.ts serverWorth, serverOdds.ts hqAgendaOdds' unseen part, accessPrices.ts bestOfRdWorth,
 * effectValues.ts accessWorth by zone, placedCounters.ts) reads it; the sure cards (hqKnown, certainRdMarks) stay their
 * readers' own, and the Runner's dealt view (runnerReply.ts guessRunnerView) deals HQ, R&D and facedown Archives from one
 * shuffle, at the same odds.
 */
export function zoneAgendaOdds(state: GameState): ZoneOdds {
  return memo(state, 'zoneAgendaOdds', () => {
    const pooled = centralOdds(onePool(state, 'runner')).odds;
    return { hq: pooled, rd: pooled };
  });
}

/**
 * The share of the pool's agenda odds a facedown card in Archives behind ice keeps (the Corp chose to discard it, so
 * rarely an agenda). Measured in the odds re-count (scripts/odds-recount.ts on tag archive/ai-odds-recount): 5.7% agendas of 1,025 card-turns,
 * where pool odds x 0.10 forecast 2.0% (so 0.28). An open Archives reads the setting K.archivesOpenShare instead (archivesChosenShare).
 */
export const ARCHIVES_CHOSEN_SHARE = { iced: 0.28 };

/**
 * archivesChosenShare for the board's Archives. Behind ice, the measured share. Open, the setting K.archivesOpenShare: a
 * share for a Corp that may choose what it throws there, not our own Corp's habit (it puts almost none there, 1.0% of
 * 23,411 card-turns, x 0.05 of the odds), because a person can hide agendas in an open Archives the Runner never looks at.
 */
export const archivesChosenShare = (state: GameState): number => (state.corp.servers.archives.ice.length === 0 ? P(K.archivesOpenShare) : ARCHIVES_CHOSEN_SHARE.iced);

/**
 * The chance an unseen facedown Archives card is an agenda, Runner view: the pool's central odds times the share the Corp's
 * choice keeps (archivesChosenShare). Read by breachWorth.ts serverWorth's Archives breach, for every facedown card the
 * Runner can't name (a breach turns them all faceup, rules 7.3.2, so a pile counts the cards since the last look), and by
 * Spin Doctor's Runner view (cards/systemGateway.ts).
 */
export const archivesAgendaShare = (state: GameState): number => centralOdds(onePool(state, 'runner')).odds * archivesChosenShare(state);

/**
 * How often a facedown unadvanced card in a remote with no ice is an agenda, against the pool's share: measured 3.3% of
 * 2,901 such card-turns in 900 Standard-pool self-play games against a pool share of 37.6% (scripts/odds-recount.ts on tag archive/ai-odds-recount,
 * /mnt/project-files/netrunner-ai/ideas/odds-recount/report.md); Jeff's own Corp games 0 of 35. Read by the BELIEF only
 * (rootAgendaBelief: where the Corp's agendas are), never as the price of checking a card the Corp could score next turn
 * (serverOdds.ts remoteAgendaOdds, bareLiveThreat): the share is the Corp's answer to a Runner that checks
 * (/mnt/project-files/adversarial/2026-12-14-bare-remote/findings.md).
 */
export const BARE_REMOTE_AGENDA_SHARE = 0.09;

/**
 * How often a facedown unadvanced card in a remote behind ICED_REMOTE_MIN_ICE or more pieces of ice is an agenda, against
 * the pool's share (rootAgendaOdds): a Corp that spends two ice on a remote puts its agendas there. Measured at Runner
 * turn starts (/mnt/project-files/netrunner-ai/runner-rework/r-d/r399/report.md and human-check.md): least squares
 * 1.68 in 663 g3 self-play games (1,451 card-turns), 1.58 in Jeff's Corp games and 1.58 in AI Corp games against human
 * Runners. Behind one ice the Corps differ (today's self-play Corp 1.38, Jeff 0.85, older AI Corps 0.57), so one ice
 * keeps the pool's share. Capped at 1. Read by both views (rootAgendaChance): the check under-read as much as the belief.
 */
export const ICED_REMOTE_AGENDA_FACTOR = 1.6;
/** The fewest pieces of ice in front of a remote whose facedown cards read ICED_REMOTE_AGENDA_FACTOR. */
export const ICED_REMOTE_MIN_ICE = 2;

/** A card in the root of a remote with no ice in front of it. */
export const inBareRemote = (state: GameState, card: CardInstance): boolean =>
  Object.values(state.corp.servers).some(s => s.isRemote && s.ice.length === 0 && s.root.some(c => c.instanceId === card.instanceId));

/**
 * Whether a card places advancement counters on any installed card (CardAI placesOn 'any'). Filled by evaluate.ts as it
 * loads (hiddenPool.ts reads no card table directly: cards/ imports the files that import this one, and a direct import
 * grows their load cycle, tests/codeHealth.test.ts). Unset throws.
 */
let placesOnAny: ((code: string) => boolean) | null = null;
export const setPlacesOnAny = (fn: (code: string) => boolean): void => void (placesOnAny = fn);

/**
 * Whether the Runner has seen a Corp card that places advancement counters on any installed card (CardAI placesOn 'any':
 * Seamless Launch, Mitosis, La Costa Grid, Akhet; rule 1.18.2) in use this game: faceup in Archives, removed from the
 * game, rezzed or faceup installed, or in the Corp's score area. Public cards only (RULE-HIDDEN-INFO). Where one is, the
 * counters on an advanced facedown card need not come from an advance (rule 1.18.3), so the belief reads that card at
 * the root kinds' share. A placer still unseen (in HQ or R&D) has not been used, so it placed none. Named
 * approximation: a use before the card was installed counts too. Owner of the read of public any-card placer uses.
 */
export function anyPlacerSeen(state: GameState): boolean {
  if (!placesOnAny) throw new Error('hiddenPool setPlacesOnAny is not registered: src/ai/evaluate.ts has not loaded');
  const any = placesOnAny;
  return memo(state, 'anyPlacerSeen', () => {
    const installed = Object.values(state.corp.servers).flatMap(s => [...s.ice, ...s.root]).filter(c => c.isRezzed || c.faceUp);
    return [...state.corp.archives.faceUp, ...state.corp.scoreArea, ...state.removedFromGame, ...installed].some(c => any(c.cardCode));
  });
}

/**
 * The Runner's hidden-card pool by root kind (agendas, assets, upgrades; the assets and upgrades that can be advanced,
 * the engine's isAdvanceableCode, rule 1.18.3), and an advanced facedown root card's agenda share in both views: `check`
 * (the price of checking it, serverOdds.ts remoteAgendaOdds) the agendas over the agendas and the advanceable assets and
 * upgrades, never ice; `belief` the same, or over every root kind while an any-card placer is seen (anyPlacerSeen). The
 * kinds an unadvanced root reads are the pool's less what the advanced roots are expected to hold: each takes its
 * agenda share of an agenda and the rest of a non-agenda, split as the kinds it can be (the advanceable ones, or every
 * asset and upgrade while an any-card placer is seen), so the roots never hold more agendas than the pool. Memoised per
 * position and viewer; `p` must be the pool onePool returns for p.viewer.
 */
export interface RootCounts {
  /** An advanced card's agenda share, as checked and as believed. */
  advanced: { belief: number; check: number };
  /** The kinds an unadvanced root reads (the pool less the advanced roots' expected cards). */
  agendas: number;
  assets: number;
  upgrades: number;
  /** The pool's own assets and upgrades, all and those that can be advanced (the trap split's denominators, serverOdds.ts rootTrapShare). */
  pool: { assets: number; upgrades: number; advAssets: number; advUpgrades: number };
}
export function rootCounts(state: GameState, p: HiddenPool): RootCounts {
  // Keyed by the viewer: `p` is that viewer's onePool for this board, so one entry per side
  return memo(state, `rootCounts:${p.viewer}`, () => {
    let agendas = 0, assets = 0, upgrades = 0, advAssets = 0, advUpgrades = 0;
    for (const code of p.codes) {
      const t = typeOf(code);
      if (t === 'agenda') agendas++;
      else if (t === 'asset') {
        assets++;
        if (isAdvanceableCode(code)) advAssets++;
      } else if (t === 'upgrade') {
        upgrades++;
        if (isAdvanceableCode(code)) advUpgrades++;
      }
    }
    const any = anyPlacerSeen(state);
    const [s, u] = any ? [assets, upgrades] : [advAssets, advUpgrades];
    const share = (n: number) => (agendas + n > 0 ? agendas / (agendas + n) : 1);
    const advanced = share(s + u);
    const roots = Object.values(state.corp.servers).flatMap(sv => sv.root).filter(c => c.advancementCounters > 0 && hiddenFromRunner(c) && !runnerRootKinds(state, c)?.upgradeOnly).length;
    const rest = roots * (1 - advanced);
    return {
      advanced: { belief: advanced, check: share(advAssets + advUpgrades) },
      agendas: Math.max(0, agendas - roots * advanced),
      assets: Math.max(0, assets - (s + u > 0 ? (rest * s) / (s + u) : 0)),
      upgrades: Math.max(0, upgrades - (s + u > 0 ? (rest * u) / (s + u) : 0)),
      pool: { assets, upgrades, advAssets, advUpgrades },
    };
  });
}

/**
 * The one owner of "is this facedown remote root card an agenda", as the Runner reads it, in two views over one count
 * (rootCounts, rootAgendaOdds): none where the root allows only an upgrade (runnerRootKinds: 3.6.1, 3.2.1, 3.3.1); an
 * advanced card at its advanced share (rootCounts: the agendas over the advanceable assets and upgrades; in the belief,
 * over every root kind while an any-card placer is seen, rule 1.18.2); an unadvanced one at rootAgendaOdds, times
 * BARE_REMOTE_AGENDA_SHARE in a remote with no ice and ICED_REMOTE_AGENDA_FACTOR behind ICED_REMOTE_MIN_ICE or more ice
 * (capped at 1). The views:
 * - 'belief' (where the agendas are: boardNeed, rootCardAccess, the Runner's dealt view; rootAgendaBelief);
 * - 'check' (the price of checking the card: serverWorth, corpBoardValue's Runner leaf, the Corp's run gate; serverOdds.ts
 *   remoteAgendaOdds): an unadvanced card in a bare remote keeps the pool's share where `live` (the caller's
 *   serverOdds.ts bareLiveThreat: the Corp could score from it on its next turn), so no agenda left bare is a free score
 *   (/mnt/project-files/adversarial/2026-12-14-bare-remote/findings.md).
 */
export function rootAgendaChance(state: GameState, p: HiddenPool, card: CardInstance, view: 'belief' | 'check', live = false): number {
  if (runnerRootKinds(state, card)?.upgradeOnly) return 0;
  if (card.advancementCounters > 0) return rootCounts(state, p).advanced[view];
  const odds = rootAgendaOdds(state, p, card);
  if (inBareRemote(state, card)) return view === 'belief' || !live ? odds * BARE_REMOTE_AGENDA_SHARE : odds;
  // Not upgrade-only and not bare: a remote with ice (a central root takes only upgrades)
  const ice = findInstalledCorpCard(state, card.instanceId)?.server.ice.length ?? 0;
  return ice >= ICED_REMOTE_MIN_ICE ? Math.min(1, odds * ICED_REMOTE_AGENDA_FACTOR) : odds;
}

/** Where the Corp's agendas are, for a facedown remote root card: rootAgendaChance's belief view. */
export const rootAgendaBelief = (state: GameState, p: HiddenPool, card: CardInstance): number => rootAgendaChance(state, p, card, 'belief');

/**
 * An unadvanced facedown remote root card: the chance it is an agenda, A / (U + k (A + S)) over the pool less the
 * advanced roots' expected cards (rootCounts; k facedown cards of one root share its one agenda or asset, 4.6.6e;
 * runnerRootKinds: none where the root allows only an upgrade, 3.6.1, 3.2.1, 3.3.1).
 */
export function rootAgendaOdds(state: GameState, p: HiddenPool, card: CardInstance): number {
  const fact = runnerRootKinds(state, card);
  if (fact?.upgradeOnly) return 0;
  const { agendas, assets, upgrades } = rootCounts(state, p);
  const k = 1 + (fact?.joint.length ?? 0);
  const share = upgrades + k * (agendas + assets);
  return share > 0 ? agendas / share : 0;
}

const meanOf = (xs: number[], fallback: number) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : fallback);

/**
 * The typical advancement and points of the pool's agendas (an advancement 3, 2-point agenda when the pool holds none).
 * Reads no card's keep, so a keep may read it (placedCounters.ts runnerAgendaMix) without pricing itself again.
 */
export function poolAgendaMean(p: HiddenPool): { agendaCost: number; agendaPoints: number } {
  const agendas = p.codes.map(c => getCardDefinition(c)).filter(d => d.type_code === 'agenda');
  return { agendaCost: Math.round(meanOf(agendas.map(d => d.advancement_cost ?? 3), 3)), agendaPoints: meanOf(agendas.map(d => d.agenda_points ?? 2), 2) };
}

/** What a facedown installed root card could be: the typical agenda (poolAgendaMean), and the mean `keep` of its assets and upgrades (the chance it is an agenda: rootAgendaChance). */
export function rootCardOdds(p: HiddenPool, keep: (code: string) => number): { agendaCost: number; agendaPoints: number; other: number } {
  const others = p.codes.map(c => getCardDefinition(c)).filter(d => d.type_code === 'asset' || d.type_code === 'upgrade');
  return { ...poolAgendaMean(p), other: meanOf(others.map(d => keep(d.code)), 1) };
}

/** The pool's traps (codes, by `isTrap`: serverOdds.ts owns what a trap is) and its agendas (count). */
export function poolTraps(p: HiddenPool, isTrap: (code: string) => boolean): { traps: string[]; agendas: number } {
  return { traps: p.codes.filter(isTrap), agendas: poolAgendas(p).length };
}

/** The pool's ice cards, by code (their readers read cardCode only). */
export function poolIce(p: HiddenPool): CardInstance[] {
  return p.codes.filter(c => typeOf(c) === 'ice').map(c => ({ instanceId: '', cardCode: c }) as CardInstance);
}

/**
 * The share of an unseen central card that `which` keeps (the tag punisher share of an HQ card): its non-ice codes, and its
 * ice codes at the central share of the pool's ice (centralBase), over the unseen central cards; in [0, 1].
 */
export function centralShare(p: HiddenPool, which: (code: string) => boolean): number {
  const { unseen, factor } = centralBase(p);
  const hits = p.codes.filter(which);
  const ice = hits.filter(c => typeOf(c) === 'ice').length;
  return share(hits.length - ice + ice * factor, unseen);
}

/** The Corp's own R&D: the chance a card of it is an agenda, those agendas' mean points (0 with none), and how many. */
export function corpRd(state: GameState): { odds: number; points: number; agendas: string[] } {
  const p = onePool(state, 'corp');
  const agendas = poolAgendas(p);
  const points = agendas.length ? agendas.reduce((n, c) => n + (getCardDefinition(c).agenda_points ?? 0), 0) / agendas.length : 0;
  return { odds: p.codes.length > 0 ? Math.min(1, agendas.length / p.codes.length) : 0, points, agendas };
}

/** The chance the first `k` cards of a random order of `n` hold none of `marked` given ones (hypergeometric; `marked` may be an expected count). Read by breakerOdds and the damage clock (damageClock handThreatOdds). */
export function noneFound(n: number, marked: number, k: number): number {
  let p = 1;
  for (let i = 0; i < k && p > 0; i++) p *= Math.max(0, n - marked - i) / (n - i);
  return p;
}

/**
 * The chance the first `k` cards of a random order of `n` hold at most `j` of `marked` given ones (hypergeometric, as
 * noneFound, whose j = 0 it is exactly; `marked` may be an expected count). Read by the damage clock's two-card term
 * (damageClock handThreatCounts).
 */
export function foundAtMost(n: number, marked: number, k: number, j: number): number {
  let p = noneFound(n, marked, k);
  for (let i = 1; i <= Math.min(j, k); i++) {
    // Exactly i: which i of the k draws, the i marked ones first, then none of the rest
    let first = 1;
    for (let t = 0; t < i; t++) first *= Math.max(0, marked - t) / (n - t);
    p += binomial(k, i) * first * noneFound(n - i, marked - i, k - i);
  }
  return Math.min(1, p);
}

const binomial = (k: number, i: number): number => {
  let c = 1;
  for (let t = 0; t < i; t++) c = (c * (k - t)) / (t + 1);
  return c;
};
