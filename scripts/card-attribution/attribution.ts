/**
 * Per-card attribution audit (code-health plan step 5, Gemini's idea): which parts of evaluate() each card moves, and
 * whether one card is credited by two buckets for one mechanic (a card entry pricing what a generic owner already prices,
 * the R-409 / R-395 class). Read-only: prices boards, changes nothing.
 *
 * Library: auditCards(). The report: audit.ts (npx vite-node scripts/card-attribution/audit.ts -- [outDir] [--codes ..]
 * [--grip 5,2]). The shrink-only test on its flags: tests/cardAttribution.test.ts.
 *
 * How it works
 * 1. Buckets: evaluate(state, side) = sideStrength(side) - sideStrength(other) (src/ai/evaluate.ts). The script rebuilds
 *    each side's strength from the same exported terms (credits, hand and clicks, points, the Corp's board split into ice,
 *    roots and the HQ-agenda exposure, the Corp's scored and identity counters, the Runner's tags, core damage, damage
 *    clock, rig split into breaker coverage, the memory cards give (runnerEffect's muWorth term), card terms and board plans) and stops if their sum is not evaluate's.
 * 2. Boards: one neutral starter board at the end of the Runner's turn, its clicks spent (Corp: rezzed ice on HQ, R&D and a remote, an empty remote;
 *    Runner: a grip of 5, no rig). Each card with an AI entry (src/ai/cards) is put on it where it lives: a Corp
 *    agenda unrezzed in the empty remote, an asset or upgrade rezzed there, ice rezzed on HQ, an operation in HQ; a Runner
 *    program, hardware or resource in the rig, an event in the grip; an identity as the side's identity. Every card is
 *    also put in its owner's hand.
 * 3. Mechanics: a card's declared facts (its entry's keys, synergy.gives themes, its memory and keywords) map it to
 *    mechanics a generic owner prices, each with a driver that moves the board the way that owner reads it:
 *    - damage (the damage clock): grip 5 -> 2 and -> 0;
 *    - tags (the tag clock): 0 -> the tag use's need (at least 1);
 *    - access (the Corp's HQ-agenda exposure): 0 -> 2 agendas in HQ;
 *    - memory (runnerEffect's muWorth term): 0 -> 5 MU used;
 *    - income (the side's credit slide): the card's side to 0 credits. The slide prices no card of its own, so here the
 *      card's term moving with the driver flags by itself;
 *    - counters (countersWorth, inside the card's own term, so the own move is what the term moves beyond countersWorth's
 *      price of the counters placed): 2 counters of each declared type on the installed card;
 *    - coverage (coverageWorth): 4 rezzed ice of the type a breaker breaks on R&D. Report only: an icebreaker's own rig
 *      term is 0 (addRigCard), and the starter boards install no breaker for a support card's term to read.
 *    A mechanic's name keys its driver (the board without the card is priced once per name), so a driver that varies
 *    carries it in the name.
 * 4. Flag (a facedown agenda in the Runner's view has no own term: the pool prices it): with the card placed, the card's own bucket (where its placement lands: rig card terms, the Corp's roots or
 *    ice, a hand) AND the generic owner's bucket both respond to the driver, each net of the board's own response
 *    without the card. Both moving = the mechanic is credited twice, once by the entry's formula and once by the owner,
 *    unless one of the two is a reader the owner feeds (the report then says which). Either view counts.
 *
 * 5. Cards acting on ice (iceCreditedTwice): a card that makes the installed ice cheaper or dearer, on a board with breakers
 *    and more ice, must be worth the larger of its own term and what the ice's price moves by, not both.
 *
 * Output: <outDir>/attribution.json (every card: per placement and view, the bucket deltas against the empty board, and
 * each mechanic's own and owner responses) and <outDir>/report.md (flags first, then multi-bucket cards).
 */
// The whole AI first: it registers the ports (corpPortOwners.ts) the valuation layer reads
import '../../src/ai';
import { cardDef, createCardInstance, createInitialGameState, executeAction, getCardDefinition, getCardScript } from '../../src/core';
import { rezCost } from '../../src/core/engine/cardEffects';
import { breakerStrength, iceStrength, isIcebreaker } from '../../src/core/engine/ice';
import type { GameState, SideCode } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { CARDS } from '../../src/ai/cards';
import type { CardAI, CounterType } from '../../src/ai/cards';
import { SYNERGY } from '../../src/ai/cards';
import { coverageWorth, corpBoardValue, corpCardValue, evaluate, handAndClicks, hqAgendasExposure, runnerRigValue, sideStrength, tagsWorth, damageClock } from '../../src/ai/evaluate';
import { iceWorth } from '../../src/ai/iceValues';
import { boardPlansWorth } from '../../src/ai/cardPlans';
import { countersWorth } from '../../src/ai/counterValues';
import { muWorth } from '../../src/ai/effectValues';
import { coreSlotWorth } from '../../src/ai/damageClock';
import { profileOf } from '../../src/ai/cardProfiles';
import { corpPointScale, pointValue, progress, sideCreditValue, RATES } from '../../src/ai/valueModel';
import { K } from '../../src/ai/params';
import { P } from '../../src/ai/pricing';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';

/** The grip, then the damage driver's smaller grips (2: a clock step; 0: a certain hit is lethal, rule 10.4.4); set by auditCards. */
let GRIP_HIGH = 5;
let GRIP_LOWS = [2, 0];
/** A response under this (a fraction of a credit) is noise from memo order and rounding, not a price. */
export const EPS = 0.25;

type Buckets = Record<string, number>;

/** Lifecards as evaluate.ts writes it (not exported there): the first cards in the grip as life against damage. */
const lifeCards = (size: number): number => Math.min(size, RATES.handCoreCards) * (P(K.handCore) - P(K.drawnCard));

/** sideStrength's terms for `side`, as `viewer` prices them (evaluate.ts sideStrength, term for term). */
function terms(state: GameState, side: SideCode, viewer: SideCode): Buckets {
  if (side === 'corp') {
    const board = corpBoardValue(state, viewer);
    const ice = Object.values(state.corp.servers).reduce((n, s) => n + s.ice.reduce((m, c) => m + iceWorth(state, c, viewer), 0), 0);
    const hqExposure = hqAgendasExposure(state, viewer);
    return {
      'corp.credits': sideCreditValue(state, 'corp', viewer),
      'corp.handClicks': handAndClicks(state, 'corp', viewer),
      'corp.points': pointValue(progress(state, 'corp'), corpPointScale(viewer)),
      'corp.board.ice': ice,
      'corp.board.hqExposure': -hqExposure,
      // Root cards, agendas installed, Archives agendas and the remote exposure (corpBoardValue's rest)
      'corp.board.roots': board - ice + hqExposure,
      'corp.scoredCounters': state.corp.scoreArea.reduce((n, a) => n + countersWorth(state, a, 'agenda'), 0),
      'corp.identityCounters': countersWorth(state, state.corp.identity, 'power'),
    };
  }
  const rig = runnerRigValue(state, viewer);
  const coverage = coverageWorth(state, state.runner.rig.programs);
  const plans = boardPlansWorth(state, 'runner');
  // runnerEffect's memory term (the one owner of "+N MU", R-395) inside each rig card's own term
  const rigCards = [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources];
  const mu = rigCards.filter(c => !isIcebreaker(c) && !profileOf(c.cardCode)).reduce((n, c) => n + memoryOf(c.cardCode) * muWorth(state), 0);
  return {
    'runner.credits': sideCreditValue(state, 'runner', viewer),
    'runner.handClicks': handAndClicks(state, 'runner', viewer),
    'runner.points': pointValue(progress(state, 'runner')),
    'runner.tags': -tagsWorth(state, viewer),
    'runner.core': -coreSlotWorth(state) * state.runner.coreDamage,
    'runner.damage': -(damageClock(state, viewer) + lifeCards(state.runner.grip.length)),
    'runner.rig.coverage': coverage,
    'runner.rig.mu': mu,
    'runner.rig.cards': rig - coverage - plans - mu,
    'runner.rig.plans': plans,
  };
}

/** The memory a card gives (the engine's count, as runnerEffect reads it). */
const memoryOf = (code: string): number => getCardScript(code)?.modifiers?.memory ?? 0;

/** `fn` priced as `view` decides (the frame evaluate runs in). */
const inView = <T>(state: GameState, view: SideCode, fn: () => T): T => inDecision(state, view, () => asSide(view, fn));

/** Both sides' terms in `view`'s evaluate, checked against evaluate itself. */
function breakdown(state: GameState, view: SideCode): Buckets {
  return inView(state, view, () => {
    const out = { ...terms(state, 'corp', view), ...terms(state, 'runner', view) };
    const total = evaluate(state, view);
    if (Math.abs(total) >= 1000) return { ...out, gameEnd: total };
    const own = sideStrength(state, view, view) - sideStrength(state, view === 'corp' ? 'runner' : 'corp', view);
    const sum = Object.entries(out).reduce((n, [k, v]) => n + (k.startsWith(view) ? v : -v), 0);
    if (Math.abs(sum - total) > 1e-6 || Math.abs(own - total) > 1e-6) throw new Error(`breakdown ${sum} != evaluate ${total}: evaluate.ts sideStrength changed, update terms()`);
    return out;
  });
}

const minus = (a: Buckets, b: Buckets): Buckets => Object.fromEntries(Object.keys({ ...a, ...b }).map(k => [k, (a[k] ?? 0) - (b[k] ?? 0)]));
const round = (b: Buckets): Buckets => Object.fromEntries(Object.entries(b).filter(([, v]) => Math.abs(v) > 1e-9).map(([k, v]) => [k, Math.round(v * 100) / 100]));

// ---- the board ----

/** The boards: the same starter board with the Corp rich (5 credits) and broke (2: a Bladderwort-class card fires). */
export const BOARDS: { name: string; corpCredits: number }[] = [
  { name: 'rich', corpCredits: 5 },
  { name: 'broke', corpCredits: 2 },
];

function baseBoard(corpCredits: number): GameState {
  let s = createInitialGameState(deckGameSetup(1, 'syndicate-starter', 'catalyst-starter'));
  while (s.pendingPrompts.length > 0) {
    const p = s.pendingPrompts[0];
    s = executeAction(s, { type: 'RESOLVE_PROMPT', player: p.side, promptId: p.id, choice: { kind: 'mulligan', mulligan: false } });
  }
  s = structuredClone(s);
  const takeIce = () => {
    const i = s.corp.rd.findIndex(c => cardDef(c).type_code === 'ice');
    const [c] = s.corp.rd.splice(i, 1);
    c.isRezzed = true;
    return c;
  };
  s.corp.servers.hq.ice.push(takeIce());
  s.corp.servers.rd.ice.push(takeIce());
  s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Server 1', isRemote: true, ice: [takeIce()], root: [] };
  s.corp.servers['remote-2'] = { id: 'remote-2', name: 'Server 2', isRemote: true, ice: [], root: [] };
  // Neutral hands: no agenda in HQ (the access driver adds them), a grip of GRIP_HIGH
  for (const c of s.corp.hq.filter(c => cardDef(c).type_code === 'agenda')) {
    s.corp.hq.splice(s.corp.hq.indexOf(c), 1);
    s.corp.rd.push(c);
  }
  while (s.runner.grip.length > GRIP_HIGH) s.runner.stack.unshift(s.runner.grip.pop()!);
  while (s.runner.grip.length < GRIP_HIGH) s.runner.grip.push(s.runner.stack.shift()!);
  s.corp.credits = corpCredits;
  s.runner.credits = 5;
  s.turnNumber = 3;
  s.activePlayer = 'runner';
  s.phase = 'runner_turn';
  // Clicks spent: the Runner can't draw back before the Corp's turn (damageClock.ts lifeGrip), so the grip is the clock's
  s.runner.clicks = 0;
  s.corp.clicks = 0;
  return s;
}

type Place = 'hand' | 'installed' | 'identity';

/** `state` with `code` where it lives (`place`), as a new state; null where the card has no such place. */
function placed(base: GameState, code: string, place: Place): GameState | null {
  const s = structuredClone(base);
  const def = getCardDefinition(code);
  const side = def.side_code as SideCode;
  if (def.type_code === 'identity') {
    if (place !== 'identity') return null;
    const id = createCardInstance(s, code);
    id.isRezzed = true;
    s[side].identity = id;
    return s;
  }
  if (place === 'identity') return null;
  const card = createCardInstance(s, code);
  if (place === 'hand') {
    (side === 'corp' ? s.corp.hq : s.runner.grip).push(card);
    // Keep the grip size the damage driver reads: a card in the grip takes the place of the last one
    if (side === 'runner') s.runner.stack.unshift(s.runner.grip.shift()!);
    return s;
  }
  if (side === 'corp') {
    if (def.type_code === 'operation') return null;
    if (def.type_code === 'ice') {
      card.isRezzed = true;
      s.corp.servers.hq.ice.push(card);
    } else {
      card.isRezzed = def.type_code !== 'agenda';
      s.corp.servers['remote-2'].root.push(card);
    }
    return s;
  }
  if (def.type_code === 'event') return null;
  card.isRezzed = true;
  if (def.type_code === 'program') {
    s.runner.rig.programs.push(card);
    s.runner.memoryUnitsUsed += def.memory_cost ?? 0;
  } else if (def.type_code === 'hardware') s.runner.rig.hardware.push(card);
  else s.runner.rig.resources.push(card);
  return s;
}

// ---- mechanics: declared facts -> the generic owner's bucket and its driver ----

interface Mechanic {
  name: string;
  owner: string;
  /** The facts that declared it (for the report). */
  facts: string[];
  /** The board with the driver on. */
  drive: (s: GameState) => GameState;
  /**
   * The owner's price of the driver when it sits inside the card's own term (a counter on the card: countersWorth), as
   * the card's side gains, in `view`. The own response is then what the card's term moves beyond it.
   */
  inside?: (driven: GameState, view: SideCode) => number;
  /** The owner prices no card of its own, so the card's term moving with the driver flags by itself (income). */
  ownFlags?: true;
  /** In the report only, never a flag: the audit cannot show a double here (coverage: an icebreaker's own term is 0). */
  reportOnly?: true;
}

const themes = (code: string): string[] => Object.keys(SYNERGY[code]?.gives ?? {});

function mechanicsOf(code: string, entry: CardAI): Mechanic[] {
  const side = getCardDefinition(code).side_code as SideCode;
  const out: Mechanic[] = [];
  const has = (keys: (keyof CardAI)[]) => keys.filter(k => entry[k] !== undefined) as string[];
  const damageFacts = [
    ...has(['boardDamage', 'corpTurnDamage', 'damageAtOnce', 'successRunDamage', 'stealDamage', 'corpTurnCore']),
    ...(entry.accessHit?.damage ? ['accessHit.damage'] : []),
    ...(entry.holdFacts?.rezDuringRun?.netDamage ? ['holdFacts.rezDuringRun.netDamage'] : []),
    ...(entry.runFacts?.stealToll?.damage || entry.runFacts?.trashToll?.damage ? ['runFacts toll damage'] : []),
    ...(themes(code).includes('damage') ? ['synergy.gives.damage'] : []),
  ];
  if (damageFacts.length) {
    for (const low of GRIP_LOWS) {
      out.push({
        name: `damage (grip ${low})`,
        owner: 'runner.damage',
        facts: damageFacts,
        drive: s => {
          const d = structuredClone(s);
          while (d.runner.grip.length > low) d.runner.stack.unshift(d.runner.grip.pop()!);
          return d;
        },
      });
    }
  }
  const tagFacts = [...has(['tagUse', 'tagClear']), ...(entry.accessHit?.tags ? ['accessHit.tags'] : []), ...(themes(code).includes('tags') ? ['synergy.gives.tags'] : [])];
  if (tagFacts.length) {
    const n = Math.max(1, entry.tagUse?.needs ?? 1);
    out.push({
      name: `tags (${n})`,
      owner: 'runner.tags',
      facts: tagFacts,
      drive: s => {
        const d = structuredClone(s);
        d.runner.tags = n;
        return d;
      },
    });
  }
  const accessFacts = [...has(['breachAccess', 'abilityBreach', 'arrangeInstead']), ...themes(code).filter(t => t === 'hq' || t === 'rd').map(t => `synergy.gives.${t}`)];
  if (accessFacts.length) {
    out.push({
      name: 'access',
      owner: 'corp.board.hqExposure',
      facts: accessFacts,
      drive: s => {
        const d = structuredClone(s);
        for (let i = 0; i < 2; i++) {
          const at = d.corp.rd.findIndex(c => cardDef(c).type_code === 'agenda');
          if (at >= 0) d.corp.hq.push(d.corp.rd.splice(at, 1)[0]);
        }
        return d;
      },
    });
  }
  const incomeFacts = [...has(['turnIncome', 'dividends', 'scoreCredits']), ...(themes(code).includes('econ') ? ['synergy.gives.econ'] : [])];
  if (incomeFacts.length) {
    out.push({
      name: `income (${side})`,
      ownFlags: true,
      owner: `${side}.credits`,
      facts: incomeFacts,
      // The card's own side broke: the credit slide's steep end, where a credit is worth most
      drive: s => {
        const d = structuredClone(s);
        d[side].credits = 0;
        return d;
      },
    });
  }
  // A profiled card's hosted credits are its payout's (runnerCardValue, corpCardWorth), not countersWorth's; agenda
  // counters are priced in the score area (sideStrength's scored counters), and no board here scores the card
  const counterTypes = [...new Set([...Object.keys(entry.counters ?? {}), ...Object.keys(entry.counterFormulas ?? {})])].filter(
    t => !(t === 'credit' && profileOf(code)) && t !== 'agenda',
  ) as CounterType[];
  if (counterTypes.length) {
    const onCard = (d: GameState) => [...d.corp.servers['remote-2'].root, ...d.corp.servers.hq.ice, ...d.runner.rig.programs, ...d.runner.rig.hardware, ...d.runner.rig.resources].find(c => c.cardCode === code);
    out.push({
      name: `counters (${counterTypes.join(', ')})`,
      owner: `${side}.counters`,
      facts: counterTypes.map(t => `counters.${t}`),
      // Two counters of each declared type on the installed card (a card in hand is left as it is)
      drive: s => {
        const d = structuredClone(s);
        const card = onCard(d);
        if (card) for (const t of counterTypes) card.tokens[t] = (card.tokens[t] ?? 0) + 2;
        return d;
      },
      inside: (driven, view) => {
        const card = onCard(driven)!;
        return inView(driven, view, () => counterTypes.reduce((n, t) => n + countersWorth(driven, card, t), 0));
      },
    });
  }
  const breakerFacts = [
    ...(entry.runFacts?.breaker ? ['runFacts.breaker'] : []),
    ...(themes(code).includes('breakers') ? ['synergy.gives.breakers'] : []),
    ...(/\bIcebreaker\b/.test(getCardDefinition(code).keywords ?? '') ? ['Icebreaker'] : []),
  ];
  if (breakerFacts.length) {
    // The type the card breaks (its keyword), else sentry: four more rezzed ice of it on R&D tilt the ice the Runner expects
    // to meet (iceTypeOdds, a share of the types) toward it, and with it each covered type's worth
    const kw = getCardDefinition(code).keywords ?? '';
    const type = /Fracter/.test(kw) ? 'barrier' : /Decoder/.test(kw) ? 'code gate' : 'sentry';
    const ice = { barrier: '30055', 'code gate': '30074', sentry: '26101' }[type]; // Ping, Whitespace, Drafter
    out.push({
      name: `coverage (${type})`,
      reportOnly: true,
      owner: 'runner.rig.coverage',
      facts: breakerFacts,
      drive: s => {
        const d = structuredClone(s);
        for (let i = 0; i < 4; i++) {
          const c = createCardInstance(d, ice);
          c.isRezzed = true;
          d.corp.servers.rd.ice.push(c);
        }
        return d;
      },
    });
  }
  const memory = memoryOf(code);
  if (memory > 0) {
    out.push({
      name: 'memory',
      owner: 'runner.rig.mu',
      facts: [`modifiers.memory ${memory}`],
      // The programs installed need more than the base 4 MU: muWorth doubles
      drive: s => {
        const d = structuredClone(s);
        d.runner.memoryUnitsUsed = 5;
        return d;
      },
    });
  }
  return out;
}

/** A bucket's move as the Corp gains by it: a Corp term as it is, a Runner term negated (evaluate = mine - theirs). */
export const forCorp = (bucket: string, v: number): number => (bucket.startsWith('corp') ? v : -v);

/** The bucket a card's own term lands in, by where it was put. */
export function ownBucket(code: string, place: Place): string | null {
  const def = getCardDefinition(code);
  const side = def.side_code as SideCode;
  if (place === 'identity') return null;
  if (place === 'hand') return `${side}.handClicks`;
  if (side === 'runner') return 'runner.rig.cards';
  return def.type_code === 'ice' ? 'corp.board.ice' : 'corp.board.roots';
}

// ---- run ----

export interface Response { board: string; view: SideCode; place: Place; own: number; owner: number }
export interface Row {
  code: string;
  title: string;
  side: string;
  type: string;
  facts: string[];
  /** Bucket deltas against the board without the card, by place and view. */
  deltas: Record<string, Buckets>;
  mechanics: { name: string; owner: string; facts: string[]; responses: Response[]; flagged: boolean; handOver: boolean; ownFlags?: true }[];
  error?: string;
}

export interface AuditResult { rows: Row[]; seconds: number; grips: number[] }

/** Audit every card with an AI entry (or `codes`) on the neutral boards; `grips`: the grip, then the damage driver's grips. */
export function auditCards(opts: { codes?: string[]; grips?: number[] } = {}): AuditResult {
  [GRIP_HIGH, ...GRIP_LOWS] = opts.grips ?? [5, 2, 0];
  const bases = BOARDS.map(b => ({ name: b.name, state: baseBoard(b.corpCredits) }));
  const codes = (opts.codes ?? Object.keys(CARDS)).filter(c => {
    try {
      return !!getCardDefinition(c);
    } catch {
      return false;
    }
  });
  const cache = new Map<string, Buckets>();
  /** The breakdown of a board without the card (keyed by driver), priced once. */
  const bareOf = (key: string, s: GameState, view: SideCode) => {
    const k = `${key}:${view}`;
    if (!cache.has(k)) cache.set(k, breakdown(s, view));
    return cache.get(k)!;
  };

  const rows: Row[] = [];
  const started = Date.now();
  for (const code of codes) {
    const entry = CARDS[code];
    const def = getCardDefinition(code);
    const facts = Object.keys(entry).filter(k => k !== 'synergy').concat(themes(code).map(t => `gives.${t}`));
    const row: Row = { code, title: def.title, side: def.side_code, type: def.type_code, facts, deltas: {}, mechanics: [] };
    try {
      const places: Place[] = def.type_code === 'identity' ? ['identity'] : ['hand', 'installed'];
      const mechs = mechanicsOf(code, entry);
      const responses = new Map<string, Response[]>(mechs.map(m => [m.name, []]));
      for (const { name: board, state: base } of bases)
      for (const place of places) {
        const withCard = placed(base, code, place);
        if (!withCard) continue;
        for (const view of ['corp', 'runner'] as SideCode[]) {
          const bare = bareOf(`${board}:base`, base, view);
          const card = breakdown(withCard, view);
          row.deltas[`${board}/${place}/${view}`] = round(minus(card, bare));
          // A facedown card in the Runner's view is priced as the pool (hiddenPool.ts), never by its own entry: no own term
          const hidden = view === 'runner' && place === 'installed' && def.type_code === 'agenda';
          const own = hidden ? null : ownBucket(code, place);
          for (const m of mechs) {
            const bareOn = bareOf(`${board}:${m.name}`, m.drive(base), view);
            const cardOn = breakdown(m.drive(withCard), view);
            const response = (bucket: string) => (cardOn[bucket] ?? 0) - (card[bucket] ?? 0) - ((bareOn[bucket] ?? 0) - (bare[bucket] ?? 0));
            const ownMove = own ? response(own) : 0;
            const inside = m.inside && place === 'installed' ? m.inside(m.drive(withCard), view) : undefined;
            const ownerMove = inside ?? response(m.owner);
            responses.get(m.name)!.push({ board, view, place, own: Math.round((ownMove - (inside ?? 0)) * 100) / 100, owner: Math.round(ownerMove * 100) / 100 });
          }
        }
      }
      for (const m of mechs) {
        const rs = responses.get(m.name)!;
        // Same board, placement and view: the card's own term and the owner both move with the driver, toward the same side
        // (a double credit); toward opposite sides, one gives way to the other (a hand-over, R-409's keep beside the clock)
        const own = ownBucket(code, 'installed');
        const both = (r: Response) => r.place === 'installed' && Math.abs(r.own) > EPS && Math.abs(r.owner) > EPS;
        // An owner that prices no card of its own (the credit slide) cannot move with the card: there the card's term moving
        // with the driver is the flag (a reader of the owner, listed by the test, or a second price of it)
        const ownMoves = (r: Response) => r.place === 'installed' && Math.abs(r.own) > EPS;
        const flagged =
          !!own && !m.reportOnly && (m.ownFlags ? rs.some(ownMoves) : rs.some(r => both(r) && forCorp(own, r.own) * forCorp(m.owner, r.owner) > 0));
        const handOver = !!own && !m.ownFlags && rs.some(r => both(r) && forCorp(own, r.own) * forCorp(m.owner, r.owner) < 0);
        row.mechanics.push({ name: m.name, owner: m.owner, facts: m.facts, responses: rs, flagged, handOver, ...(m.ownFlags ? { ownFlags: true as const } : {}) });
      }
    } catch (e) {
      row.error = String((e as Error)?.message ?? e).slice(0, 300);
    }
    rows.push(row);
  }
  const seconds = Math.round((Date.now() - started) / 1000);
  return { rows, seconds, grips: [GRIP_HIGH, ...GRIP_LOWS] };
}

// ---- cards acting on the installed ice ----

/** The boards such a card needs: a full set of breakers and a lone decoder, a rezzed host on HQ (a code gate, then a barrier), a remote with advanced rezzed ice and a facedown one. */
const BUSY = { rigs: [{ breakers: ['30005', '30006', '30015'], host: '30074' }, { breakers: ['30005'], host: '30072' }], runnerCredits: 10, advanced: '30072', facedown: '30038', corpCredits: [1, 2, 3, 4, 5, 6, 8] };

function busyBoard(corpCredits: number, { breakers, host }: (typeof BUSY.rigs)[number]): GameState {
  const s = baseBoard(corpCredits);
  const add = (list: GameState['corp']['hq'], code: string, rezzed: boolean, advanced = 0) => {
    const card = createCardInstance(s, code);
    card.isRezzed = rezzed;
    card.advancementCounters = advanced;
    list.push(card);
  };
  for (const breaker of breakers) add(s.runner.rig.programs, breaker, true);
  s.runner.credits = BUSY.runnerCredits;
  add(s.corp.servers.hq.ice, host, true);
  add(s.corp.servers['remote-2'].ice, BUSY.advanced, true, 2);
  add(s.corp.servers['remote-2'].ice, BUSY.facedown, false);
  return s;
}

/** What the engine says of the installed ice and the breakers that meet it: strengths and rez costs. */
const iceFacts = (s: GameState): string =>
  JSON.stringify([...Object.values(s.corp.servers).flatMap(v => v.ice.map(c => [iceStrength(s, c), rezCost(s, c)])), ...s.runner.rig.programs.filter(isIcebreaker).map(c => breakerStrength(s, c))]);

export interface IceCredit { code: string; title: string; view: SideCode; own: number; ice: number; credit: number }

/**
 * Installed cards the board credits twice for what they do to the installed ice: the ice's price moves with the card, its
 * own term pays as well, and the board counts more than the larger of the two. Every asset, upgrade, resource, hardware and
 * program with an AI entry is put on the busy boards, a trojan on HQ's outer ice (with a virus counter if it uses them), a Corp card rezzed behind the advanced
 * ice; read are those that act on ice by the engine (iceFacts) or sit on it, but for the icebreakers (own term 0; their
 * cover is priced beside the ice). An asset the ice only protects raises its price too: that is not the asset's effect.
 */
export function iceCreditedTwice(codes: string[] = Object.keys(CARDS)): { moved: IceCredit[]; twice: IceCredit[] } {
  const moved = new Map<string, IceCredit>();
  const twice = new Map<string, IceCredit>();
  for (const base of BUSY.rigs.flatMap(rig => BUSY.corpCredits.map(credits => busyBoard(credits, rig)))) {
    const host = base.corp.servers.hq.ice.at(-1)!.instanceId;
    const facts = iceFacts(base);
    const bare = { corp: breakdown(base, 'corp'), runner: breakdown(base, 'runner') };
    for (const code of codes) {
      let def;
      try {
        def = getCardDefinition(code);
      } catch {
        continue;
      }
      if (!['asset', 'upgrade', 'program', 'hardware', 'resource'].includes(def.type_code)) continue;
      const s = placed(base, code, 'installed')!;
      const card = [...s.corp.servers['remote-2'].root, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find(c => c.cardCode === code)!;
      if (isIcebreaker(card)) continue;
      if (getCardScript(code)?.installsOnIce) {
        card.hostedOnId = host;
        if (CARDS[code].counters?.virus) card.tokens.virus = 1;
      }
      else if (iceFacts(s) === facts) continue;
      for (const view of ['corp', 'runner'] as SideCode[]) {
        const d = minus(breakdown(s, view), bare[view]);
        const board = d['corp.board.ice'] + d['corp.board.roots'];
        const corp = def.side_code === 'corp';
        const own = corp ? inView(s, view, () => corpCardValue(card, s, view)) : d['runner.rig.cards'];
        const ice = corp ? d['corp.board.ice'] : -d['corp.board.ice'];
        const credit = corp ? board : d['runner.rig.cards'] - board;
        if (own <= EPS || ice <= EPS) continue;
        const row = { code, title: def.title, view, own, ice, credit };
        moved.set(code, row);
        if (credit > Math.max(own, ice) + EPS) twice.set(code, row);
      }
    }
  }
  return { moved: [...moved.values()], twice: [...twice.values()] };
}

/** A card's mechanics credited twice (own and owner bucket toward the same side), as `code mechanic` keys. */
export const flagKeys = (rows: Row[]): string[] => rows.flatMap(r => r.mechanics.filter(m => m.flagged).map(m => `${r.code} ${m.name}`));
