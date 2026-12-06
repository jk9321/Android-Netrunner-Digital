/**
 * Learned round 1 part 7: a structure guard whose golden file was recorded at round 0 and is never edited (its moves are
 * named in the test, tests/runnerFacts.test.ts) reads round 0 in every role for its whole file, as play did before the
 * round's tables shipped. Its boards are read when its script module loads, so no withParams scope can hold them:
 * import this FIRST in the test file (modules run in import order). It changes the file's top frame only (each test file
 * has its own modules).
 */
import { installTop } from '../../src/ai/pricing';
import { ROUND_0_TABLE } from '../../src/ai/params';

const r = ROUND_0_TABLE;
installTop({
  table: r,
  tables: { active: { corp: r, runner: r }, published: { corp: r, runner: r }, none: r, read: { corp: { corp: r, runner: r }, runner: { corp: r, runner: r } } },
});
