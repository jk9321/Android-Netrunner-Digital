/**
 * plan.tagUseWorth off for a whole test file whose boards are read when its script module loads (tests/runnerFacts.test.ts,
 * golden boards recorded under the flat tag read): import this right after roundZeroFile (modules run in import order).
 * Each test file has its own modules, so no other file sees it. tests/tagUseWorth.test.ts pins the priced read.
 */
import { tuning } from '../../src/ai/synergy';

tuning.plan.tagUseWorth = false;
