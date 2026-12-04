/**
 * Learned round 1 part 1, proof 2 (training-mode null) and any arm on the round 1 pool: scripts/corp-losses.ts at
 * games=1 on the pool (common.ts), its environment set from ARGS words (ai-script passes no environment of its own):
 *   null4   training mode with four distinct table ids, every one holding round-0's values (PARAMS_PUBLISHED with both
 *           sides, PARAMS and PARAMS_OPPONENT, PARAMS_SIDE=runner): deals.json must equal the play arm's
 *   play    play mode (no table set): the same deals as an ai-batch g1 with the pool's DECKS
 * Output: corp-losses' records (stdout), summed by scripts/corp-losses-sum.mjs (DEALS_OUT=deals.json).
 *
 *   ai-script: script learn/proofs/arm, args "null4", split 256
 */
import { argsOf } from './common';

const args = argsOf();
process.env.DECKS = 'syndicate-,catalyst-,hb-,jinteki-,nbn-,weyland-,rene-,zahya-,tao-,core-,vp-,lib-,nrdb-hb-sg-ph,nrdb-initialize-deck';
process.env.NRDB = '1';
if (args.includes('null4')) {
  process.env.PARAMS_PUBLISHED = '{"corp": {}, "runner": {}}';
  process.env.PARAMS = '{}';
  process.env.PARAMS_OPPONENT = '{}';
  process.env.PARAMS_SIDE = 'runner';
} else if (!args.includes('play')) throw new Error('arm: say null4 or play');
// corp-losses reads its games and level from argv
process.argv = [process.argv[0], process.argv[1], '1', 'normal'];
await import('../../corp-losses');
