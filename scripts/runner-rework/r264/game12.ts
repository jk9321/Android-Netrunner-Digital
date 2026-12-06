// R-264 bar 1's last part: the step-12 game (runner-1 step 12, pair 1772, both arms; seed 1314087931, LEO v Flow and
// Ebb, the training game that ran out of memory at step 390) plays to its end, under training's 3 GB heap cap. Only
// piece 0 plays; it reads the step file from ai-batch-results (learn/round-1/runner-1/step-12.json) and runs
// scripts/corp-losses.ts LEARN_STEP as training does. Measurement only.
//   ai-script: script runner-rework/r264/game12, split 64, no args
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

if ((process.env.SHARD ?? '0/1').split('/')[0] === '0') {
  const file = '/tmp/r264-step-12.json';
  execSync('git fetch -q --depth=1 origin ai-batch-results', { stdio: 'inherit' });
  writeFileSync(file, execSync('git show FETCH_HEAD:learn/round-1/runner-1/step-12.json', { maxBuffer: 1 << 28 }));
  const t = Date.now();
  execSync('node --max-old-space-size=3072 node_modules/.bin/vite-node scripts/corp-losses.ts', {
    stdio: 'inherit',
    env: { ...process.env, SHARD: '0/1', ARGS: '', LEARN_STEP: file, LEARN_PAIRS: '1772-1773', LEARN_OUT: '/tmp/r264-g12.jsonl' },
  });
  console.log(JSON.stringify({ kind: 'game12', secs: Math.round((Date.now() - t) / 1000) }));
}
