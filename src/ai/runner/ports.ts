import { setStopperDenial } from '../evaluate';
import { registerRunnerPorts } from '../runnerPorts';
import { stopperDenialWorth } from '../stopperDenial';
import { accessPurse, rezLine, runRest } from './inRun';
import { bestServer, runWorth } from './read';

/**
 * Fills runnerPorts.ts (the seam prompts.ts and the card entries read the Runner's walk readers
 * through) once as it loads. runnerAI.ts imports it for that alone, so the registration's load-time reads sit outside the
 * cycle that holds runnerAI.ts (tests/loadOrder.test.ts, tracker R-28: that cycle's reads may only shrink).
 */
registerRunnerPorts({ runWorth, bestServer, runRest, rezLine, accessPurse });
// R-364: the Runner's trash of a rezzed run stopper reads the walk (corpCardValue's Runner view as left, evaluate.ts)
setStopperDenial(stopperDenialWorth);
