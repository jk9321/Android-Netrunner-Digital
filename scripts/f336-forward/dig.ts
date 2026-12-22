/**
 * F321: a click draw against a click for a credit, played on by the rules to the end (measurement only). Boards: turns with an ice
 * need open, no dig offered, a credit click made (dig-boards.jsonl.gz: { b: class, corp, seed, turn; g: the recorded game }).
 *
 *   SHARD=0/256 bun scripts/f336-forward/dig.ts
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { GameAction, executeAction } from '../../src/core';
import '../../src/ai';
import { start } from './common';
import { playOn } from './fwd';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const samples = Number((process.env.ARGS ?? '').match(/samples=(\d+)/)?.[1] ?? 24);
const lines = gunzipSync(readFileSync('scripts/f336-forward/dig-boards.jsonl.gz')).toString().split('\n').filter(Boolean);
lines.filter((_, i) => i % shards === shard).forEach(line => {
  const { b, g } = JSON.parse(line);
  let s = start(g);
  const at = g.moves.findIndex((m: GameAction) => {
    if (s.turnNumber === b.turn && m.player === 'corp' && m.type === 'GAIN_CREDIT') return true;
    s = executeAction(s, m);
    return false;
  });
  if (at < 0) return console.log(JSON.stringify({ ...b, missing: true }));
  const draw: number[] = [];
  const credit: number[] = [];
  let diff = 0;
  for (let k = 0; k < samples; k++) {
    const x = playOn(s, k, [{ type: 'DRAW_CARD', player: 'corp' } as GameAction]);
    const y = playOn(s, k, [{ type: 'GAIN_CREDIT', player: 'corp' } as GameAction]);
    draw.push(x.win);
    credit.push(y.win);
    diff += x.diff - y.diff;
  }
  console.log(JSON.stringify({ ...b, at, clicks: s.corp.clicks, credits: s.corp.credits, a: draw, b: credit, diff: diff / samples }));
});
