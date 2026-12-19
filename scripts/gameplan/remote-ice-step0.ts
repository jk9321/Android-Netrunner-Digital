/**
 * Step 0 of "breakable remote ice drops out of the scoringRemote section" (Corp coord 12-19 04:07Z, read-only; scratch
 * switch candidates.ts STEP0R / breakableStack). MODE=ai: beta play on the deal list; at each Corp main-phase decision the
 * order is asked with the switch off (beta) and on: the first candidate each way (kind: ice by server class, credit, draw,
 * agenda install as a contest or in its section, asset, operation, ...), and for each remote ice install that drops out,
 * the tax: the Runner's credits to get past the remote's ice (iceCreditNeed on asRezzed, summed) with and without it, v
 * its next-turn budget. MODE=ai and MODE=jeff: each Corp turn that starts with the scoring remote at 2+ ice and an ice in
 * HQ the rig breaks (breakableStack's test on the board with it installed there) that the Corp could install there: what
 * the Corp did that turn, click by click. One JSON line a decision ("dec", only where the first offers differ or an
 * offer dropped), a turn ("alt"), a game.
 *   MODE=jeff npx vite-node scripts/gameplan/remote-ice-step0.ts
 *   MODE=ai DEALS=scripts/gameplan/g3-deals.json SHARD=0/64 npx vite-node scripts/gameplan/remote-ice-step0.ts
 */
import { readFileSync, readdirSync } from 'node:fs';
import { CardInstance, GameAction, GameState, activePrompt, cardDef, createInitialGameState, executeAction, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { withDiagnostics } from '../../src/ai/diagnostics';
import { inDecision } from '../../src/ai/handValues';
import { asSide } from '../../src/ai/pricing';
import { STEP0R_TAP, corpDecisionView } from '../../src/ai/turnPlanner';
import { corpBoardValue, corpCardValue, evaluate, handAndClicks, hqAgendasExposure, runnerRigValue, sideStrength } from '../../src/ai/evaluate';
import { iceWorth } from '../../src/ai/iceValues';
import { sideCreditValue } from '../../src/ai/valueModel';
import { P } from '../../src/ai/pricing';
import { K } from '../../src/ai/params';
import { asRezzed, iceCreditNeed } from '../../src/ai/runs';
import { runnerEarnings } from '../../src/ai/nextTurnMoney';
import { scoringRemote } from '../../src/ai/corp/lines';
import { STEP0R, breakableStack, corpCandidates } from '../../src/ai/corp/candidates';
import { builtBoard } from '../../src/ai/boards';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const mode = process.env.MODE ?? process.env.ARGS?.match(/mode=(\w+)/)?.[1] ?? 'ai';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const typeOf = (c: CardInstance) => cardDef(c).type_code;
const isMain = (s: GameState) => s.activePlayer === 'corp' && s.phase === 'corp_turn' && !activePrompt(s) && !s.turnStep && !s.activeRun && s.corp.clicks > 0;
const corpView = <T>(s: GameState, f: (v: GameState) => T): T => asSide('corp', () => inDecision(s, 'corp', () => f(corpDecisionView(structuredClone(s)))));
type Act = { type: string; cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean; player?: string };
const CENTRAL = new Set(['hq', 'rd', 'archives']);
const BLOCK = 99;
const TAP = process.env.TAP !== '0';

function kindOf(s: GameState, a: Act | undefined, scoring: string | null, section?: string): string {
  if (!a) return 'none';
  if (a.type === 'INSTALL_CARD') {
    const card = s.corp.hq.find(c => c.instanceId === a.cardInstanceId);
    const t = card ? typeOf(card) : 'card';
    const to = a.asNewRemote || !a.targetServerId ? 'new' : CENTRAL.has(a.targetServerId) ? 'central' : a.targetServerId === scoring ? 'scoring' : 'remote';
    if (t === 'agenda') return section === 'openAgenda' ? 'agenda-contest' : 'agenda-' + to;
    return `${t}-${to}`;
  }
  return a.type === 'GAIN_CREDIT' ? 'credit' : a.type === 'DRAW_CARD' ? 'draw' : a.type;
}

/** The Runner's credits to get past every ice on `server` (rezzed walk, each ice alone, BLOCK capped) and its budget. */
function toll(s: GameState, server: string, without?: string) {
  const ice = (s.corp.servers[server]?.ice ?? []).filter(c => c.instanceId !== without);
  const need = Math.min(BLOCK, ice.reduce((k, c) => k + Math.min(BLOCK, iceCreditNeed(s, asRezzed(s, c))), 0));
  return { need, budget: s.runner.credits + (runnerEarnings(s)[0] ?? 0) };
}

/** A turn-start board where a third (or later) remote ice the rig breaks could go on: the ice in HQ that qualify. */
function stackChance(s: GameState): string[] {
  return corpView(s, v => {
    const sr = scoringRemote(v, true);
    if (!sr || sr.ice.length < 2 || v.corp.credits < sr.ice.length) return [];
    const out: string[] = [];
    for (const c of v.corp.hq.filter(x => typeOf(x) === 'ice')) {
      const a = { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: c.instanceId, targetServerId: sr.id } as GameAction;
      const after = builtBoard(v, a);
      if (after && breakableStack(after, sr.id, c)) out.push(cardDef(c).title);
    }
    return out;
  });
}

/** The leaf (evaluate(corp)) split into its terms; `target` the server the chosen ice went on, `placed` that ice. */
const tapCtx = { target: '', depth: 0 };
function decompose(s: GameState): Record<string, number> {
  if (s.winner) return { total: s.winner === 'corp' ? 1000 : -1000, won: s.winner === 'corp' ? 1 : -1 };
  let iceTarget = 0, nTarget = 0, iceCentral = 0, iceOther = 0, roots = 0, placed = 0;
  for (const sv of Object.values(s.corp.servers)) {
    for (const c of sv.ice) {
      const w = iceWorth(s, c, 'corp');
      if (sv.id === tapCtx.target) { iceTarget += w; nTarget++; } else if (CENTRAL.has(sv.id)) iceCentral += w; else iceOther += w;
      if (sv.id === tapCtx.target && sv.ice.length > tapCtx.depth && c === sv.ice[sv.ice.length - 1]) placed = w;
    }
    for (const c of sv.root) if (typeOf(c) !== 'agenda') roots += corpCardValue(c, s, 'corp');
  }
  const board = corpBoardValue(s, 'corp');
  const hqExp = -hqAgendasExposure(s, 'corp');
  const cCredits = sideCreditValue(s, 'corp', 'corp'), cHand = handAndClicks(s, 'corp', 'corp');
  const corp = sideStrength(s, 'corp', 'corp');
  const rCredits = -sideCreditValue(s, 'runner', 'corp'), rHand = -handAndClicks(s, 'runner', 'corp'), rRig = -runnerRigValue(s);
  const runner = -sideStrength(s, 'runner', 'corp');
  return {
    total: evaluate(s, 'corp'), cCredits, cHand, iceTarget, nTarget, placed, iceCentral, iceOther, roots, hqExp, agendasEtc: board - iceTarget - iceCentral - iceOther - roots - hqExp,
    cPointsEtc: corp - cCredits - cHand - board, rCredits, rHand, rRig, rPointsEtc: runner - rCredits - rHand - rRig,
    corpCr: s.corp.credits, runCr: s.runner.credits, corpPts: s.corp.score, runPts: s.runner.score, turnNo: s.turnNumber, runnerActive: s.activePlayer === 'runner' ? 1 : 0,
  };
}
STEP0R_TAP.decompose = decompose;

function turnTracker(extra: Record<string, unknown>) {
  let alt: { turn: number; titles: string[]; acts: string[]; scoringIce: number } | null = null;
  let lastTurn = -1;
  return {
    step(before: GameState, act: Act | undefined, after: GameState) {
      if (isMain(before) && before.turnNumber !== lastTurn) {
        lastTurn = before.turnNumber;
        const titles = stackChance(before);
        const sr = corpView(before, v => scoringRemote(v, true));
        alt = titles.length ? { turn: before.turnNumber, titles, acts: [], scoringIce: sr?.ice.length ?? 0 } : null;
      }
      if (alt && act && act.player === 'corp' && before.activePlayer === 'corp') {
        const scoring = corpView(before, v => scoringRemote(v, true)?.id ?? null);
        alt.acts.push(kindOf(before, act, scoring));
      }
      if (alt && after.activePlayer === 'runner' && before.activePlayer === 'corp') {
        console.log(JSON.stringify({ kind: 'alt', ...extra, ...alt }));
        alt = null;
      }
    },
  };
}

if (mode === 'jeff') {
  const DIR = 'tests/fixtures/human-games';
  type Report = { config: { seed: number; ai?: string; corpDeck: never; runnerDeck: never; difficulty?: string }; moves: GameAction[]; startStops?: GameState['stops'] };
  const reports = readdirSync(DIR).filter(f => /^report-\d+\.json$/.test(f)).map(f => ({ id: Number(f.match(/\d+/)![0]), r: JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')) as Report })).filter(x => x.r.config.ai === 'runner').sort((a, b) => a.id - b.id);
  for (const { id, r } of reports) {
    let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    if (r.startStops) s = { ...s, stops: r.startStops };
    const tr = turnTracker({ src: 'jeff', report: id, difficulty: r.config.difficulty ?? null });
    for (const m of r.moves) {
      let b: GameState;
      try { b = executeAction(s, m); } catch { break; }
      tr.step(s, m as Act, b);
      s = b;
    }
    console.log(JSON.stringify({ kind: 'game', src: 'jeff', report: id, winner: s.winner }));
  }
} else {
  const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
  const deckNamed = (name: string) => DECKS.find(x => x.name === name)!;
  const dealsPath = process.env.DEALS ?? process.env.ARGS?.match(/deals=(\S+)/)?.[1] ?? 'scripts/gameplan/g3-deals.json';
  const deals = (JSON.parse(readFileSync(dealsPath, 'utf8')) as [number, string, string][]).filter((_, i) => i % shards === shard);
  for (const [seed, corpName, runnerName] of deals) {
    const gr = new GameRunner({ ...createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never)), stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    const tr = turnTracker({ src: 'ai', seed });
    let decisions = 0, moved = 0;
    withDiagnostics(d => {
      const step = { last: '' };
      d.onDecided = name => void (step.last = name);
      for (let k = 0; k < 20000; k++) {
        if (gr.state.winner) break;
        const before = gr.state;
        step.last = '';
        let dec: Record<string, unknown> | null = null;
        if (isMain(before) && before.corp.hq.some(c => typeOf(c) === 'ice')) {
          decisions++;
          dec = corpView(before, v => {
            const scoring = scoringRemote(v, true)?.id ?? null;
            const ask = (on: boolean) => { STEP0R.on = on; try { return corpCandidates(v, getLegalActions(v, 'corp'), { held: null, freeExhausted: false }); } finally { STEP0R.on = false; } };
            const base = ask(false), arm = ask(true);
            const firstOf = (l: typeof base) => l.find(c => !(c as { behind?: boolean }).behind) ?? l[0];
            const b0 = firstOf(base), a0 = firstOf(arm);
            const key = (a: GameAction | undefined) => JSON.stringify(a ?? null);
            const dropped = base.filter(c => c.section === 'scoringRemote' && c.action.type === 'INSTALL_CARD' && arm.some(x => key(x.action) === key(c.action) && x.section !== 'scoringRemote'));
            const moved = key(b0?.action) !== key(a0?.action);
            if (!dropped.length && !moved) return null;
            const taxes = dropped.map(c => {
              const a = c.action as Act;
              const after = builtBoard(v, c.action);
              if (!after || !a.targetServerId) return null;
              const w = toll(after, a.targetServerId), wo = toll(after, a.targetServerId, a.cardInstanceId);
              return { title: cardDef(v.corp.hq.find(h => h.instanceId === a.cardInstanceId)!).title, with: w.need, without: wo.need, budget: w.budget };
            }).filter(Boolean);
            return {
              kind: 'dec', src: 'ai', seed, turn: v.turnNumber, clicks: v.corp.clicks, credits: v.corp.credits, hqAgendas: v.corp.hq.filter(c => typeOf(c) === 'agenda').length,
              moved, base: kindOf(v, b0?.action as Act, scoring, b0?.section), baseSection: b0?.section, arm: kindOf(v, a0?.action as Act, scoring, a0?.section), armSection: a0?.section, dropped: dropped.length, taxes,
            };
          });
          if (dec?.moved) moved++;
        }
        const tapOn = TAP && isMain(before) && before.corp.hq.some(c => typeOf(c) === 'ice');
        if (tapOn) {
          const sr = corpView(before, v => scoringRemote(v, true));
          tapCtx.target = sr?.id ?? ''; tapCtx.depth = sr?.ice.length ?? 0;
          STEP0R_TAP.lines = [];
          STEP0R_TAP.on = true;
        }
        let stepped: boolean;
        try { stepped = gr.step(); } finally { STEP0R_TAP.on = false; }
        if (!stepped) break;
        const act = gr.last as Act | undefined;
        if (tapOn && step.last === 'lookahead' && act?.type === 'INSTALL_CARD' && act.targetServerId && act.targetServerId === tapCtx.target && STEP0R_TAP.lines.length > 1) {
          const card = before.corp.hq.find(c => c.instanceId === act.cardInstanceId);
          const depth = before.corp.servers[act.targetServerId]?.ice.length ?? 0;
          if (card && typeOf(card) === 'ice' && depth >= 2) {
            const breakable = corpView(before, v => { const after = builtBoard(v, act as GameAction); return !!after && breakableStack(after, act.targetServerId!, card); });
            const scoring = tapCtx.target;
            // Each line's reply samples in sample order (common random numbers: sample k is the same guess on every line). A
            // sample the Runner or Corp won taps the line's root board once (the first win) and nothing after, so samples are
            // aligned up to the first win: `samples[k]` the leaf's parts on sample k (null from the first win on)
            const lines = STEP0R_TAP.lines.map(l => {
              const own = l.samples.length ? l : STEP0R_TAP.lines.find(x => x.index === l.index && x.samples.length);
              const values = own?.replyValues ?? l.replyValues ?? [];
              const taps = own?.samples ?? [];
              const samples: (Record<string, number> | null)[] = [];
              for (let k = 0; k < values.length; k++) {
                const t = taps[k];
                if (!t || t.turnNo === l.leaf?.turnNo || samples.includes(null)) { samples.push(null); continue; }
                samples.push(t);
              }
              return { kind: kindOf(before, l.action as Act, scoring), value: l.value, values, samples, leaf: l.leaf, chosen: JSON.stringify(l.action) === JSON.stringify(act) };
            });
            const at = lines.findIndex(l => l.chosen);
            console.log(JSON.stringify({ kind: 'val', seed, turn: before.turnNumber, clicks: before.corp.clicks, credits: before.corp.credits, runCr: before.runner.credits, title: cardDef(card).title, depth, breakable, hqAgendas: before.corp.hq.filter(c => typeOf(c) === 'agenda').length, rootAgenda: before.corp.servers[scoring]?.root.some(c => typeOf(c) === 'agenda') ?? false, at, lines, P: { ice: P(K.ice), iceStop: P(K.iceStop), iceUnguarded: P(K.iceUnguarded), icePlanned: P(K.icePlanned) } }));
          }
        }
        if (dec) console.log(JSON.stringify({ ...dec, by: step.last, played: kindOf(before, act, null) }));
        tr.step(before, act, gr.state);
      }
    });
    console.log(JSON.stringify({ kind: 'game', src: 'ai', seed, winner: gr.state.winner, decisions, moved }));
  }
}
