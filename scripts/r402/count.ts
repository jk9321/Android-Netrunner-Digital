/**
 * R-402 step 0, part 2: how the Runner times its click-position cards in whole games. Every Runner deck in the nsg sample
 * pool and the standard pool that holds one of the cards, against every Corp deck of its pool, one game a pairing (seeds as
 * corp-losses: SEED_BASE + pairing). Per Runner play of a tracked card: the turn, the clicks before the play, the clicks the
 * turn started with, and the grip and clicks after it resolved (Ritual's draws, CC/VRcation's lost click). Per Runner turn:
 * which tracked cards were in the grip at its start and which were played. No change to the AI: it reads the games only.
 *
 *   ARGS="RUNNER=beta|off GAMES=1 SEED_BASE=1000" SHARD=k/n bun --define ... scripts/r402/count.ts
 * Output: JSON lines (kind play | turn | game).
 */
import { GameState, actingSide, createInitialGameState, getCardDefinition } from '../../src/core';
import { createAgent } from '../../src/ai';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { GameRunner } from '../../src/ai/playout';
import { DeckList, deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const RUNNER = process.env.RUNNER ?? 'beta';
const GAMES = Number(process.env.GAMES ?? 1);
const SEED_BASE = Number(process.env.SEED_BASE ?? 1000);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const ONLY = process.env.DECK ?? '';
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));

/** The tracked cards by code: the brief's groups. */
const TRACKED: Record<string, string> = {
  '26020': 'first', // In the Groove
  '35026': 'early', // Ritual
  '30020': 'last', // Creative Commission
  '30021': 'last', // VRcation
  '35015': 'twoClick', // Lie Low
  '35016': 'twoClick', // Maintenance Access
  '35004': 'twoClick', // Scrounge
  '35011': 'threeClick', // Rent Rioters (its ability)
  '33003': 'gain', // Running Hot
  '34008': 'gain', // Hannah "Wheels" Pilintra (its ability)
  '26078': 'gain', // Swift
  '34025': 'gain', // Pichação
};
const titleOf = (code: string) => getCardDefinition(code)?.title ?? code;
const tracked = (d: DeckList) => Object.keys(TRACKED).some(code => (d.cards[titleOf(code)] ?? 0) > 0);

type Deal = { pool: string; seed: number; c: DeckList; r: DeckList };
function deals(): Deal[] {
  const list: Deal[] = [];
  for (const [pool, decks] of [
    ['nsg', ALL_DECKS],
    ['std', STANDARD_POOL_DECKS],
  ] as const) {
    let pairing = 0;
    for (const c of decks.filter(d => d.side === 'corp'))
      for (const r of decks.filter(d => d.side === 'runner')) {
        pairing++;
        if (!tracked(r) || (ONLY && !r.id.includes(ONLY))) continue;
        for (let g = 0; g < GAMES; g++) list.push({ pool, seed: SEED_BASE + (pairing - 1) * Math.max(10, GAMES) + g + 1, c, r });
      }
  }
  return list;
}

const codeOf = (s: GameState, id: string | undefined) =>
  id ? [...s.runner.grip, ...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find(c => c.instanceId === id)?.cardCode : undefined;

function play(d: Deal) {
  const runner = RUNNER === 'off' ? new HeuristicRunnerAI({ planner: false }) : createAgent('runner', 'normal');
  const gr = new GameRunner(createInitialGameState(deckGameSetup(d.seed, d.c, d.r)), { corp: createAgent('corp', 'normal'), runner });
  const game = `${d.pool}:${d.seed}`;
  let turn: { n: number; start: number; grip: string[]; played: string[]; actions: number } | null = null;
  const pending: { code: string; clicks: number; grip: number; turn: number; index: number; start: number }[] = [];
  const endTurn = (s: GameState) => {
    if (!turn) return;
    out({ kind: 'turn', game, runner: d.r.id, corp: d.c.id, turn: turn.n, start: turn.start, grip: turn.grip, played: turn.played, left: s.runner.clicks });
    turn = null;
  };
  let steps = 0;
  for (; steps < MAX_STEPS; steps++) {
    const s = gr.state;
    if (s.winner || !actingSide(s)) break;
    // A Runner turn begins: its first main-phase decision (no prompt, no run, all its clicks)
    if (s.activePlayer === 'runner' && (!turn || turn.n !== s.turnNumber)) {
      endTurn(s);
      turn = { n: s.turnNumber, start: s.runner.clicks, grip: s.runner.grip.map(c => c.cardCode).filter(c => TRACKED[c]), played: [], actions: 0 };
    }
    if (s.activePlayer !== 'runner' && turn) endTurn(s);
    // Close the open plays once the Runner is back at a decision with no prompt and no run (its play resolved), before
    // the next action: the clicks and grip after the play alone
    if (pending.length && !s.pendingPrompts.length && !s.activeRun) {
      for (const p of pending.splice(0)) {
        out({ kind: 'play', game, runner: d.r.id, corp: d.c.id, turn: p.turn, code: p.code, title: titleOf(p.code), group: TRACKED[p.code], index: p.index, start: p.start, clicks: p.clicks, clicksAfter: s.runner.clicks, gripBefore: p.grip, gripAfter: s.runner.grip.length, sameTurn: s.turnNumber === p.turn && s.activePlayer === 'runner' });
      }
    }
    const before = s.runner.clicks;
    const grip = s.runner.grip.length;
    gr.step();
    const a = gr.last!;
    if (a.player !== 'runner' || !turn || s.activePlayer !== 'runner') continue;
    if (a.type === 'PLAY_OPERATION_OR_EVENT' || a.type === 'INSTALL_CARD' || a.type === 'USE_ABILITY') {
      const code = codeOf(s, a.cardInstanceId);
      turn.actions++;
      if (code && TRACKED[code] && !(a.type === 'INSTALL_CARD' && (code === '35011' || code === '34008'))) {
        turn.played.push(code);
        pending.push({ code, clicks: before, grip, turn: turn.n, index: turn.actions, start: turn.start });
      }
    } else if (['INITIATE_RUN', 'DRAW_CARD', 'GAIN_CREDIT', 'REMOVE_TAG'].includes(a.type)) turn.actions++;
  }
  endTurn(gr.state);
  out({ kind: 'game', game, runner: d.r.id, corp: d.c.id, steps, winner: gr.state.winner ?? null, T: gr.state.turnNumber });
}

const all = deals();
out({ kind: 'start', shard, shards, runner: RUNNER, deals: all.length });
for (const [k, d] of all.entries()) {
  if (k % shards !== shard) continue;
  try {
    play(d);
  } catch (e) {
    out({ kind: 'error', game: `${d.pool}:${d.seed}`, error: String(e) });
  }
}
