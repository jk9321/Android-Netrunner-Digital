/**
 * F336: the turns the R&D search forces a score line that today's search does not have (measurement only). For each such turn start
 * in the recorded games: points gained, agendas leaving HQ, whether the look-ahead would have picked the line's first step, and,
 * for the first turn of each bucket in a game, a forward test: the forced line against the recorded turn, hidden cards dealt again
 * for each sample, the same deals for both, then both sides by their rules to the end.
 *
 *   SHARD=0/256 bun scripts/f336-forward/run.ts
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { CardInstance, GameAction, GameState, activePrompt, cardDef, executeAction } from '../../src/core';
import '../../src/ai';
import { SimpleCorpAI } from '../../src/ai/simpleCorp';
import { scoreNowPlan, winNowAction } from '../../src/ai/winNow';
import { type Rec, start } from './common';
import { playOn } from './fwd';

const G = globalThis as any;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const ARGS = process.env.ARGS ?? '';
const samples = Number(ARGS.match(/samples=(\d+)/)?.[1] ?? 8);
const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
const cap = (n: number) => (n >= 3 ? '3+' : String(n));

/** The forced turn played to its end by the rules. */
function playTurn(s: GameState): GameState {
  const ai = new SimpleCorpAI({ search: false });
  let t = s;
  for (let i = 0; i < 45 && !t.winner && t.turnNumber === s.turnNumber && t.activePlayer === 'corp'; i++) {
    const prompt = activePrompt(t);
    if (prompt && prompt.side !== 'corp') break;
    const action = ai.chooseAction(t);
    if (action.type === 'END_TURN') break;
    t = executeAction(t, action);
  }
  return t;
}

/** The recorded moves of the turn from move `at`. */
function recordedTurn(game: Rec, at: number, s: GameState): GameAction[] {
  const out: GameAction[] = [];
  let t = s;
  for (let j = at; j < game.moves.length && !t.winner && t.turnNumber === s.turnNumber && t.activePlayer === 'corp'; j++) {
    out.push(game.moves[j]);
    t = executeAction(t, game.moves[j]);
  }
  return out;
}

const games = gunzipSync(readFileSync('scripts/f336-forward/games.jsonl.gz')).toString().split('\n').filter(Boolean);
games.filter((_, i) => i % shards === shard).forEach(line => {
  const game = JSON.parse(line) as Rec;
  let s: GameState = start(game);
  let last = -1;
  let turns = 0;
  const tested = new Set<string>();
  game.moves.forEach((move, at) => {
    if (s.activePlayer === 'corp' && !s.turnStep && s.phase === 'corp_turn' && s.corp.clicks > 0 && !activePrompt(s) && move.player === 'corp' && last !== s.turnNumber) {
      last = s.turnNumber;
      turns++;
      const plan = scoreNowPlan(s);
      const win = !!winNowAction(s);
      G.__noRd = true;
      const base = scoreNowPlan(s)?.points ?? 0;
      const winBefore = !!winNowAction(s);
      G.__noRd = false;
      if ((plan && plan.points > base) || (win && !winBefore)) {
        const held = s.corp.hq.filter(isAgenda);
        const end = playTurn(s);
        const inside = (id: string) => [...end.corp.rd, ...end.corp.archives.faceDown].some(c => c.instanceId === id);
        const gone = held.filter(c => inside(c.instanceId));
        const points = plan?.points ?? 0;
        const bucket = `${cap(points - base)}/${cap(gone.length)}`;
        const row: Record<string, unknown> = {
          corp: game.config.corp.slice(0, 14), seed: game.config.seed, at, turn: s.turnNumber, winner: game.winner, win, winBefore, base, plan: points,
          got: end.corp.score - s.corp.score, gonePts: gone.reduce((n, c) => n + (cardDef(c).agenda_points ?? 0), 0), held: held.length, bucket,
        };
        if (!win) {
          G.__judge = true;
          const pick = new SimpleCorpAI().chooseAction(s);
          G.__judge = false;
          row.judged = JSON.stringify(pick) === JSON.stringify(plan!.first);
          if (!tested.has(bucket)) {
            tested.add(bucket);
            const recorded = recordedTurn(game, at, s);
            const a: number[] = [];
            const b: number[] = [];
            let diff = 0;
            for (let k = 0; k < samples; k++) {
              const x = playOn(s, k, []);
              const y = playOn(s, k, recorded);
              a.push(x.win);
              b.push(y.win);
              diff += x.diff - y.diff;
            }
            Object.assign(row, { a, b, diff: diff / samples });
          }
        }
        console.log(JSON.stringify(row));
      }
    }
    s = executeAction(s, move);
  });
  console.log(JSON.stringify({ game: game.config.seed, deck: game.config.corp.slice(0, 14), turns }));
});
