/** Prints the census (census.ts) with each row's action (actions.ts): `npx vite-node scripts/learn/census/print.ts`. */
import { census } from './census';
import { CENSUS_ACTIONS } from './actions';

for (const r of census(process.cwd())) console.log([r.key, r.line, r.kind, CENSUS_ACTIONS[r.key] ?? '(NO ACTION)', r.init].join('\t'));
