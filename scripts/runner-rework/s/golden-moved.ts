/** R-C1 S: the ice codes whose golden price hash (tests/runsGolden.test.ts) differs from the fixture on this tree: npx vite-node scripts/runner-rework/s/golden-moved.ts */
import { readFileSync } from 'node:fs';
import { GOLDEN_FILE, goldenHashes } from '../../stage-d/golden-prices';
const want = JSON.parse(readFileSync(GOLDEN_FILE, 'utf8'));
const now = goldenHashes();
console.log(Object.keys({ ...want, ...now }).filter(k => want[k] !== now[k]).join(' '));
