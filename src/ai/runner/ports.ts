import { stopperDenialWorth } from '../stopperDenial';
import { registerRunnerPorts } from '../runnerPorts';
import { landingAnswers } from '../landingTurn';
import { accessPurse, runRest } from './inRun';
import { bestServer, runWorth } from './read';

/**
 * Fills runnerPorts.ts (the seam prompts.ts and the card entries read the Runner's walk readers
 * through) once as it loads. runnerAI.ts imports it for that alone, so the registration's load-time reads sit outside the
 * cycle that holds runnerAI.ts (tests/loadOrder.test.ts: that cycle's reads may only shrink).
 */
registerRunnerPorts({ runWorth, bestServer, runRest, accessPurse, landingAnswers, stopperDenial: stopperDenialWorth });
