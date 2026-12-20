import { letInValue } from './corp/rez';
import { holdingRezIds, rezMoney } from './corp/rezMoney';
import { runStands } from './corp/hold';
import { runLoss } from './corp/pools';
import { registerCorpPorts } from './corpPorts';
import { thinnestCentrals } from './corp/placement';
import { offeredIceServers } from './corp/candidates';
import { rezCostAnswer, rezSetCost } from './rezPayment';

/**
 * The one corpPorts registration: the Corp owners the valuation layer and prompts.ts read, filled as this file loads.
 * No Corp agent owns it, so every Corp agent (corpAI.ts, simpleCorp.ts) and the AI entry (index.ts) import it and none
 * imports another agent for it.
 */
registerCorpPorts({
  keep: state => rezMoney(state).keep,
  holdingRezIds,
  // The run term in prompts.ts (the hold owner's run stand with its key; the let-in loss)
  runStands,
  runLoss,
  // The trace bid in prompts.ts (a trace that stops the run's steals and trashes)
  letIn: state => letInValue(state),
  // The price of an ice in R&D (handValues.ts placedIce): where the order offers its install
  iceServers: offeredIceServers,
  // The tie between an ice install prompt's servers in prompts.ts: HQ and R&D in the ice fallback's order
  centralOrder: (state, card) => thinnestCentrals(state, card),
  // The way an ice's rez cost is paid (a forfeit or credits): the counts' price, for the rez-cost prompt in prompts.ts
  rezCostAnswer: state => rezCostAnswer(state),
  // What a rez takes from the pool and pays back (a forfeit, hosted credits), for the rez budget in iceValues.ts
  rezPaid: (state, ice, credits) => rezSetCost(state, [ice], credits),
});
