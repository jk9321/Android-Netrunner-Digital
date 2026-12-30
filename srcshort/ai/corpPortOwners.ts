import { letInValue, runWorth } from './corp/rez';
import { holdingRezIds, rezMoney } from './corp/rezMoney';
import { runStands } from './corp/hold';
import { runLoss } from './corp/pools';
import { registerCorpPorts } from './corpPorts';
import { thinnestCentrals } from './iceFit';
import { rulesIceServers } from './simpleCorp';
import { rezCostAnswer, rezSetCost } from './rezPayment';

/**
 * The one corpPorts registration: the Corp owners the valuation layer and prompts.ts read, filled as this file loads.
 * No Corp agent owns it, so the Corp agent (simpleCorp.ts) and the AI entry (index.ts) import it and none
 * imports another agent for it. iceServers reads the clean-sheet Corp's ice rules (simpleCorp.ts rulesIceServers).
 */
registerCorpPorts({
  keep: state => rezMoney(state).keep,
  holdingRezIds,
  // The run term in prompts.ts (the hold owner's run stand with its key; the let-in loss)
  runStands,
  runLoss,
  // The trace bid in prompts.ts (a trace that stops the run's steals and trashes)
  letIn: state => letInValue(state),
  // A Psi Game's bids on a successful run (psiBid.ts)
  runWorth: state => runWorth(state),
  // The price of an ice in R&D (handValues.ts placedIce): where the clean-sheet Corp's ice steps would install it (a
  // closure: simpleCorp.ts imports this file, so the function is read when asked, not as this file loads)
  iceServers: (state, card) => rulesIceServers(state, card),
  // The tie between an ice install prompt's servers in prompts.ts: HQ and R&D in the ice fallback's order
  centralOrder: (state, card) => thinnestCentrals(state, card),
  // The way an ice's rez cost is paid (a forfeit or credits): the counts' price, for the rez-cost prompt in prompts.ts
  rezCostAnswer: state => rezCostAnswer(state),
  // What a rez takes from the pool and pays back (a forfeit, hosted credits), for the rez budget in iceValues.ts
  rezPaid: (state, ice, credits) => rezSetCost(state, [ice], credits),
});
