/**
 * Per-card attribution audit (code-health plan step 5, Gemini's idea): which parts of evaluate() each card moves, and
 * whether one card is credited by two buckets for one mechanic (a card entry pricing what a generic owner already prices,
 * the R-409 / R-395 class). Read-only: prices boards, changes nothing.
 *
 *   npx vite-node scripts/card-attribution/audit.ts -- [outDir] [--codes 33042,26062] [--grip 5,2]
 *
 * How it works
 * 1. Buckets: evaluate(state, side) = sideStrength(side) - sideStrength(other) (src/ai/evaluate.ts). The script rebuilds
 *    each side's strength from the same exported terms (credits, hand and clicks, points, the Corp's board split into ice,
 *    roots and the HQ-agenda exposure, the Corp's scored and identity counters, the Runner's tags, core damage, damage
 *    clock, rig split into breaker coverage, card terms and board plans) and stops if their sum is not evaluate's.
 * 2. Boards: one neutral starter board at the end of the Runner's turn, its clicks spent (Corp: rezzed ice on HQ, R&D and a remote, an empty remote;
 *    Runner: a grip of 5, no rig). Each card with an AI entry (src/ai/cards) is put on it where it lives: a Corp
 *    agenda unrezzed in the empty remote, an asset or upgrade rezzed there, ice rezzed on HQ, an operation in HQ; a Runner
 *    program, hardware or resource in the rig, an event in the grip; an identity as the side's identity. Every card is
 *    also put in its owner's hand.
 * 3. Mechanics: a card's declared facts (its entry's keys and synergy.gives themes) map it to mechanics a generic owner
 *    prices: damage (the damage clock), tags (the tag clock), access (the Corp's HQ-agenda exposure). For each, a driver
 *    moves the board the way that owner reads it: grip 5 -> 2, tags 0 -> the tag use's need (at least 1), 0 -> 2 agendas in
 *    HQ.
 * 4. Flag (a facedown agenda in the Runner's view has no own term: the pool prices it): with the card placed, the card's own bucket (where its placement lands: rig card terms, the Corp's roots or
 *    ice, a hand) AND the generic owner's bucket both respond to the driver, each net of the board's own response
 *    without the card. Both moving = the mechanic is credited twice, once by the entry's formula and once by the owner,
 *    unless one of the two is a reader the owner feeds (the report then says which). Either view counts.
 *
 * Output: <outDir>/attribution.json (every card: per placement and view, the bucket deltas against the empty board, and
 * each mechanic's own and owner responses) and <outDir>/report.md (flags first, then multi-bucket cards).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
// The whole AI first: it registers the ports (corpPortOwners.ts) the valuation layer reads
import '../../src/ai';
import { cardDef, createCardInstance, createInitialGameState, executeAction, getCardDefinition } from '../../src/core';
import type { GameState, SideCode } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { CARDS } from '../../src/ai/cards';
import type { CardAI } from '../../src/ai/cards';
import { SYNERGY } from '../../src/ai/cards';
import { coverageWorth, corpBoardValue, evaluate, handAndClicks, hqAgendasExposure, runnerRigValue, sideStrength, tagsWorth, damageClock } from '../../src/ai/evaluate';
import { iceWorth } from '../../src/ai/iceValues';
import { boardPlansWorth } from '../../src/ai/cardPlans';
import { countersWorth } from '../../src/ai/counterValues';
import { coreSlotWorth } from '../../src/ai/effectValues';
import { corpPointScale, pointValue, progress, sideCreditValue, RATES } from '../../src/ai/valueModel';
import { K } from '../../src/ai/params';
import { P } from '../../src/ai/pricing';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';

const args = process.argv.slice(2).filter(a => a !== '--');
const opt = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const outDir = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--'))) ?? '.quiet/card-attribution';
const onlyCodes = opt('codes')?.split(',');
/** The grip, then the damage driver's smaller grips (2: a clock step; 0: a certain hit is lethal, rule 10.4.4). */
const [GRIP_HIGH, ...GRIP_LOWS] = (opt('grip') ?? '5,2,0').split(',').map(Number);
/** A response under this (a fraction of a credit) is noise from memo order and rounding, not a price. */
const EPS = 0.25;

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
  const rig = runnerRigValue(state);
  const coverage = coverageWorth(state, state.runner.rig.programs);
  const plans = boardPlansWorth(state, 'runner');
  return {
    'runner.credits': sideCreditValue(state, 'runner', viewer),
    'runner.handClicks': handAndClicks(state, 'runner', viewer),
    'runner.points': pointValue(progress(state, 'runner')),
    'runner.tags': -tagsWorth(state, viewer),
    'runner.core': -coreSlotWorth(state) * state.runner.coreDamage,
    'runner.damage': -(damageClock(state) + lifeCards(state.runner.grip.length)),
    'runner.rig.coverage': coverage,
    'runner.rig.cards': rig - coverage - plans,
    'runner.rig.plans': plans,
  };
}

/** Both sides' terms in `view`'s evaluate, checked against evaluate itself. */
function breakdown(state: GameState, view: SideCode): Buckets {
  return inDecision(state, view, () =>
    asSide(view, () => {
      const out = { ...terms(state, 'corp', view), ...terms(state, 'runner', view) };
      const total = evaluate(state, view);
      if (Math.abs(total) >= 1000) return { ...out, gameEnd: total };
      const own = sideStrength(state, view, view) - sideStrength(state, view === 'corp' ? 'runner' : 'corp', view);
      const sum = Object.entries(out).reduce((n, [k, v]) => n + (k.startsWith(view) ? v : -v), 0);
      if (Math.abs(sum - total) > 1e-6 || Math.abs(own - total) > 1e-6) throw new Error(`breakdown ${sum} != evaluate ${total}: evaluate.ts sideStrength changed, update terms()`);
      return out;
    }),
  );
}

const minus = (a: Buckets, b: Buckets): Buckets => Object.fromEntries(Object.keys({ ...a, ...b }).map(k => [k, (a[k] ?? 0) - (b[k] ?? 0)]));
const round = (b: Buckets): Buckets => Object.fromEntries(Object.entries(b).filter(([, v]) => Math.abs(v) > 1e-9).map(([k, v]) => [k, Math.round(v * 100) / 100]));

// ---- the board ----

/** The boards: the same starter board with the Corp rich (5 credits) and broke (2: a Bladderwort-class card fires). */
const BOARDS: { name: string; corpCredits: number }[] = [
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
  // Clicks spent: the Runner can't draw back before the Corp's turn (effectValues.ts lifeGrip), so the grip is the clock's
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
}

const themes = (code: string): string[] => Object.keys(SYNERGY[code]?.gives ?? {});

function mechanicsOf(code: string, entry: CardAI): Mechanic[] {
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
      name: 'tags',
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
  return out;
}

/** A bucket's move as the Corp gains by it: a Corp term as it is, a Runner term negated (evaluate = mine - theirs). */
const forCorp = (bucket: string, v: number): number => (bucket.startsWith('corp') ? v : -v);

/** The bucket a card's own term lands in, by where it was put. */
function ownBucket(code: string, place: Place): string | null {
  const def = getCardDefinition(code);
  const side = def.side_code as SideCode;
  if (place === 'identity') return null;
  if (place === 'hand') return `${side}.handClicks`;
  if (side === 'runner') return 'runner.rig.cards';
  return def.type_code === 'ice' ? 'corp.board.ice' : 'corp.board.roots';
}

// ---- run ----

interface Response { board: string; view: SideCode; place: Place; own: number; owner: number }
interface Row {
  code: string;
  title: string;
  side: string;
  type: string;
  facts: string[];
  /** Bucket deltas against the board without the card, by place and view. */
  deltas: Record<string, Buckets>;
  mechanics: { name: string; owner: string; facts: string[]; responses: Response[]; flagged: boolean; handOver: boolean }[];
  error?: string;
}

const bases = BOARDS.map(b => ({ name: b.name, state: baseBoard(b.corpCredits) }));
const codes = (onlyCodes ?? Object.keys(CARDS)).filter(c => {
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
          responses.get(m.name)!.push({ board, view, place, own: own ? Math.round(response(own) * 100) / 100 : 0, owner: Math.round(response(m.owner) * 100) / 100 });
        }
      }
    }
    for (const m of mechs) {
      const rs = responses.get(m.name)!;
      // Same board, placement and view: the card's own term and the owner both move with the driver, toward the same side
      // (a double credit); toward opposite sides, one gives way to the other (a hand-over, R-409's keep beside the clock)
      const own = ownBucket(code, 'installed');
      const both = (r: Response) => r.place === 'installed' && Math.abs(r.own) > EPS && Math.abs(r.owner) > EPS;
      const flagged = !!own && rs.some(r => both(r) && forCorp(own, r.own) * forCorp(m.owner, r.owner) > 0);
      const handOver = !!own && rs.some(r => both(r) && forCorp(own, r.own) * forCorp(m.owner, r.owner) < 0);
      row.mechanics.push({ name: m.name, owner: m.owner, facts: m.facts, responses: rs, flagged, handOver });
    }
  } catch (e) {
    row.error = String((e as Error)?.message ?? e).slice(0, 300);
  }
  rows.push(row);
}
const seconds = Math.round((Date.now() - started) / 1000);

// ---- report ----

mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/attribution.json`, JSON.stringify({ grip: [GRIP_HIGH, ...GRIP_LOWS], eps: EPS, rows }, null, 1));

const fmt = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
const flagged = rows.flatMap(r => r.mechanics.filter(m => m.flagged).map(m => ({ r, m })));
const lines: string[] = [];
lines.push('# Per-card attribution audit', '');
lines.push(`Generated by scripts/card-attribution/audit.ts. ${rows.length} cards with an AI entry, ${seconds} s. Boards: starter decks, Runner's turn 3 with its clicks spent, grip ${GRIP_HIGH} (damage drivers: ${GRIP_LOWS.join(', ')}), Runner 5 credits, Corp ${BOARDS.map(b => `${b.corpCredits} (${b.name})`).join(' or ')}.`);
lines.push(`A flag: the card installed, its own bucket AND the mechanic's owner bucket both move with the driver toward the same side (each net of the board's own move, |x| > ${EPS}): the mechanic is credited twice. Numbers are evaluate() points in that view, own / owner (a Runner bucket's minus is the Corp's gain).`, '');
lines.push(`## Flags (${flagged.length})`, '');
lines.push('| Card | Code | Mechanic | Declared by | Own bucket move / owner move (installed; view) |', '|---|---|---|---|---|');
for (const { r, m } of flagged) {
  const rs = m.responses.filter(x => x.place === 'installed' && Math.abs(x.own) > EPS && Math.abs(x.owner) > EPS && forCorp(ownBucket(r.code, 'installed')!, x.own) * forCorp(m.owner, x.owner) > 0).map(x => `${fmt(x.own)} / ${fmt(x.owner)} (${x.board}, ${x.view})`);
  lines.push(`| ${r.title} | ${r.code} | ${m.name} -> ${m.owner} | ${m.facts.join(', ')} | ${rs.join('; ')} |`);
}
lines.push('', '## Hand-overs: card term and owner move toward opposite sides (one gives way to the other; check the two net out)', '');
const handOvers = rows.flatMap(r => r.mechanics.filter(m => m.handOver && !m.flagged).map(m => `${r.title} (${r.code}) ${m.name}`));
lines.push(handOvers.length ? handOvers.join('; ') : 'none');
lines.push('', '## Declared mechanic, owner moves, card term does not (the owner alone prices it: the intended shape)', '');
const ownerOnly = rows.flatMap(r => r.mechanics.filter(m => !m.flagged && m.responses.some(x => Math.abs(x.owner) > EPS)).map(m => `${r.title} (${r.code}) ${m.name}`));
lines.push(ownerOnly.length ? ownerOnly.join('; ') : 'none');
lines.push('', '## Declared mechanic, card term moves, owner does not (the entry prices it alone: check the owner reads the fact)', '');
const cardOnly = (ice: boolean) =>
  rows
    .filter(r => (r.type === 'ice') === ice)
    .flatMap(r => r.mechanics.filter(m => !m.flagged && !m.handOver && m.responses.some(x => x.place === 'installed' && Math.abs(x.own) > EPS) && !m.responses.some(x => Math.abs(x.owner) > EPS)).map(m => `${r.title} (${r.code}) ${m.name}`));
lines.push(`Not ice: ${cardOnly(false).join('; ') || 'none'}`, '');
lines.push(`Ice (expected: a subroutine's damage or tag is the run's price, iceWorth, not the standing clocks): ${cardOnly(true).join('; ') || 'none'}`);
lines.push('', '## Installed cards that move three or more buckets beyond their own (for reading, not flags)', '');
lines.push('| Card | Code | Board, view | Bucket moves |', '|---|---|---|---|');
for (const r of rows) {
  for (const [k, d] of Object.entries(r.deltas)) {
    if (!k.includes('/installed/')) continue;
    const own = ownBucket(r.code, 'installed');
    const others = Object.entries(d).filter(([b, v]) => b !== own && Math.abs(v) > EPS);
    if (others.length >= 3) lines.push(`| ${r.title} | ${r.code} | ${k.split('/')[0]}, ${k.split('/')[2]} | ${Object.entries(d).filter(([, v]) => Math.abs(v) > EPS).map(([b, v]) => `${b} ${fmt(v)}`).join(', ')} |`);
  }
}
const errors = rows.filter(r => r.error);
lines.push('', `## Errors (${errors.length})`, '');
for (const r of errors) lines.push(`- ${r.title} (${r.code}): ${r.error}`);
writeFileSync(`${outDir}/report.md`, lines.join('\n') + '\n');
console.log(`${rows.length} cards, ${flagged.length} flags, ${errors.length} errors, ${seconds} s -> ${outDir}/report.md`);
