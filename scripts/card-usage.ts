/**
 * The per-card usage report (Jeff, 2026-11-05, thread "Find why AI card valuation misses cards"):
 * self-play games over every deck, counting for each card how often it started a turn playable
 * (in hand and legal to play or install, or installed and legal to rez for the Corp) and was
 * still unplayed when the turn ended, and how often that was on a turn the side clicked for a
 * credit instead. A card the AI holds while clicking for credits is one its valuation misses:
 * Sure Gamble, Transfer of Wealth, S-Dobrado and Maintenance Access were all found that way.
 * Static checks can't see this (tests/valueAudit.test.ts, tests/useAudit.test.ts); this can.
 *
 *   SHARD=i/n npx vite-node scripts/card-usage.ts -- [games per pairing] [normal|hard] > out.json
 *   node scripts/card-usage-sum.mjs out*.json
 * On GitHub Actions: AI batch, script card-usage (games 1 is about 1,300 games).
 * Decks: the sample and starter decks, the beta picker's one deck per identity and the test-only
 * NetrunnerDB decks (every set). DECKS=<prefixes> narrows them; PLAN_OFF as in corp-losses.ts.
 * USAGE_SET=<pack codes> (an env variable or a KEY=VALUE argument; a new set's step 6, RULE-SET-STEP-6) also counts, for each card of those packs, its uses
 * (plays, installs, rezzes; ability uses and answers to its prompts), the turns it started in play (installed; rezzed for the Corp: how often its
 * trigger could come up) and the log lines that name it (how often an effect of it resolved). card-usage-sum.mjs prints them.
 */
import { ALL_CARDS, createInitialGameState, cardDef, getLegalActions, GameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { ALL_DECKS } from './nsg-sample-decks';
import { IDENTITY_TEST_DECKS } from '../src/data/testDecks/identityDecks';
import { NRDB_TEST_DECKS } from './nrdb-test-decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { STARTUP_POOL_DECKS } from '../src/data/testDecks/startupPool';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { tuning } from '../src/ai/synergy';
import { readArgs } from './untangle/trees';

// KEY=VALUE arguments (ai-script passes ARGS only): USAGE_SET=ms,df,ur, DECKS=..., PLAN_OFF=...
readArgs();

for (const key of (process.env.PLAN_OFF ?? '').split(',').filter(Boolean)) {
  const [name, side] = key.split('.');
  const plan = tuning.plan as Record<string, unknown>;
  if (side) plan[name] = { ...(plan[name] as object), [side]: false };
  else plan[name] = false;
}
const [gamesArg, levelArg] = process.argv.slice(2).filter(a => a !== '--' && !a.includes('='));
const games = Number(gamesArg ?? 1);
const level = (levelArg ?? 'normal') as 'normal' | 'hard';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const prefixes = (process.env.DECKS ?? '').split(',').filter(Boolean);
const seen = new Set<string>();
// the full-Standard pool (std-) and the Startup pool (su-) play only when DECKS names them, so a default count keeps its old deals and seeds
const pool = [...ALL_DECKS, ...IDENTITY_TEST_DECKS, ...NRDB_TEST_DECKS, ...(prefixes.includes('std-') ? STANDARD_POOL_DECKS : []), ...(prefixes.includes('su-') ? STARTUP_POOL_DECKS : [])].filter(d => !seen.has(d.id) && seen.add(d.id) && (prefixes.length === 0 || prefixes.some(p => d.id.startsWith(p))));

type Side = 'corp' | 'runner';
/**
 * By card code: [turns it started playable, turns it was still unplayed at the end, of those the turns the side clicked for a credit,
 * copies ever playable, of those the copies never played by the game's end; of those, discarded to hand size, lost otherwise
 * (damage, a card's effect), still in hand when the game ended]. Holding a card for a better turn is fine (Jeff,
 * 2026-11-05: "sometimes the runner holding a card for later instead of spending it is fine"); a copy never played at all is the miss.
 */
const held: Record<string, number[]> = {};
/** USAGE_SET cards by code: [plays/installs/rezzes, ability uses and answers to its prompts, turns started in play, log lines naming it]. */
const usage: Record<string, number[]> = {};
const usageSet = new Set((process.env.USAGE_SET ?? '').split(',').filter(Boolean));
const usageCards = ALL_CARDS.filter(c => usageSet.has(c.pack_code));
const usageCodes = new Set(usageCards.map(c => c.code));
for (const code of usageCodes) usage[code] = [0, 0, 0, 0];
const bump = (code: string, i: number) => usageCodes.has(code) && usage[code][i]++;
const inPlayCodes = (s: GameState): string[] => [
  ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources, s.runner.identity,
  ...Object.values(s.corp.servers).flatMap(sv => [...sv.ice, ...sv.root]).filter(c => c.isRezzed), s.corp.identity,
].filter(Boolean).map(c => c.cardCode);
let played = 0, corpWins = 0, crashed = 0;

const PLAYS = new Set(['PLAY_OPERATION_OR_EVENT', 'INSTALL_CARD', 'REZ_CARD']);
const playableIds = (s: GameState, side: Side) =>
  new Set(getLegalActions(s, side).filter(a => PLAYS.has(a.type)).map(a => (a as { cardInstanceId: string }).cardInstanceId));
/** Cards a side could play this turn: the Runner's grip; the Corp's operations, and its unrezzed installed cards (not agendas). */
const candidates = (s: GameState, side: Side) =>
  side === 'runner'
    ? s.runner.grip
    : [...s.corp.hq.filter(c => cardDef(c).type_code === 'operation'), ...Object.values(s.corp.servers).flatMap(sv => sv.root).filter(c => !c.isRezzed)];
const inPlayInstances = (s: GameState) => [
  ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources,
  ...Object.values(s.corp.servers).flatMap(sv => [...sv.ice, ...sv.root]),
];
const stillUnplayed = (s: GameState, side: Side, id: string) =>
  side === 'runner' ? s.runner.grip.some(c => c.instanceId === id) : s.corp.hq.some(c => c.instanceId === id) || Object.values(s.corp.servers).some(sv => sv.root.some(c => c.instanceId === id && !c.isRezzed));

let seed = 9000, deal = 0;
for (const c of pool.filter(d => d.side === 'corp')) for (const r of pool.filter(d => d.side === 'runner')) for (let g = 0; g < games; g++) {
  seed++;
  if (deal++ % shards !== shard) continue;
  const agent = (side: Side) => createAgent(side, level, level === 'hard' ? { samples: 6, candidates: 3, seed } : {});
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, c, r)), { corp: agent('corp'), runner: agent('runner') });
  let start: Map<string, string> | null = null;
  let side: Side = 'corp';
  let creditClick = false;
  /** Copies seen playable this game, and the ones played since. */
  const everPlayable = new Map<string, string>();
  const usedIds = new Set<string>();
  /** How an unplayed copy left the hand: 'size' (discarded to hand size) or 'lost' (damage, an effect). */
  const fate = new Map<string, 'size' | 'lost'>();
  const inHand = (s: GameState, id: string) => s.runner.grip.some(c => c.instanceId === id) || s.corp.hq.some(c => c.instanceId === id);
  try {
    for (let steps = 0; steps < 4000 && gr.state.turnNumber <= 80; steps++) {
      const before = gr.state;
      const active = before.activePlayer as Side;
      // A turn's first quiet moment with most clicks left: what it could play now
      if (!start && !before.activeRun && before.pendingPrompts.length === 0 && before[active].clicks >= 3) {
        side = active;
        const ok = playableIds(before, active);
        start = new Map(candidates(before, active).filter(x => ok.has(x.instanceId) && cardDef(x).type_code !== 'agenda').map(x => [x.instanceId, x.cardCode]));
        for (const [id, code] of start) everPlayable.set(id, code);
      }
      const turnBefore = `${before.turnNumber}-${before.activePlayer}`;
      if (!gr.step()) break;
      const after = gr.state;
      if (gr.last && PLAYS.has(gr.last.type)) usedIds.add((gr.last as { cardInstanceId: string }).cardInstanceId);
      if (usageCodes.size) {
        const last = gr.last as { type: string; cardInstanceId?: string } | null;
        const usedCard = last?.cardInstanceId ? [...before.runner.grip, ...before.corp.hq, ...inPlayInstances(before)].find(c => c.instanceId === last.cardInstanceId) : undefined;
        if (usedCard && last && PLAYS.has(last.type)) bump(usedCard.cardCode, 0);
        if (usedCard && last?.type === 'USE_ABILITY') bump(usedCard.cardCode, 1);
        const asked = (before.pendingPrompts[0] as { source?: { cardCode?: string } } | undefined)?.source?.cardCode;
        if (last?.type === 'RESOLVE_PROMPT' && asked) bump(asked, 1);
        if (`${after.turnNumber}-${after.activePlayer}` !== turnBefore) for (const code of inPlayCodes(after)) bump(code, 2);
        const lastId = before.log.at(-1)?.id;
        const from = lastId ? after.log.findIndex(e => e.id === lastId) + 1 : 0;
        for (const e of after.log.slice(from)) for (const c of usageCards) if (e.cardCode === c.code || e.message.includes(c.title.split(':')[0])) bump(c.code, 3);
      }
      const handSize = gr.last?.type === 'RESOLVE_PROMPT' && (before.pendingPrompts[0] as { kind?: string } | undefined)?.kind === 'discard';
      for (const id of everPlayable.keys()) if (!usedIds.has(id) && !fate.has(id) && inHand(before, id) && !inHand(after, id)) fate.set(id, handSize ? 'size' : 'lost');
      if (before.activePlayer === side && !before.activeRun && after[side].credits - before[side].credits === 1 && before[side].clicks - after[side].clicks === 1) creditClick = true;
      if (start && before.activePlayer === side && after.activePlayer !== side) {
        for (const [id, code] of start) {
          const h = (held[code] ??= [0, 0, 0, 0, 0, 0, 0, 0]);
          h[0]++;
          if (stillUnplayed(after, side, id)) {
            h[1]++;
            if (creditClick) h[2]++;
          }
        }
        start = null;
        creditClick = false;
      }
    }
  } catch (err) {
    crashed++;
    console.error(`deal ${seed}: ${err}`);
    continue;
  }
  for (const [id, code] of everPlayable) {
    const h = (held[code] ??= [0, 0, 0, 0, 0, 0, 0, 0]);
    while (h.length < 8) h.push(0);
    h[3]++;
    if (!usedIds.has(id)) {
      h[4]++;
      const f = fate.get(id);
      h[f === 'size' ? 5 : f === 'lost' ? 6 : 7]++;
    }
  }
  played++;
  if (gr.state.winner === 'corp') corpWins++;
}
console.log(JSON.stringify({ games: played, corpWins, crashed, held, ...(usageCodes.size ? { usage } : {}) }));
