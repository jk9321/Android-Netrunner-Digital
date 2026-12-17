/**
 * Corp gameplan fork check (brief rev 7, Jeff 17:54Z): from a saved human game's board at the moves in ATS, re-deal the
 * hidden decks (R&D and the stack shuffled by SEED, the game's rng reseeded) and play to the end, Normal Corp v Normal
 * Runner. Run the same seeds on two trees (beta and the branch) and compare. One JSON line a game:
 * per Corp turn, ice on HQ / R&D / Archives / remotes and agendas in HQ; agendas installed, scored, stolen (by server),
 * discarded from HQ; the big-rig cell's per-turn tally (cells.ts: `cells`, `bigFrom`); hold windows (a Corp turn begins with an agenda in HQ and an iced remote with an empty root that
 * holds by serverHold: not window-count-1216's break-in definition); the winner and points.
 *   SHARD=0/2 (defaults: GAME report-114, ATS 104,162,248 = Corp turns 6, 8, 10, SEEDS 1-20) npx vite-node scripts/gameplan/fork.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction } from '../../src/core';
import { shuffleInPlace, createRng } from '../../src/core/rng';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { serverHold } from '../../src/ai/corp/hold';
import { inDecision } from '../../src/ai/handValues';
import { CellTrack } from './cells';

const saved = JSON.parse(readFileSync(process.env.GAME ?? 'tests/fixtures/human-games/report-114.json', 'utf8')) as { config: { seed: number; corpDeck: never; runnerDeck: never }; startStops?: GameState['stops']; moves: GameAction[] };
const ats = (process.env.ATS ?? '104,162,248').split(',').map(Number);
const seeds = process.env.SEEDS ? process.env.SEEDS.split(',').map(Number) : Array.from({ length: 20 }, (_, i) => i + 1);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const jobs = ats.flatMap(at => seeds.map(seed => ({ at, seed }))).filter((_, i) => i % shards === shard);
const isAgenda = (c: { cardCode: string }) => cardDef(c as never).type_code === 'agenda';
const CENTRAL = new Set(['hq', 'rd', 'archives']);

function boardAt(at: number): GameState {
  let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
  if (saved.startStops) s = { ...s, stops: saved.startStops };
  for (let i = 0; i < at; i++) s = executeAction(s, saved.moves[i]);
  return s;
}

for (const { at, seed } of jobs) {
  const s0 = structuredClone(boardAt(at));
  const rng = createRng(seed * 7919 + at);
  shuffleInPlace(rng, s0.corp.rd);
  shuffleInPlace(rng, s0.runner.stack);
  s0.rng = rng;
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const turns: { t: number; hq: number; rd: number; arch: number; remote: number; hqAgendas: number; window: boolean }[] = [];
  const steals: Record<string, number> = {};
  let installed = 0, discarded = 0, lastTurn = -1;
  const track = new CellTrack();
  const t0 = Date.now();
  for (let n = 0; n < 20000; n++) {
    const s = gr.state;
    if (s.winner) break;
    if (s.activePlayer === 'corp' && s.turnNumber !== lastTurn && s.phase === 'corp_turn') {
      lastTurn = s.turnNumber;
      const ice = (id: string) => s.corp.servers[id]?.ice.length ?? 0;
      const remotes = Object.values(s.corp.servers).filter(v => v.isRemote);
      const hqAgendas = s.corp.hq.filter(isAgenda).length;
      const window = hqAgendas > 0 && remotes.some(v => v.ice.length > 0 && v.root.length === 0 && inDecision(s, 'corp', () => serverHold(s, v.id, { when: 'runnerTurn' }).holds));
      turns.push({ t: s.turnNumber, hq: ice('hq'), rd: ice('rd'), arch: ice('archives'), remote: remotes.reduce((k, v) => k + v.ice.length, 0), hqAgendas, window });
    }
    const runServer = s.activeRun?.server;
    const hqA = s.corp.hq.filter(isAgenda).map(c => c.instanceId);
    const stolenBefore = s.runner.scoreArea.length;
    const installedBefore = Object.values(s.corp.servers).flatMap(v => v.root).filter(isAgenda).length;
    if (!gr.step()) break;
    const a = gr.state;
    track.step(s, a, gr.last);
    if (a.runner.scoreArea.length > stolenBefore) { const k = runServer ? (CENTRAL.has(runServer) ? runServer : 'remote') : 'other'; steals[k] = (steals[k] ?? 0) + (a.runner.scoreArea.length - stolenBefore); }
    const installedAfter = Object.values(a.corp.servers).flatMap(v => v.root).filter(isAgenda).length;
    if (gr.last?.type === 'INSTALL_CARD' && installedAfter > installedBefore) installed++;
    // An agenda that left HQ for Archives (the hand-size discard, or a Corp discard effect)
    const arch = new Set([...a.corp.archives.faceDown, ...a.corp.archives.faceUp].map(c => c.instanceId));
    discarded += hqA.filter(id => arch.has(id) && !a.corp.hq.some(c => c.instanceId === id)).length;
  }
  const s = gr.state;
  const pts = (cards: { cardCode: string }[]) => cards.reduce((k, c) => k + (cardDef(c as never).agenda_points ?? 0), 0);
  console.log(JSON.stringify({ at, seed, winner: s.winner, turns: s.turnNumber, corpPts: pts(s.corp.scoreArea), runnerPts: pts(s.runner.scoreArea), scored: s.corp.scoreArea.filter(isAgenda).length, installed, discarded, steals, hqAgendaTurns: turns.reduce((k, x) => k + x.hqAgendas, 0), windows: turns.filter(x => x.window).length, byTurn: turns, ...track.summary(), secs: Math.round((Date.now() - t0) / 1000) }));
}
