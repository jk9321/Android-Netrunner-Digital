import { CardInstance, GameState, SideCode, cardDef } from '../core';
import { THEMES, Theme, cardSynergy } from './synergyTags';
import { P, pricing } from './pricing';
import { K, type Table } from './params';

/**
 * Deck-aware hand-keeping for the rule-based AI, and the plan switches.
 *
 * Each side keeps a profile of what its own cards do and reward (see
 * each card's `synergy` in src/ai/cards/), counting the identity most, cards in hand or installed
 * next and cards still in the deck least; trashed cards don't count. So
 * the profile follows the game: it shifts as cards are drawn, installed or
 * lost. keepBonus reads it when choosing which cards to keep in hand.
 */

/** Weights and plan switches, measured with AI-vs-AI batches (scripts/corp-losses.ts). */
export const tuning = {
  /** Plan switches: each can be switched off for batches (PLAN_OFF). */
  plan: {
    /** On the Corp's turn, with a click and 2 credits, a tag's worth leaves out this turn's resource trash, which the trash action itself takes (else the Corp never trashes Sebastião's connections). */
    tagTrashNow: true,
    /** The cards from HQ that trashing a resource also costs (Sebastião, Manuel at threat 3) are priced as the Corp's least useful ones, not the flat worth of a card in hand. */
    hqTrashCost: true,
    /** The Corp's planner plays the Runner's next turn out (Jeff's rule; the Runner AI on the board, hidden cards guessed) and scores what it leaves (runnerReply.ts). Remove after learned round 1's ablations. */
    runnerReply: true,
    /** Per deciding side (Jeff's rule): Normal plays its best few actions through to the end of the turn and picks the best turn (turnPlanner.ts). Remove after learned round 1's ablations. */
    turnPlanner: { corp: true, runner: true } as Record<SideCode, boolean>,
    /**
     * The Corp prices its installed ice by what it protects (iceValues.ts protects): the break cost is the cap, scaled by
     * the server's stake. Corp only.
     */
    iceProtects: true,
    /**
     * The Corp prices the agendas it holds in HQ by the Runner's next turn's runs there (evaluate.ts hqAgendasExposure).
     * Corp only. Remove after the combined support-build batch reads it.
     */
    hqExposure: true,
    /**
     * A remote whose root holds an asset (no agenda) is still open to the Corp's next agenda, at that asset's worth (rule
     * 8.5.6a: the install trashes it): while an agenda waits in HQ the ice there keeps the scoring remote's planned stake
     * (iceValues.ts serverStake, board.ts scoringRemote's asset form) and that agenda may be priced into it (handValues.ts
     * playedWorth); with none, an asset in the scoring remote still gives the stake up. Off: an
     * asset closes the remote, so emptying it raised the board's worth and the Corp overwrote its own assets (F273). Corp only.
     * Remove after the combined support-build batch reads it.
     */
    assetRootOpen: true,
    /**
     * The Corp prices advancement counters on ice in its board value (iceValues.ts counteredCost: the telescoping worth
     * of the counters to the ice's threshold), which ADVANCE, every placement answer and the planner's leaf read. Off: the
     * old per-reader prices (ADVANCE's iceAdvanceValue extra, PT Untaian's ice by card code). Corp only. Remove after the
     * combined support-build batch reads it, with the off path's iceAdvanceValue and iceAdvanceWorth.
     */
    iceCounters: true,
    /**
     * A root card's run toll (Manegarm Skunkworks, Cayambe Grid, Cold Site Server) is worth, on each run its server draws,
     * the cheaper of the toll the Runner can pay by its clicks and credits and the access it gives up (effectValues.ts
     * tollWorth), not the toll on every run. Off: the toll alone (Cayambe a flat guess). Corp only. Remove after the combined
     * support-build batch reads it.
     */
    tollStops: true,
    /**
     * An agenda in Archives is found (Jeff 12-15: a person checks Archives; a breach accesses every card there, 7.3.2, 7.4):
     * the Corp prices it as stolen the moment it is there at the leaf (evaluate.ts archivedAgendaLoss), so a line that
     * shuffles it back out (Spin Doctor) carries no loss and ice on Archives buys none back (iceValues.ts serverStake). Off:
     * the measured AI-Runner breach rate (PACE.facedownBreach) over the turns left. Corp only. Remove after the combined
     * support-build batch reads it, with PACE.facedownBreach.
     */
    archivesFound: true,
    /**
     * Clearinghouse is rezzed before the Corp's turn begins, so its trash can fire (corpAI.ts springsOnAccess; rules 8.5.2,
     * 5.6.1b-d). Off: every Hostile asset is treated as an access trap and never rezzed on the Corp's turn.
     */
    clearinghouseRez: true,
    /**
     * An exact search of the Corp's turn for a line that wins the game, played before any judgement (winNow.ts; rules
     * 1.17.2, 1.17.3). Off: the planner and Hard's look-ahead play on with the rule ranking. scoreNow does not cover it:
     * winNow also wins by flatline and by a 7th point that does not come from scoring an agenda, and its lines are tried
     * before keepsScore lets the Corp's own pick stand. Remove after learned round 1's ablations.
     */
    winNow: true,
    /**
     * The same exact search as winNow with the target "score an agenda this turn" (winNow.ts scoreNowAction; rules
     * 1.17.3a-c, 1.18.1, 5.2.6f), played after winNow and before any judgement. Off: the rule ranking and planner.
     * Remove after learned round 1's ablations.
     */
    scoreNow: true,
    /**
     * A two-turn score the counting check finds (countedScore.ts scoreInTwo: the server holds through the Runner's turn
     * against its credits and click credits, rules 3.4.3a, 6.9.2b-c) is held in the Corp agent's memory and played: its
     * steps first, the spare clicks the Corp's own (played as picked), the agenda finished next turn (1.17.3a, 5.2.6f).
     * Remove after learned round 1's ablations.
     */
    scoreInTwo: true,
    /**
     * The Corp's own unrezzed ice is priced as it knows it (effectValues.ts ownIce: the real ice when its rez budget covers
     * it, passed when not; rules 3.4.3a, 6.9.2b-c) in runSuccess and stealOdds. Off: the Runner-side pass rates, so an
     * agenda behind ice the Corp can't pay to rez reads as defended. Corp only.
     */
    ownIceKnown: true,
    /**
     * The planner plays its candidate turns from a guess of R&D, not R&D itself, so a playout that draws (a click to draw,
     * Hedge Fund's riders, Petty Cash) never draws the real top cards (rule 10.2.2a: the cards in R&D are hidden
     * information). The guess is runnerReply.ts guessHidden at the decision's own seed (the same deal for every
     * candidate), so R&D positions both players saw stay put (knownRdSlots) and the Runner's grip is the reply's guess. The
     * plan memory then re-decides after a real draw (its key holds HQ). One deal per decision: every candidate and its held
     * line start from it, and later or multi-card draws take its next cards. Corp only. On by Jeff's rule (the honest version).
     */
    hiddenDraws: true,
    /**
     * The Corp planner's support slot (corp/candidates.ts plannerIntake): the first support play the order filed behind
     * the credit click (an operation, ability or non-agenda advance whose one-step value is below its clicks' credits, not
     * a play that only gains credits on this board: candidates.ts supportPlay) is always played out. Temporary (RULE-NUMBERS-SWITCHES): the base switch of build 1's count and keep; removed
     * once the keep is read (kept on) or the build is dropped. Off: today's intake. Corp only. It also switches RD1
     * (turnPlanner.ts planTurn: a remembered step is decided afresh once a support play the plan never saw is legal).
     */
    supportSlot: true,
    /**
     * The support slot's line is always among the lines the pick may come from and gets the top-k lines' extra reply
     * samples (runnerReply.ts topBudget `pinned`), so a support line valued above the pick is not left out on its one
     * first sample. Temporary (RULE-NUMBERS-SWITCHES): build 1's switch, kept or deleted with the combined batch. Off:
     * topBudget's top k alone. Corp only.
     */
    supportPickable: true,
    /**
     * Part 1b of build 1: the counted two-turn line (corp/lines.ts scoreInTwo, lineHolds) counts counters a card places on
     * the agenda this turn (a placer played on an engine copy after the advances: Flood the Market, Seamless Launch) and
     * La Costa Grid's counter as the next turn begins. Temporary (RULE-NUMBERS-SWITCHES): kept or deleted with the
     * combined batch. Off: advances only. Corp only.
     */
    linePlacers: true,
    /**
     * Support build 2 (assets and upgrades used on board), one switch per part, each the base switch of the build's count
     * and keep (RULE-NUMBERS-SWITCHES: temporary; removed once the combined batch reads, kept on, or the part is dropped).
     * Off: today's play for that part. Corp only, but runnerPlace.
     *   assetRisk     an installed asset behind ice is priced at the iced trash risk in the Corp's view (evaluate.ts
     *                 rootPlace, effectValues.ts rezzedWorth), and the iced risk never above the bare one (cardProfiles.ts
     *                 assetRisk: every iced reader, the Runner's too)
     *   upgradeWorth  an installed upgrade is priced at its server's slot (effectValues.ts rootSlot): central or remote, and
     *                 the formulas that price runs read that server's run share and access (runShare, slotAccess)
     *   upgradeJoins  an upgrade bound for a new remote joins the agendas' remote, and a paid build pair's ice goes in front
     *                 of an upgrades-only remote (corp/placement.ts upgradePartner, iceForUpgrades)
     *   rezThenUse    the Corp's playout line uses a click-only asset as the step after its rez (corp/core.ts playoutLine);
     *                 rezToUse's legality test is not switched (its old form asked the order's first candidate)
     *   rootReads     a root card that places a counter as each Corp turn begins (La Costa Grid) is rezzed for the counters
     *                 it would place on the card in its root (effectValues.ts turnStartPlacerWorth), not its flat keep
     *   coverWorth    the asset line (corpDebts.assetCover: ice from HQ in front first) covers an asset with no money
     *                 profile too when it is worth more behind ice and worth its rez there (corp/placement.ts coverPays)
     *   runnerPlace   the Runner's reads of a root card (its leaf, Chain Reaction, trash-or-leave `left`) take the ice in
     *                 front of its server as the Corp's view does (evaluate.ts rootPlace), so both sides agree on an iced
     *                 asset's worth; off: the Runner reads the bare input. Central or remote stays the Corp's only.
     *                 Removed after the combined batch reads it
     */
    /**
     * F279 (#107: five ice on the scoring remote, HQ and R&D at one each): the ice redirect (corp/placement.ts
     * iceRedirect) is retired; an ice install is offered at HQ, R&D and the scoring remote beside place's own
     * destinations, out of the placementRules debt (corp/candidates.ts placedInstalls), and the planner's intake keeps the
     * order's first ice at the scoring remote while it does not hold (plannerIntake's 'remote' slot). Temporary
     * (RULE-NUMBERS-SWITCHES): read by the combined batch, then removed. Off: today's redirect and remote-only offer. Corp only.
     */
    iceOffers: true,
    /**
     * R1 of the Runner card pass (runner-cardcount-1215: installs and non-money events rank 5th to 8th against an intake
     * of 4): the Runner's look-ahead also plays out, behind its first K, the best row of each install kind and of the
     * non-money events with none in those K (runner/intake.ts runnerIntake, at most PLANNER.runnerSlots). Temporary
     * (RULE-NUMBERS-SWITCHES): the card count's base arm; removed once the card pass's retune reads it. Off: the first K.
     * Runner only.
     */
    runnerIntake: true,
    /**
     * R2 of the Runner card pass (runner-cardcount-1215: 29% of Runner main decisions followed click 1's remembered line
     * with no search, the planner-off ranking's top row): the Runner decides every remembered step afresh, and the fresh
     * pick plays unless that search was capped (runner/intake.ts runnerRedecide, through turnPlanner.ts planTurn's
     * re-decide, the Corp's RD1 owner). Temporary (RULE-NUMBERS-SWITCHES): the card count's off arm; removed once the card
     * pass's retune reads it. Off by default (on alone lost Runner wins and HQ points in its count; it is counted again with
     * two-run turns): a remembered Runner step always plays. Runner only.
     */
    runnerRedecide: false,
    /**
     * Two-run turns of the Runner card pass (runner-cardcount-1215; the line credited no run after its first): the Runner's
     * look-ahead line may run again after a run (turnPlanner.ts playLine), and an R&D breach leaves its accessed cards on
     * the line's board as the Runner's R&D marks, its stolen agendas out of R&D (runner/read.ts runOutcome, rdBreachSeen),
     * so a re-run of R&D is priced off what the first one saw. Temporary (RULE-NUMBERS-SWITCHES): the card count's arm;
     * removed once the card pass's retune reads it. Off: one run per line, the after board as the walk leaves it. Runner only.
     */
    runnerTwoRuns: false,
    /**
     * F285 (Earth Station's one remote churned by installs over its root): an asset or upgrade install that trashes a root
     * card (rule 8.5.6a) takes line 4's credit test (corp/candidates.ts rootTraded), so a trade worth no more than a credit
     * click files behind and the order's continuation no longer plays it before a draw or credit. Temporary
     * (RULE-NUMBERS-SWITCHES): read by the next combined batch, then removed. Off: the install keeps line 4 at any value.
     */
    rootTrades: true,
    /**
     * F285 part 2: an upgrade's slot on HQ (effectValues.ts slotAccess, read by Flagship, Anoetic Void and the run tolls
     * through tollWorth) prices one access there at R&D's density, what HQ refills with over the turns the card stands,
     * not at today's HQ mix (the HQ exposure's quantity). Today's mix made every card played out of HQ raise each HQ
     * protector's worth and every draw lower it. Temporary (RULE-NUMBERS-SWITCHES): read by the next combined batch,
     * then removed. Off: today's HQ, and tollWorth's floor at the deck's average. Corp view only.
     */
    hqSlotDensity: true,
    rezPlacement: { assetRisk: true, upgradeWorth: true, upgradeJoins: true, rezThenUse: true, rootReads: true, coverWorth: true, runnerPlace: true },
    /**
     * Build 1: the money step (Q6, corpDebts.moneyStep) keeps the click where the look-ahead's pick is a support play (the
     * order's `effect` mark), so Q6 no longer plays an econ operation over it (forward board 7: Sudden Commandment over
     * Petty Cash). Temporary (RULE-NUMBERS-SWITCHES): the combined batch keeps or deletes it. Off: Q6 as before. Corp only.
     */
    supportMoneyYield: true,
    /**
     * F280 (#107 T8: Anoetic Void resolved before Manegarm Skunkworks, the Runner at 0 credits): the Corp prices the order
     * of its abilities that triggered together (rules 9.2.8d), each order played to where they have resolved
     * (prompts.ts pricedOrder, answerBoard). Temporary (RULE-NUMBERS-SWITCHES): read by the combined batch, then removed.
     * Off: option 0, the engine's order, as X-05 shipped. Corp only: off in the Runner's frames (sideOff.runner), so the
     * Runner's walk and look-ahead read the Corp's order as option 0 (Runner frozen 12-15) and its own order stays option 0.
     */
    orderPriced: true,
    /**
     * Measurement oracles. Each gives the Corp an answer it can't honestly have, one at a time in a batch
     * (plan_off=+oracle.<name>), to measure what that knowledge is worth before anything is built for it. Every hidden read
     * lives in oracle.ts. Never a default (codeHealth test); off for the Runner (sideOff.runner). grip: the Runner's whole
     * grip counts as seen. safestRemote: the Corp is told whether the Runner AI steals a remote's agenda on its next turn.
     * rd: the Corp knows its own R&D order. think (a decision-quality ceiling, not knowledge): the Corp planner plays 8
     * candidates, the best agenda install and advance always among them, against 4 Runner-reply samples. gripThreat /
     * gripReply: grip's knowledge in one channel only, the threat's (and the Hard search's) deal or the planner's
     * played-out Runner reply, to find where grip's worth flows.
     */
    oracle: { grip: false, safestRemote: false, rd: false, think: false, gripThreat: false, gripReply: false },
    /**
     * The Runner's overrides kept as learned-round debts (RULE-NUMBERS-SWITCHES; tracker L-48), each with its off switch,
     * its deletion arm: on in play (on is today's play), off in a learned round's training batches
     * (plan_off=runnerDebts.<name>). Each is removed with its override: after every learned round it is re-tested on over
     * the new numbers and deleted once it no longer adds strength at 2 SE.
     *   hqRepeat         I83: a same-turn HQ re-run is worth half per earlier run (runs.ts serverWorth), covering for a
     *                    re-run of a seen HQ with nothing new (sureCount does not price it); off: no discount
     *   mulliganRule     the Runner's mulligan by its own rule (prompts.ts mulligan); off: the answer chain decides
     *   fullShareShuffle a full Read-Write Share is trashed to shuffle its 4 back (runnerAI.ts readWriteFullShuffle); off: ranked
     *   tag              REMOVE_TAG's flat score (runnerAI.ts scoreMain; RUNNER_TERMS tagRemoval*), covering for the clear's
     *                    price on the tag clock (tracker F134: the clock's flat clear; F166: its regime A per-turn and 0.1 an
     *                    extra tag); its deletion lost people's clears; off: the board's difference
     *   dig              digValue's Runner half on a draw below the hand size (runnerAI.ts scoreMain), covering for the
     *                    grip's draw value, which nothing else prices; off: a draw is the board's difference (its deletion
     *                    lost people's draws)
     *   dominated        R-184: the Runner's planner drops the credit click while Telework pays more (turnPlanner.ts order
     *                    and intake); its deletion lost strength in Telework decks: it covers for the intake of four (R-179:
     *                    a near-transposition) and the cRoot cliff on money moves (R-202); off: the credit click joins the
     *                    intake
     */
    runnerDebts: { hqRepeat: true, dominated: true, mulliganRule: true, fullShareShuffle: true, tag: true, dig: true },
    /**
     * The Corp's overrides kept as learned-round debts (RULE-NUMBERS-SWITCHES; tracker L-48), each with its off switch:
     * on in play, off in a learned round's training batches (plan_off=corpDebts.<name>), removed with its override.
     *   moneyStep  Q6 (incomeLine.ts moneyPick, corp/core.ts choose), covering for the Corp's credit price (F140); off is its
     *              deletion arm. ON: on the re-counted odds (hiddenPool.ts) the look-ahead alone leaves the econ operations
     *              in HQ and the Corp goes broke (support-gate count, 161 deals: off 54 Corp wins, on 66, all build
     *              switches off 68)
     *   tagFirst   with the Runner tagged, a resource trash first in the order is played over the look-ahead's pick,
     *              covering for the tag's price (a tag the Runner clears on its turn); off is its deletion arm (tagged
     *              trashes lost)
     *   untaianPick  PT Untaian's advancement by its own pick (prompts.ts untaianPick), covering for a placed trap counter's
     *              worth (placedCounterWorth), which the board value does not hold; off: the chain answers
     *   placementRules  the placement rules as deciders (corp/candidates.ts placedInstalls, corp/placement.ts place):
     *              the counted rule's destination alone (B0/B4), place's veto of a pick that breaks the held line's
     *              hold (B2), no agenda over an agenda or asset in the root (B9); covering for where a placed card is
     *              safe, which the look-ahead does not price; off: every proposal offered. The re-test after a learned
     *              round may split it into B0/B4, B2, B9
     *   assetCover   an econ asset the Corp's pick puts bare in a new or empty remote begins an asset line, the cheapest
     *              ice from HQ in front (placement.ts assetCover), covering for the risk the Runner trashes it (kept by Jeff's call); off: the
     *              pick stands
     */
    corpDebts: { moneyStep: true, tagFirst: true, untaianPick: true, placementRules: true, assetCover: true },
  },
};

/**
 * Plan switches off for one side only (Jeff's rule), on top of tuning.plan, as PLAN_OFF writes them (name or name.key). The Runner's
 * list is the Corp's own pieces (its scoring searches, its trash and ice pricing, its knowledge of its own ice) and the
 * measurement oracles.
 */
export const sideOff: Record<SideCode, string[]> = {
  corp: [],
  runner: ['orderPriced', 'scoreNow', 'scoreInTwo', 'tagTrashNow', 'hqTrashCost', 'iceProtects', 'hqExposure', 'assetRootOpen', 'iceCounters', 'tollStops', 'archivesFound', 'clearinghouseRez', 'ownIceKnown', 'oracle', 'rootTrades', 'hqSlotDensity'],
};

/**
 * Switches folded into the code: always on, their off paths deleted. A PLAN_OFF or planWith naming one throws, so a batch
 * written before the fold can't silently test nothing. Each name's history: docs/ai-history.md.
 */
export const FOLDED: readonly string[] = [
  'shortCentral',
  'bypassHold', 'assetReserve',
  'tagThreat', 'breakerFocus', 'saveUp', 'icePlacement', 'agendaStakes', 'lethalHq', 'readWriteFull',
  'archivesChosen', 'centralIce', 'iceDepth', 'oneRemote', 'identities', 'runnerIdentities', 'exposure',
  'assetRezTiming', 'turnStartRez', 'stealCosts', 'rezPaid', 'tagNoClear', 'knownHq', 'hqNoSafer', 'readAssetTrash',
  'castWhileAble', 'clickMoneyRez', 'drawBackLife', 'answerCorpChoice', 'payoutSlide', 'liquidity', 'spareLastClick',
  'transferOfWealth', 'clearinghouseLethal', 'keepKnownHand', 'spinDoctorWait', 'spentSpinDoctor', 'freeInstallPick',
  'measuredAssetRisk', 'promptChains', 'leoValue', 'bangunFaceUp', 'bangunNoBareBait', 'bangunEarlyBait',
  'fundedDepth', 'icePacing', 'iceTrash', 'centralsFirst', 'stopperPlacement', 'mulliganRez', 'purgeValue',
  'affordIce', 'runBudget', 'rezAllowance', 'drawValue', 'blindDraws', 'dig', 'idleUpgrades', 'pettyCash', 'rezToll',
  'saveForOps', 'trojans', 'bioroidClicks', 'clickRate', 'oneClickPrice', 'measuredNov6', 'drawWorthCredits',
  'creditSlide', 'handFilter', 'counterEffects', 'cardProfiles', 'payoutRisk', 'effectValues', 'cardFixes',
  'counterFormulas', 'damageClock', 'corpTurnDamage', 'runOpenness', 'muNeed', 'stealOdds', 'agendaCredits',
  'moneyReach', 'fermenterBank', 'heldMoney', 'brokeSlope', 'agendaBudget', 'agendaClicks', 'holoManMove',
  'plannerScores', 'plannerRunEvents', 'runRest', 'drawCap', 'breakerReach', 'emptyGripRuns', 'plannerRunCredits',
  'keepKnownRd', 'runnerKnown', 'measuredRunShares', 'rezWhenUsed', 'rezToUse', 'flatRates', 'tagClock', 'vicTags',
  'rdMemory', 'sourdough', 'cardPlans', 'madaniClick', 'tankIce', 'digPastLimit', 'freeRez', 'plannerHand',
  'subCosts', 'iceInCredits', 'breakerCredits',
  'oneSetupRule',
  'plannerHold',
  'scoringNoAsset', 'assetCover', 'assetPartner',
  'matchPointRez', 'rdOwnOdds',
  'terminalClock',
  'corpCore', 'rolloutLines', 'agendaTiming', 'tankProtection', 'tankNoEtr', 'moneyTarget', 'plannerBuild', 'plannerAgenda',
  'holdWalk', 'holdWalkTags', 'holdWalkCredits', 'holdWalkSequence', 'holdWalkTolls',
  'ownTrashRisk',
  'modelRez', 'iceGripCap', 'pointClock', 'oneRezMoney', 'rezBudget', 'measuredTurnsLeft', 'clickByPlay',
  'bypass', 'openSteal', 'openStealUnrun', 'iceStopRunner', 'iceStopAnchor', 'plannerSearch', 'plannerSeed', 'plannerDiscard',
  'corpTurnDamageOwn',
  'takeGrain',
];

/**
 * Off switches deleted with every path only they reached: each lost its batch and never shipped on. A PLAN_OFF or planWith
 * naming one throws, as a folded name does. Each name's history: docs/ai-history.md.
 */
export const DELETED: readonly string[] = [
  'threatLeaf', 'threatSpend', 'calibratedRun', 'measuredPass',
  'plannerPatchesOff',
  'reach', 'reachStrength', 'reachTime',
  'searchSamples', 'icePacingPriced',
  'oneCurrency',
  'icePosition', 'hqHeld',
  'pettyCashFirst',
  'replyContenders',
  'runCreditsSlide',
  'rezMoney', 'rigEffects', 'rdTurnsLeft', 'handByCard', 'oneAgendaGuess',
];

/**
 * On switches deleted with the code they switched on. Unlike DELETED, the path left is the one they turned off.
 */
export const DELETED_ON: readonly string[] = ['threatModel', 'threatValues', 'alarmClockThreat', 'threatKey', 'threatKeyPricing', 'runRecord'];

/** Parts of an object switch deleted with the code they switched (runnerDebts.taoFloor, with entryCost's floor). */
export const DELETED_PARTS: readonly string[] = ['runnerDebts.taoFloor', 'corpDebts.cohortTrash'];

/** Throws on a name that isn't a plan switch (a typo, a switch folded into the code, or one deleted), and on a part that
 *  isn't its object switch's own key (F162, F194: else a debt could stay on). */
function checkSwitch(name: string, part?: string) {
  if (!(name in tuning.plan)) {
    if (FOLDED.includes(name)) throw new Error(`plan.${name} was folded into the code (review item 6): it is always on`);
    if (DELETED_ON.includes(name)) throw new Error(`plan.${name} was deleted 2026-11-16 (ai-threat-delete): its off path is what is left`);
    if (DELETED.includes(name)) throw new Error(`plan.${name} was deleted (audit Step 3, Step 4 Stage C7): only the path it shipped with is left`);
    throw new Error(`no plan switch named ${name}`);
  }
  const v: unknown = tuning.plan[name as keyof typeof tuning.plan];
  if (part === undefined || (typeof v === 'object' && v !== null && part in v)) return;
  if (DELETED_PARTS.includes(`${name}.${part}`)) throw new Error(`plan.${name}.${part} was deleted: only the path it shipped with is left`);
  throw new Error(`no plan switch named ${name}.${part}`);
}

/** A switch key (no + or side) checked and split: name, or name.part; three parts throw. */
function switchKey(key: string): [string, string | undefined] {
  const parts = key.split('.');
  if (parts.length > 2) throw new Error(`no plan switch named ${key}`);
  checkSwitch(parts[0], parts[1]);
  return [parts[0], parts[1]];
}

/** The plan with `keys` switched off (a key written +name turns it on). A bare object switch's name sets every part
 *  (writing `true` over the object would leave every part undefined: off). */
export function planWith(plan: typeof tuning.plan, keys: string[]): typeof tuning.plan {
  const out = { ...plan } as Record<string, unknown>;
  for (const key of keys) {
    const on = key.startsWith('+');
    const [name, part] = switchKey(key.replace(/^\+/, ''));
    const v = out[name];
    if (part) out[name] = { ...(v as object), [part]: on };
    else out[name] = typeof v === 'object' && v !== null ? Object.fromEntries(Object.keys(v).map(k => [k, on])) : on;
  }
  return out as typeof tuning.plan;
}

/**
 * Batch scripts' PLAN_OFF (comma-separated): name or name.key switches a
 * piece off for both sides, +name turns one on, and corp:name / runner:name
 * (corp:+name) changes only that side's sideOff list.
 */
export function applyPlanOff(list: string) {
  for (const key of list.split(',').filter(Boolean)) {
    const m = key.match(/^(corp|runner):(.*)$/);
    if (!m) {
      tuning.plan = planWith(tuning.plan, [key]);
      continue;
    }
    const side = m[1] as SideCode;
    const name = m[2];
    switchKey(name.replace(/^\+/, ''));
    sideOff[side] = name.startsWith('+') ? sideOff[side].filter(k => k !== name.slice(1)) : [...sideOff[side], name];
  }
}

// The deciding side and its plan live in the pricing context (pricing.ts)
export { actingSide, asSide } from './pricing';

/** 0 for nothing, about 0.5 for a few cards' worth, approaching 1 for a deck built on it. */
const sat = (x: number) => (x <= 0 ? 0 : x / (x + 4));

export interface Profile {
  /** How much of each theme the side's cards do (enablers), deck included. */
  supply: Record<Theme, number>;
  /** How much the side's cards reward each theme (payoffs), deck included. */
  demand: Record<Theme, number>;
}

const empty = (): Record<Theme, number> => Object.fromEntries(THEMES.map(t => [t, 0])) as Record<Theme, number>;

function add(profile: Profile, card: CardInstance, weight: number) {
  const { gives, wants } = cardSynergy(cardDef(card));
  for (const [t, w] of Object.entries(gives ?? {})) profile.supply[t as Theme] += w * weight;
  for (const [t, w] of Object.entries(wants ?? {})) profile.demand[t as Theme] += w * weight;
}

const blank = (): Profile => ({ supply: empty(), demand: empty() });

const corpInstalled = (state: GameState) => Object.values(state.corp.servers).flatMap(s => [...s.root, ...s.ice]);
const runnerInstalled = (state: GameState) => {
  const rig = [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources];
  return [...rig, ...rig.flatMap(c => c.hostedCards ?? [])];
};

/**
 * `side`'s own profile in this position: each card weighted by where it is, the entries synergyIdentity (the identity),
 * synergyLive (in hand or installed) and synergyDeck (still in the deck).
 */
function buildOwn(state: GameState, side: SideCode): Profile {
  const p = blank();
  const [identity, hand, installed, deck] =
    side === 'corp'
      ? [state.corp.identity, state.corp.hq, corpInstalled(state), state.corp.rd]
      : [state.runner.identity, state.runner.grip, runnerInstalled(state), state.runner.stack];
  const live = P(K.synergyLive);
  add(p, identity, P(K.synergyIdentity));
  for (const c of installed) add(p, c, live);
  for (const c of hand) add(p, c, live);
  for (const c of deck) add(p, c, P(K.synergyDeck));
  return p;
}

/** Profiles by the table their weights came from (learned round 1 part 1: the frame's table), side and position. */
let ownCache = new WeakMap<Table, Record<SideCode, WeakMap<GameState, Profile>>>();
/** Empties the profiles (between games of a training run: scripts/cache-clears.ts). */
export const clearOwnCache = (): void => {
  ownCache = new WeakMap();
};

/** `side`'s own deck profile in this position. */
export function deckProfile(state: GameState, side: SideCode): Profile {
  const table = pricing().table;
  let byTable = ownCache.get(table);
  if (!byTable) ownCache.set(table, (byTable = { corp: new WeakMap(), runner: new WeakMap() }));
  let p = byTable[side].get(state);
  if (p && ownAudit.on) {
    // The audit (test-only, learned round 1 proof 3): a profile served from the map, worked out again in the asking frame
    ownAudit.checked++;
    if (JSON.stringify(buildOwn(state, side)) !== JSON.stringify(p)) ownAudit.mismatches++;
  }
  if (!p) byTable[side].set(state, (p = buildOwn(state, side)));
  return p;
}
/** On-hit audit of deckProfile's map (test-only: scripts/learn/proofs, proof 3). */
export const ownAudit = { on: false, checked: 0, mismatches: 0 };

/** Extra reason to keep a Runner card in hand: how well it fits the deck's plan (0 to about 1). */
export function keepBonus(state: GameState, card: CardInstance): number {
  const side = cardDef(card).side_code as SideCode;
  // The Runner's only: the Corp's hand-keeping lost its batch; docs/ai-history.md tuning.keep
  if (side === 'corp') return 0;
  const own = deckProfile(state, side);
  const syn = cardSynergy(cardDef(card));
  let v = 0;
  for (const [t, w] of Object.entries(syn.gives ?? {})) v += (w ?? 0) * sat(own.demand[t as Theme] - (syn.wants?.[t as Theme] ?? 0) * P(K.synergyLive));
  for (const [t, w] of Object.entries(syn.wants ?? {})) v += (w ?? 0) * sat(own.supply[t as Theme] - (syn.gives?.[t as Theme] ?? 0) * P(K.synergyLive));
  return Math.min(1, v);
}
