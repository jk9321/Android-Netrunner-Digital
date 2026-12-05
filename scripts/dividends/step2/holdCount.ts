/**
 * Dividends step 2, step 0 (netrunner-ai/fixes/dividends-step2/step0.md): should the Corp hold a Dividends agenda over the
 * Runner's turn on a strong remote? A count only: nothing in src is changed, the games are this checkout's own self-play.
 *
 * Window: a Corp main-phase pick that scores a Dividends agenda at or past its requirement (step 1 scores it, so this is the
 * board just before that score), once per agenda. At that board:
 *  - the hold: serverHold(board, its server, 'runnerTurn') (corp/hold.ts, registry "what holds a server": the walk of the
 *    Runner's next turn from public facts, its money from installed cards and clicks, never its grip), with the Corp's
 *    credits now plus 1 a click left (it ends its turn instead of scoring, clicking for credits). Bucketed: certain = holds
 *    with 4 extra credits granted to the Runner's run (CHECK.runnerExtra, an unseen economy card such as Sure Gamble's
 *    net 4), likely = holds at 0 extra but not at 4, open = does not hold.
 *  - what a hold buys: next turn's advances a = min(the Corp's clicks, its credits then after the holding rez set),
 *    each a Dividends excess (x perExcess counters), priced by today's counter worth on the scored board
 *    (countersWorth(agenda with k + a*N) - countersWorth(agenda with k)), less a x (click + 1 credit); against the steal's
 *    price on that board (corp/pools.ts stealPrice of the agenda's points). Break-even steal chance = net / stealPrice.
 *  - the rate: windows a game by Corp deck; whether the counter's use has a target on the board (step 1's `useful`).
 *  - the time: ms of the hold read per window (the cost if the hold were asked at every such window).
 * Also counted: each Corp main-phase board with a Dividends agenda at/past its requirement that ended the turn unscored.
 *
 *   npx vite-node scripts/dividends/step2/holdCount.ts -- POOL=batch,nrdb SHARD=0/4 MAX_MIN=200 > out.jsonl
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { CardInstance, GameAction, GameState } from '../../../src/core';
import { activePrompt, advancementRequirement, cardDef, createInitialGameState, getLegalActions } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { createAgent, GameRunner } from '../../../src/ai';
import { CARDS } from '../../../src/ai/cards';
import { CHECK, serverHold } from '../../../src/ai/corp/hold';
import { stealPrice } from '../../../src/ai/corp/pools';
import { countersWorth } from '../../../src/ai/counterValues';
import { asSide, P } from '../../../src/ai/pricing';
import { K } from '../../../src/ai/params';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { aiCacheClears } from '../../cache-clears';
import { dealsOf, readArgs } from '../../untangle/trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 200);
const EXTRA = Number(process.env.EXTRA ?? 4);
const started = Date.now();
const elapsed = () => (Date.now() - started) / 60000;
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const perExcess = (code: string): number => CARDS[code]?.dividends ?? 0;
const deckHasDiv = (deck: any): boolean => Object.keys(deck.cards ?? {}).some(title => Object.entries(CARDS).some(([code, c]) => (c as any).dividends > 0 && titleOf(code) === title));
const titleOf = (code: string): string => cardDef({ cardCode: code } as CardInstance)?.title ?? '';

/** Step 1's lockstep `useful`: whether a Dividends counter's use does anything on this board. */
function useful(s: GameState, code: string): boolean {
  const roots = Object.values(s.corp.servers).flatMap(v => v.root);
  switch (code) {
    case '35049':
      return roots.some(c => (cardDef(c).type_code === 'agenda' && (c.advancementCounters ?? 0) < advancementRequirement(s, c)) || /advancement counter/i.test((cardDef(c) as any).stripped_text ?? ''));
    case '35038':
      return [...s.corp.archives.faceUp, ...s.corp.archives.faceDown].some(c => !['operation', 'agenda'].includes(cardDef(c).type_code));
    case '35059':
      return s.corp.rd.some(c => cardDef(c).type_code === 'operation');
    default:
      return s.corp.rd.length > 0;
  }
}

const serverOf = (s: GameState, id: string): string | null => Object.values(s.corp.servers).find(v => v.root.some(c => c.instanceId === id))?.id ?? null;

/** The board with the agenda scored holding `n` agenda counters (a copy; only countersWorth reads it). */
function scoredWith(s: GameState, agenda: CardInstance, n: number): { board: GameState; card: CardInstance } {
  const card = { ...agenda, tokens: { ...agenda.tokens, agenda: n }, advancementCounters: 0 } as CardInstance;
  const servers = Object.fromEntries(Object.entries(s.corp.servers).map(([k, v]) => [k, { ...v, root: v.root.filter(c => c.instanceId !== agenda.instanceId) }]));
  return { board: { ...s, corp: { ...s.corp, servers, scoreArea: [...s.corp.scoreArea, card] } } as GameState, card };
}

/** A short public picture of the board for the report (the Runner's grip never read: its size only). */
function picture(s: GameState, server: string, agenda: CardInstance) {
  const v = s.corp.servers[server];
  const r = s.runner;
  const names = (cs: CardInstance[]) => cs.map(c => cardDef(c).title);
  return {
    T: s.turnNumber,
    agenda: `${cardDef(agenda).title} ${agenda.advancementCounters}/${advancementRequirement(s, agenda)}`,
    server,
    ice: v.ice.map(c => `${cardDef(c).title}${c.isRezzed ? '' : '(u)'}`),
    rootOther: names(v.root.filter(c => c.instanceId !== agenda.instanceId)),
    corp: { credits: s.corp.credits, clicks: s.corp.clicks, points: s.corp.score },
    runner: { credits: r.credits, clicks: r.maxClicks, points: r.score, grip: r.grip.length, tags: r.tags, rig: names([...r.rig.programs, ...r.rig.hardware, ...r.rig.resources]) },
  };
}

function windowRead(s: GameState, agenda: CardInstance) {
  return asSide('corp', () => {
    const server = serverOf(s, agenda.instanceId)!;
    const corpCredits = s.corp.credits + Math.max(0, s.corp.clicks);
    const t0 = performance.now();
    CHECK.runnerExtra = 0;
    const h0 = serverHold(s, server, { when: 'runnerTurn', corpCredits });
    CHECK.runnerExtra = EXTRA;
    let hx;
    try {
      hx = serverHold(s, server, { when: 'runnerTurn', corpCredits });
    } finally {
      CHECK.runnerExtra = 0;
    }
    const ms = performance.now() - t0;
    const bucket = hx.holds ? 'certain' : h0.holds ? 'likely' : 'open';
    const N = perExcess(agenda.cardCode);
    const req = advancementRequirement(s, agenda);
    const k = Math.max(0, agenda.advancementCounters - req) * N;
    const rezSpend = h0.holds ? h0.rezCost : 0;
    const nextCredits = Math.max(0, corpCredits - rezSpend);
    const a = Math.max(0, Math.min(s.corp.maxClicks ?? 3, nextCredits));
    const now = scoredWith(s, agenda, k);
    const held = scoredWith(s, agenda, k + a * N);
    const worthNow = countersWorth(now.board, now.card, 'agenda');
    const worthHeld = countersWorth(held.board, held.card, 'agenda');
    const advCost = a * (P(K.click) + 1);
    const gain = worthHeld - worthNow;
    const net = gain - advCost;
    const points = cardDef(agenda).agenda_points ?? 0;
    const steal = stealPrice(s, points);
    return {
      server,
      bucket,
      hold0: { holds: h0.holds, margin: round(h0.margin), need: round(h0.need), budget: round(h0.budget), rezCost: round(h0.rezCost), entries: h0.entries },
      holdX: { holds: hx.holds, margin: round(hx.margin) },
      k,
      a,
      N,
      worthNow: round(worthNow),
      gain: round(gain),
      advCost: round(advCost),
      net: round(net),
      steal: round(steal),
      breakEven: steal > 0 ? round(net / steal) : null,
      clicksLeft: s.corp.clicks,
      useful: useful(s, agenda.cardCode),
      ms: round(ms),
    };
  });
}
const round = (x: number): number | string => (Number.isFinite(x) ? Math.round(x * 100) / 100 : String(x));

async function main() {
  const sources = dealsOf(POOLS, DEALS).filter(({ d }) => {
    const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
    return c && deckHasDiv(c);
  });
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, all: sources.length });
  for (const { pool, d } of mine) {
    if (elapsed() > MAX_MIN) {
      out({ kind: 'cut', pool, seed: d.seed });
      continue;
    }
    try {
      for (const clear of Object.values(aiCacheClears)) clear();
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
      const agents: Record<'corp' | 'runner', any> = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
      const windows: Record<string, unknown>[] = [];
      // Boards at/past requirement with a score legal and not taken: the last such per agenda and turn; unscored at the
      // turn's end when that agenda was not scored in the same turn
      const noScore = new Map<string, Record<string, unknown>>();
      const scoredIn = new Set<string>();
      const seen = new Set<string>();
      const f = agents.corp.chooseAction.bind(agents.corp);
      agents.corp.chooseAction = (s: GameState) => {
        const main = !s.activeRun && s.activePlayer === 'corp' && !activePrompt(s) && !s.turnStep;
        const before = main ? structuredClone(s) : null;
        const a: GameAction = f(s);
        if (!before) return a;
        const divs = Object.values(before.corp.servers).flatMap(v => v.root).filter(x => perExcess(x.cardCode) > 0 && x.advancementCounters >= advancementRequirement(before, x));
        for (const agenda of divs) {
          const scoring = a?.type === 'SCORE_AGENDA' && (a as any).cardInstanceId === agenda.instanceId;
          const tk = `${agenda.instanceId}:${before.turnNumber}`;
          if (scoring) {
            scoredIn.add(tk);
            if (!seen.has(agenda.instanceId)) {
              seen.add(agenda.instanceId);
              windows.push({ ...windowRead(before, agenda), card: agenda.cardCode, picture: picture(before, serverOf(before, agenda.instanceId)!, agenda) });
            }
          } else if (getLegalActions(before, 'corp').some((x: any) => x.type === 'SCORE_AGENDA' && x.cardInstanceId === agenda.instanceId))
            noScore.set(tk, { T: before.turnNumber, card: agenda.cardCode, pick: a?.type, clicks: before.corp.clicks, adv: agenda.advancementCounters, req: advancementRequirement(before, agenda) });
        }
        return a;
      };
      const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, c, r)), agents);
      const t0 = Date.now();
      let step = 0;
      for (; step < MAX_STEPS && !g.state.winner && elapsed() <= MAX_MIN; step++) if (!g.step()) break;
      out({ kind: 'deal', pool, seed: d.seed, corpDeck: d.corpDeck, runnerDeck: d.runnerDeck, T: g.state.turnNumber, winner: g.state.winner ?? null, secs: Math.round((Date.now() - t0) / 1000), windows, unscored: [...noScore].filter(([k]) => !scoredIn.has(k)).map(([, v]) => v) });
    } catch (e) {
      out({ kind: 'error', pool, seed: d.seed, error: String((e as Error)?.stack ?? e).slice(0, 600) });
    }
  }
  out({ kind: 'end', shard, minutes: Math.round(elapsed() * 10) / 10 });
}

main().then(
  () => process.exit(0),
  e => {
    out({ kind: 'fatal', error: String((e as Error)?.stack ?? e).slice(0, 800) });
    process.exit(1);
  }
);
