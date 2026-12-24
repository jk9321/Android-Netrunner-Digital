/**
 * Deals for the Startup pool (src/data/testDecks/startupPool.ts), every Corp against every Runner, for play.ts:
 *   npx vite-node scripts/simple-corp/startup-deals.ts -- [deals per pairing, default 10] [first seed]
 *   ... play.ts with ARGS="deals=scripts/simple-corp/startup-deals.json"
 * Whole passes over the pairings, so the first N x pairings deals of the file are themselves a balanced set.
 */
import { writeFileSync } from 'node:fs';
import { STARTUP_POOL_DECKS } from '../../src/data/testDecks/startupPool';

const [per = 10, firstSeed = 13_000_000] = process.argv.slice(2).filter(a => a !== '--').map(Number);
const names = (side: 'corp' | 'runner') => STARTUP_POOL_DECKS.filter(d => d.side === side).map(d => d.name);
const pairings = names('corp').flatMap(c => names('runner').map(r => [c, r]));
const deals = Array.from({ length: per }, (_, g) => pairings.map(([c, r], i) => [firstSeed + g * pairings.length + i, c, r])).flat();
writeFileSync('scripts/simple-corp/startup-deals.json', `[${deals.map(d => JSON.stringify(d)).join(',\n')}]\n`);
console.log(`${deals.length} deals, ${pairings.length} pairings`);
