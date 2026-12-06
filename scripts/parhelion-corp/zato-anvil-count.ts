/**
 * Item 6b count for the Parhelion Corp gaps (brief netrunner-ai/fixes/parhelion-corp/brief.md REV 2): on the boards
 * where the walk folds a ZATO City Grid or Anvil use (R-261b's Traversal.corpEncounter), does the live Corp answer the
 * prompt the same way? No pool deck holds either, so a probe: the Thule pool deck (nrdb-hb-sg-ph) with 3 Mr. Hendrik
 * swapped for 3 ZATO City Grid and Pulse x2 + Bloop for 3 Anvil, against every pool Runner deck.
 *
 * At each first Corp prompt of a ZATO or Anvil encounter: the live answer (the Corp agent's), and the walk's fold at the
 * same board with the prompt not yet open (the Runner's line for the run under way, runLine: its `corp` encounter step,
 * the Corp's choice worst for the Runner, the Corp's cards lost at the Runner's price). For ZATO, also the Corp's own hold
 * walk (serverHold 'thisRun', the loss priced 0) with ZATO and with ZATO derezzed. Where the two disagree, the other answer is
 * played out (`other`: the run's end after it) beside the live one's (runSuccessful, pointsGained). Measurement only.
 *
 *   SHARD=0/4 npx vite-node scripts/parhelion-corp/zato-anvil-count.ts -- SEEDS=1
 */
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { asSide } from '../../src/ai/pricing';
import { inDecision } from '../../src/ai/handValues';
import { runLine } from '../../src/ai/runner/runLine';
import { serverHold } from '../../src/ai/corp/hold';
import { activePrompt, cardDef, createInitialGameState, GameAction, GameState } from '../../src/core';
import { deckGameSetup, STARTER_DECKS } from '../../src/data/decks';
import { NSG_SAMPLE_DECKS } from '../../src/data/testDecks/nsgSamples';
import { NRDB_TEST_DECKS } from '../../src/data/testDecks/nrdb';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';

const ZATO = '33127',
  ANVIL = '33124';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter(a => a.includes('='))
    .map(a => a.split('=')),
);
const SEEDS = Number(args.SEEDS ?? 1);
type Deck = {
  id: string;
  name: string;
  side: 'corp' | 'runner';
  cards: Record<string, number>;
};
const thule = (IDENTITY_TEST_DECKS as Deck[]).find(d => d.id === 'nrdb-hb-sg-ph')!;
const { 'Mr. Hendrik': hendrik, Pulse: pulse, Bloop: bloop, ...rest } = thule.cards;
if (hendrik !== 3 || pulse !== 2 || bloop !== 1) throw new Error('probe deck: Thule list changed');
const probe: Deck = {
  ...thule,
  id: 'probe-thule-zato-anvil',
  cards: { ...rest, 'ZATO City Grid': 3, Anvil: 3 },
};
const runners = ([...STARTER_DECKS, ...NSG_SAMPLE_DECKS, ...NRDB_TEST_DECKS] as Deck[]).filter(d => d.side === 'runner');
const title = (s: GameState, id: string) => {
  const c = [...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])].find(x => x.instanceId === id);
  return c ? cardDef(c).title : id;
};

/** The board with the encounter's choices not yet made: no prompt, the encounter's start still pending (walkIce's `begun`). */
function unopened(s: GameState): GameState {
  const run = s.activeRun!;
  return { ...s, pendingPrompts: [], activeRun: { ...run, encounter: run.encounter ? { ...run.encounter, onEncounterPending: true } : run.encounter } };
}

/** The walk's fold at the encounter: the Runner's line with the prompt not yet open ('x' none, a subroutine index, 'a'). */
function walkChoice(s: GameState, ice: string): string | number | null {
  const board = unopened(s);
  const a = asSide('runner', () => inDecision(board, 'runner', () => runLine(board, s.activeRun!.server, {})));
  const step = a.line.find(l => l.kind === 'corp' && l.what === 'encounter' && l.ice === ice);
  return step && step.kind === 'corp' ? step.choice : null;
}

/** The Corp's hold walk of the run under way (loss 0), with ZATO as it is and with every ZATO derezzed. */
function corpHolds(s: GameState): { with: boolean; without: boolean } {
  const board = unopened(s);
  const server = s.activeRun!.server;
  const off: GameState = {
    ...board,
    corp: {
      ...board.corp,
      servers: Object.fromEntries(
        Object.entries(board.corp.servers).map(([k, v]) => [
          k,
          {
            ...v,
            root: v.root.map(c => (c.cardCode === ZATO ? { ...c, isRezzed: false } : c)),
          },
        ]),
      ),
    },
  };
  return {
    with: serverHold(board, server, { when: 'thisRun' }).holds,
    without: serverHold(off, server, { when: 'thisRun' }).holds,
  };
}

/** Plays the run under way out from `s` after `action` (both sides' agents): whether it was successful, the Runner's points gained. */
function playOut(s: GameState, action: GameAction): Outcome {
  const turn = s.turnNumber;
  const gr = new GameRunner(structuredClone(s), { corp: createAgent('corp', 'normal', {}) as never, runner: createAgent('runner', 'normal', {}) as never });
  gr.apply(action);
  for (let k = 0; k < 400 && gr.state.activeRun && gr.state.turnNumber === turn; k++) if (!gr.step()) break;
  const last = gr.state.turnNumber === turn ? gr.state.runsThisTurn[gr.state.runsThisTurn.length - 1] : undefined;
  return { successful: last?.successful ?? null, ...losses(s, gr.state) };
}

type Outcome = { successful: boolean | null; points: number; runnerCards: number; corpCards: number; runnerCredits: number };
const rigSize = (s: GameState) => s.runner.rig.programs.length + s.runner.rig.hardware.length + s.runner.rig.resources.length;
const corpInstalled = (s: GameState) => Object.values(s.corp.servers).reduce((n, v) => n + v.ice.length + v.root.length, 0);
/** What the run cost each side from `a` to `b`: the Runner's points gained, installed cards and credits lost, the Corp's installed cards lost. */
const losses = (a: GameState, b: GameState) => ({
  points: b.runner.score - a.runner.score,
  runnerCards: rigSize(a) - rigSize(b),
  corpCards: corpInstalled(a) - corpInstalled(b),
  runnerCredits: a.runner.credits - b.runner.credits,
});

/**
 * The other answer on a disagreement, played out: where the live Corp used it, the decline; where it declined, each use
 * the prompt offers (a ZATO subroutine, an Anvil card), the run's best end for the Corp among them.
 */
function counterfactual(s: GameState, liveUsed: boolean): Record<string, unknown> {
  const p = activePrompt(s)!;
  const base = { type: 'RESOLVE_PROMPT' as const, player: 'corp' as const, promptId: p.id };
  if (p.kind === 'effect_cards') {
    if (liveUsed) return { decline: playOut(s, { ...base, choice: { kind: 'effect_cards', cardInstanceIds: [] } } as GameAction) };
    return { uses: p.candidateIds.map(id => ({ card: title(s, id), ...playOut(s, { ...base, choice: { kind: 'effect_cards', cardInstanceIds: [id] } } as GameAction) })) };
  }
  if (p.kind === 'effect_choice') {
    if (liveUsed) return { decline: playOut(s, { ...base, choice: { kind: 'effect_choice', optionId: 'no' } } as GameAction) };
    return { uses: p.options.filter(o => o.id !== 'no').map(o => ({ sub: o.id, ...playOut(s, { ...base, choice: { kind: 'effect_choice', optionId: o.id } } as GameAction) })) };
  }
  return {};
}

let deal = 0;
for (const [ri, r] of runners.entries())
  for (let g = 0; g < SEEDS; g++) {
    if (deal++ % shards !== shard) continue;
    const seed = 60001 + ri * 10 + g;
    const asks: Record<string, unknown>[] = [];
    const corp = createAgent('corp', 'normal', {});
    const t0 = Date.now();
    let rec: Record<string, unknown> = { runner: r.id, seed };
    try {
      const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, probe as never, r as never)), {
        corp: corp as never,
        runner: createAgent('runner', 'normal', {}) as never,
      });
      const seen = new Set<string>();
      // The asks whose run is under way: how that run ended (successful, the Runner's points gained), read as it ends
      let open: { ask: Record<string, unknown>; turn: number; at: GameState }[] = [];
      for (let k = 0; k < 4000 && gr.state.turnNumber <= 80; k++) {
        const s = gr.state;
        if (open.length && (!s.activeRun || s.turnNumber !== open[0].turn)) {
          const last = s.turnNumber === open[0].turn ? s.runsThisTurn[s.runsThisTurn.length - 1] : undefined;
          for (const o of open) Object.assign(o.ask, { runSuccessful: last?.successful ?? null, ...losses(o.at, s) });
          open = [];
        }
        const p = activePrompt(s);
        const code = p && p.side === 'corp' && 'source' in p ? p.source.cardCode : undefined;
        const ice = s.activeRun?.encounter?.iceId;
        const key = `${s.turnNumber}:${s.runsThisTurn.length}:${ice}:${code}`;
        if (p && ice && (code === ZATO || code === ANVIL) && !seen.has(key)) {
          seen.add(key);
          const live = corp.chooseAction(structuredClone(s));
          const choice = live.type === 'RESOLVE_PROMPT' ? live.choice : null;
          const liveUse =
            choice?.kind === 'effect_choice'
              ? choice.optionId
              : choice?.kind === 'effect_cards'
                ? choice.cardInstanceIds.length
                  ? `a:${title(s, choice.cardInstanceIds[0])}`
                  : 'x'
                : JSON.stringify(choice);
          const walk = walkChoice(s, ice);
          // ZATO's prompt is used with a subroutine index, Anvil's with a card; the walk's fold names the choice it took
          const liveUsed = code === ZATO ? liveUse !== 'no' : liveUse.startsWith('a:');
          const walkUsed = code === ZATO ? typeof walk === 'number' : walk === 'a';
          const ask: Record<string, unknown> = {
            card: code === ZATO ? 'ZATO' : 'Anvil',
            ice: title(s, ice),
            server: s.activeRun!.server,
            agendas: s.corp.servers[s.activeRun!.server]?.root.filter(c => cardDef(c).type_code === 'agenda').length ?? 0,
            live: liveUse,
            walk,
            agree: liveUsed === walkUsed,
            liveUsed,
            walkUsed,
            ...(code === ZATO ? { corpHold: corpHolds(s) } : {}),
            runner: {
              credits: s.runner.credits,
              clicks: s.runner.clicks,
              grip: s.runner.grip.length,
              breakers: s.runner.rig.programs.filter(c => /icebreaker/i.test(cardDef(c).keywords ?? '')).map(c => cardDef(c).title),
            },
            corp: { credits: s.corp.credits, score: s.corp.score, runnerScore: s.runner.score },
          };
          if (liveUsed !== walkUsed) ask.other = counterfactual(s, liveUsed);
          asks.push(ask);
          open.push({ ask, turn: s.turnNumber, at: s });
          gr.apply(live);
          continue;
        }
        if (!gr.step()) break;
      }
      rec = {
        ...rec,
        winner: gr.state.winner ?? null,
        turns: gr.state.turnNumber,
      };
    } catch (e) {
      rec = { ...rec, crashed: String((e as Error).stack).slice(0, 400) };
    }
    console.log(
      JSON.stringify({
        ...rec,
        asks,
        secs: Math.round((Date.now() - t0) / 1000),
      }),
    );
  }
