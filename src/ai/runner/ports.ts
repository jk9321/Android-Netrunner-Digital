import { registerRunnerPorts } from '../runnerPorts';
import { accessPurse, rezLine, runRest } from './inRun';
import { bestServer, runWorth } from './read';

/**
 * Fills runnerPorts.ts (the seam prompts.ts and the card entries read the Runner's walk readers
 * through) once as it loads. runnerAI.ts imports it for that alone, so the registration's load-time reads sit outside the
 * cycle that holds runnerAI.ts (tests/loadOrder.test.ts, tracker R-28: that cycle's reads may only shrink).
 */
registerRunnerPorts({ runWorth, bestServer: (state, servers, options) => bestServer(state, servers, () => options), runRest, rezLine, accessPurse });
