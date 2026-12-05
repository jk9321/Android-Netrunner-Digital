/**
 * Audit Step 2 (AI-CACHE-HIDDEN-STATE): the AI's module maps that outlive a game, by name, for scripts/cache-bisect.ts
 * (CLEAR=name,name empties them between the earlier games and the one compared), and between the games of a training run
 * (scripts/corp-losses.ts, learned round 1 part 1: every module map that outlives a game; the census of the rest,
 * scripts/learn/census/actions.ts, says why each needs no clear). evaluate.ts's effectCache and lastEffect went with
 * plan.oneCurrency in Step 3.
 */
import { clearHandCaches } from '../src/ai/handValues';
import { clearDamageThreats } from '../src/ai/effectValues';
import { clearDeckShares } from '../src/ai/iceValues';
import { clearBuildTargets } from '../src/ai/valueModel';
import { installTop } from '../src/ai/pricing';
import { clearOwnCache } from '../src/ai/synergy';
import { clearPlayedOut } from '../src/ai/oracle';

export const aiCacheClears: Record<string, () => void> = {
  hand: clearHandCaches,
  damageThreats: clearDamageThreats,
  deckShares: clearDeckShares,
  buildTargets: clearBuildTargets,
  ownCache: clearOwnCache,
  playedOut: clearPlayedOut,
  // a script's top-level known hands and anchor (B1b: a decision's own frame goes as it returns; installTop throws inside a scope)
  known: () => installTop({ known: { corp: null, runner: null }, anchor: null }),
};
