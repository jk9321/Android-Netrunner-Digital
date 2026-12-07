/**
 * The ai-script entry for a new set's usage count (RULE-SET-STEP-6): ARGS words KEY=VALUE become environment variables
 * (USAGE_SET=<pack codes>, DECKS=<prefixes>, PLAN_OFF), the other words go to card-usage.ts as its own arguments
 * ([games per pairing] [normal|hard]). The ai-batch workflow passes no USAGE_SET, so the count runs here.
 *
 *   ARGS="USAGE_SET=ms 1" SHARD=0/64 npx vite-node scripts/set-usage.ts -- USAGE_SET=ms 1 > out.json
 *   node scripts/card-usage-sum.mjs out*.json
 */
const args = process.argv.slice(2).filter(a => a !== '--');
for (const a of args) {
  const m = /^([A-Z_]+)=(.*)$/.exec(a);
  if (m) process.env[m[1]] = m[2];
}
process.argv = [process.argv[0], process.argv[1], ...args.filter(a => !/^[A-Z_]+=/.test(a))];
await import('./card-usage');
