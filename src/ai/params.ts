/**
 * The AI's learnable settings (learned round 1, part 1: part1-brief.md 2.1; RULE-NUMBERS-SWITCHES): one record per entry
 * ruled learnable in part 0 (netrunner-ai/learned-round-1/part0/ruling.csv, keyed to beta 779cc722; `rows` names the
 * ruling rows each entry replaced, a frozen copy is tests/fixtures/learn/ruled-literals.csv). An entry's VALUE lives in
 * one place only: a table (round-0.json holds today's values, the play table). The registry holds no value: what an
 * entry is, which sides' vectors it is in (part 0's (side, side) read cell), its bounds and scale, its group (entries that
 * move as one in training), the quantity that owns it (docs/ai-priced-quantities.md) and why the game state cannot give it.
 *
 * Reading: `RATES.handCore` (pricing.ts P) reads the current pricing frame's table by numeric key. Which table a frame
 * reads is pricing.ts's (asSide, modelling). A read is always inside a function body (tests/learnParams.test.ts): a
 * value computed at module load would keep round-0 for the whole run.
 *
 * Anchors, not entries (spec D1): creditSlide's slope of 1 per credit at the need (valueModel.ts) and RATES.rigCardScale
 * 2 stay fixed constants; they hold the scale the entries are measured in.
 */
import ROUND_0 from './params/round-0.json';
import ROUND_1 from './params/round-1.json';

export type ParamScale = 'log' | 'linear' | 'int';

export interface ParamEntry {
  /** The name read as K.<id>. */
  readonly id: string;
  /** The ruling.csv rows (literal ids at beta 779cc722) this entry replaced; several rows: one quantity read in several places. */
  readonly rows: readonly number[];
  /** The training vectors it is in: the sides whose own frames read it in part 0's count (empty: no reads counted). */
  readonly sides: readonly ('corp' | 'runner')[];
  /** Lowest and highest value training may give it. */
  readonly bounds: readonly [number, number];
  readonly scale: ParamScale;
  /** Entries that move as one in training. */
  readonly group?: string;
  /** Its owning quantity (docs/ai-priced-quantities.md row) or function. */
  readonly owner: string;
  /** Why the game state cannot give it (RULE-NUMBERS-SWITCHES). */
  readonly reason: string;
}

/** Every entry. Order is the numeric key; pointStep1..7 are contiguous (pointValue reads K.pointStep1 + step - 1). */
export const ENTRIES = [
  { id: "handCore", rows: [2], sides: ["corp", "runner"], bounds: [0.67, 6.0], scale: "log", group: "hand",
    owner: "V3 A card in the grip / HQ (RATES)",
    reason: "worth of a core hand card; no count gives it" },
  { id: "drawnCard", rows: [4], sides: ["corp", "runner"], bounds: [0.53, 4.8], scale: "log", group: "hand",
    owner: "Card draw (RATES.drawnCard)",
    reason: "worth of a drawn card" },
  { id: "tagAgainstRunner", rows: [6], sides: ["corp", "runner"], bounds: [1.0, 9.0], scale: "log", group: "tags",
    owner: "Tag loss (RATES.tagAgainstRunner)",
    reason: "base worth of a tag against the Runner" },
  { id: "ice", rows: [7], sides: ["corp", "runner"], bounds: [0.3333, 3.0], scale: "log", group: "iceGuard",
    owner: "valueModel.ts",
    reason: "Corp 12-04: holds the scale of installed ice (unrezzed and rezzed share)." },
  { id: "rezzedIceCostShare", rows: [8], sides: [], bounds: [0.2, 1.8], scale: "log", group: "rates",
    owner: "valueModel RATES",
    reason: "0 counted reads (read by key lookup the counter may miss): part 1 confirms a reader, else the row is dead and deleted; identityPower is overridden to 0 for Issuaq by F201" },
  { id: "anyBreaker", rows: [9], sides: ["corp", "runner"], bounds: [0.67, 6.0], scale: "log", group: "rig",
    owner: "Rig worth (RATES.anyBreaker)",
    reason: "worth of the first breaker (a Runner quantity: R-D's copy wins where we differ)" },
  { id: "hostedCreditCounter", rows: [12], sides: [], bounds: [0.2, 1.8], scale: "log", group: "rates",
    owner: "valueModel RATES",
    reason: "0 counted reads (read by key lookup the counter may miss): part 1 confirms a reader, else the row is dead and deleted; identityPower is overridden to 0 for Issuaq by F201" },
  { id: "virusCounter", rows: [13], sides: ["corp", "runner"], bounds: [0.23, 2.1], scale: "log", group: "counters",
    owner: "RATES.counters.virus",
    reason: "a virus counter's worth (a Runner quantity: R-D's copy wins where we differ)" },
  { id: "scoredAgendaCounter", rows: [14], sides: [], bounds: [0.5, 4.5], scale: "log", group: "rates",
    owner: "valueModel RATES",
    reason: "0 counted reads (read by key lookup the counter may miss): part 1 confirms a reader, else the row is dead and deleted; identityPower is overridden to 0 for Issuaq by F201" },
  { id: "identityPowerCounter", rows: [15], sides: [], bounds: [0.2667, 2.4], scale: "log", group: "rates",
    owner: "valueModel RATES",
    reason: "0 counted reads (read by key lookup the counter may miss): part 1 confirms a reader, else the row is dead and deleted; identityPower is overridden to 0 for Issuaq by F201" },
  { id: "cardDrawn", rows: [16], sides: ["corp", "runner"], bounds: [0.17, 1.5], scale: "log", group: "hand",
    owner: "RATES.cardDrawn",
    reason: "worth of a card drawn by an effect" },
  { id: "defaultKeep", rows: [17], sides: ["corp", "runner"], bounds: [0.3333, 3.0], scale: "log", group: "rates",
    owner: "valueModel.ts",
    reason: "Corp 12-04: default keep for cards with no CARD_VALUES entry." },
  { id: "defaultRig", rows: [20], sides: [], bounds: [0.6667, 6.0], scale: "log", group: "rates",
    owner: "valueModel RATES",
    reason: "0 counted reads (read by key lookup the counter may miss): part 1 confirms a reader, else the row is dead and deleted; identityPower is overridden to 0 for Issuaq by F201" },
  { id: "click", rows: [21], sides: ["corp", "runner"], bounds: [1.0, 3.75], scale: "log", group: "click",
    owner: "Click price (CLICK)",
    reason: "a click in credits; bound by Jeff's inequality CLICK >= 1" },
  { id: "slideBelow", rows: [24], sides: ["corp", "runner"], bounds: [0.2667, 2.4], scale: "log", group: "creditSlide",
    owner: "Credit slide (creditSlide)",
    reason: "the slide's shape (spec D1); move as one group" },
  { id: "slideOver", rows: [26], sides: ["corp", "runner"], bounds: [0.1, 0.9], scale: "log", group: "creditSlide",
    owner: "Credit slide (creditSlide)",
    reason: "the slide's shape (spec D1); move as one group" },
  { id: "slideBank", rows: [27], sides: ["corp", "runner"], bounds: [1.167, 10.5], scale: "log", group: "creditSlide",
    owner: "Credit slide (creditSlide)",
    reason: "the slide's shape (spec D1); move as one group" },
  { id: "slideBankSpan", rows: [28], sides: ["corp", "runner"], bounds: [1.667, 15.0], scale: "log", group: "creditSlide",
    owner: "Credit slide (creditSlide)",
    reason: "the slide's shape (spec D1); move as one group" },
  { id: "brokeCredits", rows: [29], sides: ["corp", "runner"], bounds: [1.33, 12.0], scale: "log", group: "creditSlide",
    owner: "Credit slide (BROKE_CREDITS)",
    reason: "credits below which a side is broke" },
  { id: "pointStep1", rows: [30], sides: ["corp", "runner"], bounds: [3.5556, 12.0], scale: "log", group: "POINT_STEPS",
    owner: "A game end / points (POINT_STEPS)",
    reason: "the point curve; move as a shape (group SPSA); values unchanged by F201, which only re-points readers to progress. Floor round-0 / 2.25 (R-281): round 1 left the curve at round-0 / 1.5, and the screen's swing is the nearer bound" },
  { id: "pointStep2", rows: [31], sides: ["corp", "runner"], bounds: [3.5556, 12.0], scale: "log", group: "POINT_STEPS",
    owner: "A game end / points (POINT_STEPS)",
    reason: "the point curve; move as a shape (group SPSA); values unchanged by F201, which only re-points readers to progress. Floor round-0 / 2.25 (R-281): round 1 left the curve at round-0 / 1.5, and the screen's swing is the nearer bound" },
  { id: "pointStep3", rows: [32], sides: ["corp", "runner"], bounds: [4.0, 13.5], scale: "log", group: "POINT_STEPS",
    owner: "A game end / points (POINT_STEPS)",
    reason: "the point curve; move as a shape (group SPSA); values unchanged by F201, which only re-points readers to progress. Floor round-0 / 2.25 (R-281): round 1 left the curve at round-0 / 1.5, and the screen's swing is the nearer bound" },
  { id: "pointStep4", rows: [33], sides: ["corp", "runner"], bounds: [4.4444, 15.0], scale: "log", group: "POINT_STEPS",
    owner: "A game end / points (POINT_STEPS)",
    reason: "the point curve; move as a shape (group SPSA); values unchanged by F201, which only re-points readers to progress. Floor round-0 / 2.25 (R-281): round 1 left the curve at round-0 / 1.5, and the screen's swing is the nearer bound" },
  { id: "pointStep5", rows: [34], sides: ["corp", "runner"], bounds: [5.3333, 18.0], scale: "log", group: "POINT_STEPS",
    owner: "A game end / points (POINT_STEPS)",
    reason: "the point curve; move as a shape (group SPSA); values unchanged by F201, which only re-points readers to progress. Floor round-0 / 2.25 (R-281): round 1 left the curve at round-0 / 1.5, and the screen's swing is the nearer bound" },
  { id: "pointStep6", rows: [35], sides: ["corp", "runner"], bounds: [6.6667, 22.5], scale: "log", group: "POINT_STEPS",
    owner: "A game end / points (POINT_STEPS)",
    reason: "the point curve; move as a shape (group SPSA); values unchanged by F201, which only re-points readers to progress. Floor round-0 / 2.25 (R-281): round 1 left the curve at round-0 / 1.5, and the screen's swing is the nearer bound" },
  { id: "pointStep7", rows: [36], sides: ["corp", "runner"], bounds: [6.6667, 22.5], scale: "log", group: "POINT_STEPS",
    owner: "A game end / points (POINT_STEPS)",
    reason: "the point curve; move as a shape (group SPSA); values unchanged by F201, which only re-points readers to progress. Floor round-0 / 2.25 (R-281): round 1 left the curve at round-0 / 1.5, and the screen's swing is the nearer bound" },
  { id: "corpPoints", rows: [37], sides: ["corp"], bounds: [0.33, 3.0], scale: "log",
    owner: "valueModel.ts",
    reason: "Corp coordinator: Corp-only, 0.33..3" },
  { id: "handFilter", rows: [44], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "hand",
    owner: "handFilter",
    reason: "share kept by the hand filter" },
  { id: "buildLayers", rows: [46, 49], sides: ["corp"], bounds: [0.83, 7.5], scale: "log", group: "buildTarget",
    owner: "Credit slide: buildTargets (valueModel.ts)",
    reason: "the credits a deck wants banked to build; no state count gives the ice multiple" },
  { id: "moneyReach", rows: [52], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "money",
    owner: "MONEY_REACH",
    reason: "share of a money op's gain its held cost earns" },
  { id: "brokeSlope", rows: [53], sides: ["corp"], bounds: [0.3333, 3.0], scale: "log", group: "creditSlide",
    owner: "valueModel.ts",
    reason: "Corp 12-04: Corp vector only (the Corp's first-credit slope); the Runner's frames keep today's value in round 1." },
  { id: "liquidityLift", rows: [54], sides: ["corp", "runner"], bounds: [1.0, 2.0], scale: "linear", group: "money",
    owner: "Credit owner: payoutSlide (LIQUIDITY_LIFT)",
    reason: "liquidity lift while short; at least 1" },
  { id: "payoutWait", rows: [58], sides: ["corp", "runner"], bounds: [0.5, 1.0], scale: "linear", group: "payoutRisk",
    owner: "PAYOUT_RISK",
    reason: "a later credit's discount (a guess, not measured); both vectors (part 1 review R4: part 0's 0 reads were a counter miss, proof 7 counts 6.6M Corp and 16.7M Runner own-frame reads)" },
  { id: "payoutClickWait", rows: [59], sides: ["corp", "runner"], bounds: [0.5, 1.0], scale: "linear",
    owner: "PAYOUT_RISK",
    reason: "a later credit's discount (a guess, not measured). Its own coordinate (R-281): 1 is a real ceiling (a payout taken with a click is never worth more than banked); in payoutRisk it held the group's swing at 0 once round 1 put it there. At 1 its screen swing is 0, so in the Runner's vector it stays at 1 in practice (the Corp's 0.93 can move)" },
  { id: "payoutCorpBare", rows: [60], sides: ["corp", "runner"], bounds: [0.0, 0.5], scale: "linear", group: "payoutRisk",
    owner: "PAYOUT_RISK",
    reason: "per-turn trash risk named as a guess" },
  { id: "payoutRunnerUntagged", rows: [63], sides: ["corp", "runner"], bounds: [0.0, 0.5], scale: "linear", group: "payoutRisk",
    owner: "PAYOUT_RISK",
    reason: "per-turn trash risk named as a guess" },
  { id: "barePriorTurns", rows: [64], sides: ["corp", "runner"], bounds: [1.0, 9.0], scale: "log", group: "payoutRisk",
    owner: "BARE_PRIOR_TURNS",
    reason: "prior weight against this game's record" },
  { id: "econScale", rows: [72], sides: ["corp"], bounds: [0.2, 1.8], scale: "log", group: "econ",
    owner: "Econ asset worth (cardProfiles ECON_SCALE)",
    reason: "share of an econ asset's payout counted as worth; no count gives it" },
  { id: "tagReadyInHand", rows: [77], sides: ["corp"], bounds: [0.0, 1.0], scale: "linear", group: "tagReady",
    owner: "tagReady (cardPlans, F181)",
    reason: "readiness shares for tag punishers without a tag (Corp vector only: proof 7 counted 0 Runner own-frame reads, part 1 review ruling 1)" },
  { id: "tagReadyNone", rows: [78], sides: ["corp"], bounds: [0.0, 1.0], scale: "linear", group: "tagReady",
    owner: "tagReady (cardPlans, F181)",
    reason: "readiness shares for tag punishers without a tag (Corp vector only: proof 7 counted 0 Runner own-frame reads, part 1 review ruling 1)" },
  { id: "soonNow", rows: [119], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "SOON",
    owner: "Hand: SOON",
    reason: "discount of a card played now / later" },
  { id: "soonLater", rows: [120], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "SOON",
    owner: "Hand: SOON",
    reason: "discount of a card played now / later" },
  { id: "handFloor", rows: [121], sides: ["corp", "runner"], bounds: [0.17, 1.5], scale: "log", group: "hand",
    owner: "HAND_FLOOR",
    reason: "floor worth of any card in hand" },
  { id: "anyBreakerExtra", rows: [122], sides: ["corp", "runner"], bounds: [1.33, 12.0], scale: "log", group: "rig",
    owner: "playedWorth",
    reason: "the first breaker's extra (a Runner quantity: R-D's copy wins where we differ)" },
  { id: "oneUseDivisor", rows: [123, 163], sides: ["corp", "runner"], bounds: [1.5, 6.0], scale: "linear", group: "oneUse",
    owner: "playedWorth",
    reason: "one-use card's divisor (a Runner quantity: R-D's copy wins where we differ)" },
  { id: "clickWorthCap", rows: [126], sides: ["corp", "runner"], bounds: [1.0, 9.0], scale: "log", group: "click",
    owner: "clickWorth",
    reason: "clamp of a click's worth (a Runner quantity: R-D's copy wins where we differ)" },
  { id: "iceStop", rows: [129], sides: ["corp", "runner"], bounds: [2.67, 24.0], scale: "log", group: "ice",
    owner: "ICE_STOP",
    reason: "worth of ice that stops the Runner" },
  { id: "iceUnguarded", rows: [132], sides: ["corp"], bounds: [0.0, 1.0], scale: "linear", group: "iceGuard",
    owner: "Ice worth: unguarded server (iceValues)",
    reason: "share of an ice's worth on a server with nothing to guard" },
  { id: "icePlanned", rows: [133], sides: ["corp"], bounds: [0.0, 1.0], scale: "linear", group: "iceGuard",
    owner: "Ice worth: planned agenda server (iceValues)",
    reason: "share of the swing an agenda planned behind this ice adds" },
  { id: "rezNowShare", rows: [135], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "rezShare",
    owner: "REZ_NOW_SHARE / REZ_NEXT_SHARE",
    reason: "share of an unrezzed ice counted by when the rez can be paid" },
  { id: "rezNextShare", rows: [136], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "rezShare",
    owner: "REZ_NOW_SHARE / REZ_NEXT_SHARE",
    reason: "share of an unrezzed ice counted by when the rez can be paid" },
  { id: "breakerClockTurns", rows: [139], sides: ["corp", "runner"], bounds: [1.33, 12.0], scale: "log", group: "ice",
    owner: "breakerTypeWorth",
    reason: "turns-left scale of the clock" },
  { id: "deckPrior", rows: [141], sides: ["corp", "runner"], bounds: [1.0, 9.0], scale: "log", group: "ice",
    owner: "DECK_PRIOR",
    reason: "decklist weight against shown ice" },
  { id: "aiBreakerShare", rows: [142], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "rig",
    owner: "AI_BREAKER_SHARE",
    reason: "an AI breaker's share per type" },
  { id: "digPressureMid", rows: [146], sides: ["corp"], bounds: [0.0, 1.0], scale: "linear", group: "digValue",
    owner: "V17 digValue (Corp half)",
    reason: "pressure step between the score bands" },
  { id: "digIceCap", rows: [149], sides: ["corp"], bounds: [0.4, 3.6], scale: "log", group: "digValue",
    owner: "V17 digValue (Corp half)",
    reason: "cap on a draw's extra worth" },
  { id: "digIceSlope", rows: [150], sides: ["corp"], bounds: [1.0, 9.0], scale: "log", group: "digValue",
    owner: "V17 digValue (Corp half)",
    reason: "slope of the odds; moves with the cap" },
  { id: "digMoneyCap", rows: [151], sides: ["corp"], bounds: [0.4, 3.6], scale: "log", group: "digValue",
    owner: "V17 digValue (Corp half)",
    reason: "cap on a draw's extra worth" },
  { id: "digMoneySlope", rows: [152], sides: ["corp"], bounds: [1.0, 9.0], scale: "log", group: "digValue",
    owner: "V17 digValue (Corp half)",
    reason: "slope of the odds; moves with the cap" },
  { id: "agendaClick", rows: [165], sides: ["corp", "runner"], bounds: [0.67, 6.0], scale: "log", group: "agenda",
    owner: "V16 A Corp click spent advancing (AGENDA_CLICK)",
    reason: "what an advancing click could build" },
  { id: "tagClockTaggedShare", rows: [173], sides: ["corp"], bounds: [0.0, 1.0], scale: "linear", group: "tagClock",
    owner: "Tag loss (evaluate.ts tagLoss)",
    reason: "share of the per-turn loss a held tag costs when cleared later" },
  { id: "tagClockTaggedExtra", rows: [174], sides: ["corp"], bounds: [0.033, 0.3], scale: "log", group: "tagClock",
    owner: "Tag loss (evaluate.ts tagLoss)",
    reason: "each further tag's extra" },
  { id: "tagClockShare", rows: [175], sides: ["corp", "runner"], bounds: [0.5, 4.5], scale: "log", group: "tagClock",
    owner: "Tag loss (tagLoss)",
    reason: "clamp shape of the tag clock" },
  { id: "tagClockExtra", rows: [176], sides: ["corp", "runner"], bounds: [0.03333, 0.3], scale: "log", group: "tagClock",
    owner: "Tag loss (tagLoss)",
    reason: "clamp shape of the tag clock" },
  { id: "subUnknown", rows: [182, 184, 1379, 1380], sides: ["runner"], bounds: [0.6667, 6.0], scale: "log", group: "sub.unknown",
    owner: "Cost to get past one ice (icePrice) / subroutineCost",
    reason: "an unparsed subroutine's default price; nothing in the state names it; 0 reads on the 690-game g1: held at placeholder (nothing to train)" },
  { id: "subInstall", rows: [183], sides: ["corp", "runner"], bounds: [0.5, 4.5], scale: "log", group: "sub.install",
    owner: "Cost to get past one ice (runs.ts SUB_ROWS install, trashType)",
    reason: "the Corp's free install from a subroutine (and trashType's floor with no card of the type, R-125): a Corp gain in Runner credits; the state gives the card, not its worth" },
  { id: "subIceStrength1", rows: [185], sides: [], bounds: [0.5, 4.5], scale: "log", group: "sub.iceStrength",
    owner: "Cost to get past one ice (SUB_ROWS iceStrength1)",
    reason: "a subroutine row price: what letting it resolve costs, in credits; the game state gives the effect, not its worth to the Runner; 0 reads on the 690-game g1: held at placeholder (nothing to train)" },
  { id: "subIceStrength2", rows: [187], sides: [], bounds: [0.8333, 7.5], scale: "log", group: "sub.iceStrength",
    owner: "Cost to get past one ice (SUB_ROWS iceStrength2)",
    reason: "a subroutine row price: what letting it resolve costs, in credits; the game state gives the effect, not its worth to the Runner; 0 reads on the 690-game g1: held at placeholder (nothing to train)" },
  { id: "subToGrip", rows: [188], sides: [], bounds: [0.1667, 1.5], scale: "log", group: "sub.toGrip",
    owner: "Cost to get past one ice (SUB_ROWS toGrip)",
    reason: "a bounced card: half a trashed card (the reinstall click is clickRate since R-254 rev 2); read once, in runs.ts bouncedCardPrice (R-253 item 7: SUB_ROWS toGrip and walkWorth endParts both read it; row 1381 deleted as its copy); the known card waits for R-257; 0 reads in the pool: held" },
  { id: "subRemoveFromHeap", rows: [189], sides: ["corp", "runner"], bounds: [0.1, 0.9], scale: "log", group: "sub.corpGain",
    owner: "Cost to get past one ice (SUB_ROWS Corp-side rows)",
    reason: "what a Corp gain from a subroutine (a credit, a draw, a selection, a heap removal) costs the Runner; one multiplier for all, keeping today's ratios (R-135's 0.3/0.4 inconsistency kept until a count)" },
  { id: "subSelection", rows: [190], sides: ["corp", "runner"], bounds: [0.1333, 1.2], scale: "log", group: "sub.corpGain",
    owner: "Cost to get past one ice (SUB_ROWS Corp-side rows)",
    reason: "what a Corp gain from a subroutine (a credit, a draw, a selection, a heap removal) costs the Runner; one multiplier for all, keeping today's ratios (R-135's 0.3/0.4 inconsistency kept until a count)" },
  { id: "subGainLoses", rows: [193], sides: [], bounds: [0.1, 0.9], scale: "log", group: "sub.corpGain",
    owner: "Cost to get past one ice (SUB_ROWS gainLoses)",
    reason: "Anvil's Corp credit, gain1's price; 0 reads on the 690-game g1: held at placeholder (nothing to train)" },
  { id: "subOrEndRun", rows: [194], sides: ["corp", "runner"], bounds: [1.667, 15.0], scale: "log",
    owner: "Cost to get past one ice (SUB_ROWS orEndRun)",
    reason: "the Corp's choice of trash-a-program or end (R-128): a compromise price the state does not give" },
  { id: "subDiviner", rows: [195], sides: ["corp", "runner"], bounds: [1.333, 12.0], scale: "log",
    owner: "Cost to get past one ice (SUB_ROWS diviner)",
    reason: "Diviner: an end half the time, priced as credits (R-10g)" },
  { id: "subGainPerTag", rows: [198], sides: [], bounds: [0.1, 0.9], scale: "log", group: "sub.corpGain",
    owner: "Cost to get past one ice (SUB_ROWS Corp-side rows)",
    reason: "what a Corp gain from a subroutine (a credit, a draw, a selection, a heap removal) costs the Runner; one multiplier for all, keeping today's ratios (R-135's 0.3/0.4 inconsistency kept until a count)" },
  { id: "subGain1", rows: [200], sides: ["corp", "runner"], bounds: [0.1, 0.9], scale: "log", group: "sub.corpGain",
    owner: "Cost to get past one ice (SUB_ROWS Corp-side rows)",
    reason: "what a Corp gain from a subroutine (a credit, a draw, a selection, a heap removal) costs the Runner; one multiplier for all, keeping today's ratios (R-135's 0.3/0.4 inconsistency kept until a count)" },
  { id: "subGain1Draw", rows: [201], sides: ["corp", "runner"], bounds: [0.2667, 2.4], scale: "log", group: "sub.corpGain",
    owner: "Cost to get past one ice (SUB_ROWS Corp-side rows)",
    reason: "what a Corp gain from a subroutine (a credit, a draw, a selection, a heap removal) costs the Runner; one multiplier for all, keeping today's ratios (R-135's 0.3/0.4 inconsistency kept until a count)" },
  { id: "subGainN", rows: [202], sides: [], bounds: [0.1333, 1.2], scale: "log", group: "sub.corpGain",
    owner: "Cost to get past one ice (SUB_ROWS Corp-side rows)",
    reason: "what a Corp gain from a subroutine (a credit, a draw, a selection, a heap removal) costs the Runner; one multiplier for all, keeping today's ratios (R-135's 0.3/0.4 inconsistency kept until a count)" },
  { id: "subDraw", rows: [204], sides: ["corp", "runner"], bounds: [0.1667, 1.5], scale: "log", group: "sub.corpGain",
    owner: "Cost to get past one ice (SUB_ROWS Corp-side rows)",
    reason: "what a Corp gain from a subroutine (a credit, a draw, a selection, a heap removal) costs the Runner; one multiplier for all, keeping today's ratios (R-135's 0.3/0.4 inconsistency kept until a count)" },
  { id: "trashedCardCap", rows: [205], sides: ["corp", "runner"], bounds: [4.0, 16.0], scale: "int", group: "trashedCardCost",
    owner: "Cost to get past one ice (trashedCardCost / rigCardTrashCost)",
    reason: "the cap on a trashed card's price (spec D1, trashedCardCost's shape); its +1 is trashedCardReplace" },
  { id: "trashedCardReplace", rows: [], sides: ["corp", "runner"], bounds: [0.0, 3.0], scale: "linear", group: "trashedCardCost",
    owner: "Cost to get past one ice (trashedCardCost / rigCardTrashCost)",
    reason: "the time to find a trashed card again, beside its install cost and clickRate's reinstall click (R-D note on row 205; part0/ruling-reconciled.md 'rows the script missed': an inline 1 the part 0 script skips, so no row; part 1 review R3)" },
  { id: "unknownIceRichAt", rows: [210, 259], sides: ["runner"], bounds: [2.0, 6.0], scale: "int", group: "unknownIce.richAt",
    owner: "Cost to get past one ice (icePrice, unknown ice)",
    reason: "the Corp credits at which an unknown ice is guessed rezzable; one group with passOdds' 3 (row 252). Third copy of the idea: BROKE_CREDITS 4 (one owner later, tracker R-253 note)" },
  { id: "unknownIceCreditsRich", rows: [211], sides: ["runner"], bounds: [0.5, 4.5], scale: "log", group: "unknownIce.credits",
    owner: "Cost to get past one ice (icePrice, unknown ice)",
    reason: "the unknown-ice guess (spec D1, a named D4 approximation): credits an unseen ice will take, rich or broke Corp" },
  { id: "unknownIceCreditsBroke", rows: [212], sides: ["runner"], bounds: [0.1667, 1.5], scale: "log", group: "unknownIce.credits",
    owner: "Cost to get past one ice (icePrice, unknown ice)",
    reason: "the unknown-ice guess (spec D1, a named D4 approximation): credits an unseen ice will take, rich or broke Corp" },
  { id: "denyRemote", rows: [215], sides: ["runner"], bounds: [0.0, 1.0], scale: "linear", group: "deny",
    owner: "What an access is worth (stealWorth)",
    reason: "the share of the Corp's point gain a steal denies (Jeff's rule names the shape, not the share)" },
  { id: "denyCentral", rows: [216], sides: ["runner"], bounds: [0.0, 1.0], scale: "linear", group: "deny",
    owner: "What an access is worth (stealWorth)",
    reason: "the share of the Corp's point gain a steal denies (Jeff's rule names the shape, not the share)" },
  { id: "iceBumpCap", rows: [218], sides: ["runner"], bounds: [0.0, 1.0], scale: "linear", group: "iceBump",
    owner: "Agenda odds, Runner view (rootAgendaOdds + iceBump)",
    reason: "trap/agenda odds' flat part over ice (D1): how much more the Corp guards agendas; not a count of the pool. Kept below 1 (cap 0.9 >= 0.45 + base)" },
  { id: "iceBumpMax", rows: [219], sides: ["runner"], bounds: [0.0, 1.0], scale: "linear", group: "iceBump",
    owner: "Agenda odds, Runner view (rootAgendaOdds + iceBump)",
    reason: "trap/agenda odds' flat part over ice (D1): how much more the Corp guards agendas; not a count of the pool. Kept below 1 (cap 0.9 >= 0.45 + base)" },
  { id: "iceBumpPerIce", rows: [220], sides: ["runner"], bounds: [0.0, 1.0], scale: "linear", group: "iceBump",
    owner: "Agenda odds, Runner view (rootAgendaOdds + iceBump)",
    reason: "trap/agenda odds' flat part over ice (D1): how much more the Corp guards agendas; not a count of the pool. Kept below 1 (cap 0.9 >= 0.45 + base)" },
  { id: "archivesChosenOdds", rows: [221], sides: ["runner"], bounds: [0.0, 0.5], scale: "linear", group: "archivesChosen",
    owner: "Agenda odds, Runner view (Archives facedown)",
    reason: "the share of agenda odds a chosen discard keeps; the AI Corp's discard habit is not in the state (a count over batches could replace it later)" },
  { id: "archivesChosenOddsIced", rows: [222], sides: ["runner"], bounds: [0.0, 0.5], scale: "linear", group: "archivesChosen",
    owner: "Agenda odds, Runner view (Archives facedown)",
    reason: "the share of agenda odds a chosen discard keeps; the AI Corp's discard habit is not in the state (a count over batches could replace it later)" },
  { id: "archivesUnseenCap", rows: [224, 225], sides: ["runner"], bounds: [1.0, 6.0], scale: "int", group: "archives.unseenCap",
    owner: "What an access is worth (serverValue archives)",
    reason: "the unseen facedown cards counted at most (both reads must move as one)" },
  { id: "weakIce", rows: [228], sides: ["corp"], bounds: [1.0, 4.0], scale: "int",
    owner: "Worth of trashing a Corp card (WEAK_ICE)",
    reason: "credits of rezzed ice worth trashing to make room; few reads (157, 0 games fired): expect no screen effect" },
  { id: "trojanHostFloor", rows: [231], sides: ["corp", "runner"], bounds: [0.17, 1.5], scale: "log", group: "counters",
    owner: "trojanHostWorth",
    reason: "default worth when nothing is rezzed" },
  { id: "virusWait", rows: [247], sides: ["corp", "runner"], bounds: [0.5, 1.0], scale: "linear", group: "counters",
    owner: "VIRUS_WAIT",
    reason: "purge risk a turn (a Runner quantity: R-D's copy wins where we differ)" },
  { id: "mu", rows: [250], sides: ["corp", "runner"], bounds: [0.5, 4.5], scale: "log", group: "rig",
    owner: "MU",
    reason: "worth of a memory unit (a Runner quantity: R-D's copy wins where we differ)" },
  { id: "lockdown", rows: [253], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "runOdds",
    owner: "Run odds (effectValues)",
    reason: "shares of run outcomes named as guesses" },
  { id: "blockedPass", rows: [254], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "runOdds",
    owner: "Run odds (effectValues)",
    reason: "shares of run outcomes named as guesses" },
  { id: "tankedPass", rows: [255], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "runOdds",
    owner: "Run odds (effectValues)",
    reason: "shares of run outcomes named as guesses" },
  { id: "tankShare", rows: [256], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "runOdds",
    owner: "Run odds (effectValues)",
    reason: "shares of run outcomes named as guesses" },
  { id: "unrezzedPassRich", rows: [257], sides: ["runner"], bounds: [0.2, 0.98], scale: "linear", group: "unknownIce.pass",
    owner: "Cost to get past one ice (passOdds unknown ice)",
    reason: "the unknown-ice guess (D1): odds an unseen ice is passed, rich or broke Corp" },
  { id: "unrezzedPassBroke", rows: [258], sides: ["runner"], bounds: [0.2, 0.98], scale: "linear", group: "unknownIce.pass",
    owner: "Cost to get past one ice (passOdds unknown ice)",
    reason: "the unknown-ice guess (D1): odds an unseen ice is passed, rich or broke Corp" },
  { id: "passTrim", rows: [260], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "runOdds",
    owner: "Run odds (effectValues)",
    reason: "shares of run outcomes named as guesses" },
  { id: "stealRun", rows: [261], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "runOdds",
    owner: "Run odds (effectValues)",
    reason: "shares of run outcomes named as guesses" },
  { id: "flatlineLands", rows: [266], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "damage",
    owner: "flatlineOdds / CORE_SLOT_USE",
    reason: "shares named as guesses" },
  { id: "flatlinePresence", rows: [267], sides: ["corp", "runner"], bounds: [2.0, 8.0], scale: "log", group: "damage",
    owner: "flatlineOdds",
    reason: "presence slope and logistic width" },
  { id: "flatlineSpread", rows: [269], sides: ["corp", "runner"], bounds: [0.4, 3.6], scale: "log", group: "damage",
    owner: "flatlineOdds",
    reason: "presence slope and logistic width" },
  { id: "coreSlotUse", rows: [270], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "damage",
    owner: "flatlineOdds / CORE_SLOT_USE",
    reason: "shares named as guesses" },
  { id: "bluffShare", rows: [274], sides: ["corp"], bounds: [0.0, 1.0], scale: "linear", group: "bluff",
    owner: "An advance on an unknown asset (bluff): placedCounterWorth",
    reason: "the share of a check the bluff costs the Runner; L-44 later redesigns bluffing" },
  { id: "bluffFloor", rows: [276], sides: ["corp"], bounds: [0.1, 0.9], scale: "log", group: "bluff",
    owner: "An advance on an unknown asset (bluff): placedCounterWorth",
    reason: "default worth of a placed counter with no entry" },
  { id: "rezTaxShare", rows: [1373], sides: ["runner"], bounds: [0.0, 1.0], scale: "linear",
    owner: "What a run is worth to the Runner (outsidePrice)",
    reason: "outsidePrice's rez-tax share (D1)" },
  { id: "outsideWasteBroke", rows: [1375], sides: ["runner"], bounds: [0.1667, 1.5], scale: "log", group: "outside.waste",
    owner: "What a run is worth to the Runner (outsidePrice)",
    reason: "outsidePrice's waste share (D1), one multiplier for the three buckets" },
  { id: "outsideWasteShort", rows: [1377], sides: ["runner"], bounds: [0.08333, 0.75], scale: "log", group: "outside.waste",
    owner: "What a run is worth to the Runner (outsidePrice)",
    reason: "outsidePrice's waste share (D1), one multiplier for the three buckets" },
  { id: "outsideWasteRich", rows: [1378], sides: ["runner"], bounds: [0.03333, 0.3], scale: "log", group: "outside.waste",
    owner: "What a run is worth to the Runner (outsidePrice)",
    reason: "outsidePrice's waste share (D1), one multiplier for the three buckets" },
  { id: "promptDrawnKeep", rows: [1657], sides: ["corp"], bounds: [0.0, 1.0], scale: "linear", group: "prompt",
    owner: "scoreOutcome / arrivalTerms",
    reason: "the generic prompt scorer's keep share (Corp vector only: proof 7 counted 0 Runner own-frame reads, part 1 review ruling 1)" },
  { id: "promptArrivalKeep", rows: [1658], sides: ["corp", "runner"], bounds: [0.0, 1.0], scale: "linear", group: "prompt",
    owner: "scoreOutcome / arrivalTerms",
    reason: "the generic prompt scorer's keep share" },
  { id: "badPubCap", rows: [1661], sides: ["runner"], bounds: [1.0, 6.0], scale: "linear", group: "badPub",
    owner: "A credit (V1): bad publicity's run credits",
    reason: "cap on bad publicity's worth; the 0.8 is the share of its credits a run uses" },
  { id: "badPubRunShare", rows: [1662], sides: ["runner"], bounds: [0.0, 1.0], scale: "linear", group: "badPub",
    owner: "A credit (V1): bad publicity's run credits",
    reason: "share of bad publicity's credits a run uses" },
  { id: "facedownTrojanHost", rows: [1930], sides: ["runner"], bounds: [-9.0, -1.0], scale: "linear",
    owner: "Runner ranking terms (terms.ts facedownTrojanHost)",
    reason: "RUNNER_TERMS (D1): a ranking term, not a price (ruling 11)" },
  { id: "synergyIdentity", rows: [1953], sides: ["runner"], bounds: [1.0, 9.0], scale: "log",
    owner: "A card's synergy (synergy.ts sat)",
    reason: "synergy weights: identity, live (hand or rig), deck; each its own number (their common scale is sat's 4, the anchor)" },
  { id: "synergyLive", rows: [1954], sides: ["runner"], bounds: [0.5, 4.5], scale: "log",
    owner: "A card's synergy (synergy.ts sat)",
    reason: "synergy weights: identity, live (hand or rig), deck; each its own number (their common scale is sat's 4, the anchor)" },
  { id: "synergyDeck", rows: [1955], sides: ["runner"], bounds: [0.1667, 1.5], scale: "log",
    owner: "A card's synergy (synergy.ts sat)",
    reason: "synergy weights: identity, live (hand or rig), deck; each its own number (their common scale is sat's 4, the anchor)" },
  { id: "stopCardKept", rows: [], sides: ["corp"], bounds: [0.4333, 3.9], scale: "log", group: "stop",
    owner: "A run stopper's cost (corp/rez.ts stopCost; the Runner's walk reads it at the stopper's loss, runner/walkView.ts)",
    reason: "learned round 1 part 2: a stopper card trashed to end the run (Event Horizon) loses its later stops beyond the board worth evaluate takes off the after-board; no count gives them. Start 1.3 from part 2 step 0 (5 distinct later uses: thin), bounds /3..x3; on the evaluate scale (credits), as the walk's loss (rev 1 m5)" },
  { id: "runSpend", rows: [], sides: ["runner"], bounds: [0.4444, 2.25], scale: "log",
    owner: "What a run is worth to the Runner: the start-of-run surcharge (runner/walkWorth.ts runSpendSurcharge)",
    reason: "R-281: the weight of a run's own spend (credits paid, clicks, cards, counters, tags, labels, the outside price) against its breach where a run is started. It calibrates two price scales no count of the state ties: the walk's spend against evaluate's prices of the moves a run competes with (R-147's two prices of a click). Round 1 set that bar through POINT_STEPS, which also prices the steal. 1 is today's play; bounds /2.25..x2.25" },
] as const satisfies readonly ParamEntry[];

export type ParamId = (typeof ENTRIES)[number]['id'];

/** The numeric key of each entry: its index in ENTRIES (and in every table's values). */
export const K: { readonly [I in ParamId]: number } = Object.freeze(Object.fromEntries(ENTRIES.map((e, i) => [e.id, i])) as { [I in ParamId]: number });

/** A side's training vector: the entries its own frames read (part 0's (side, side) cell, red team M8). */
export const vectorOf = (side: 'corp' | 'runner'): ParamId[] => ENTRIES.filter(e => (e.sides as readonly string[]).includes(side)).map(e => e.id);

/**
 * A set of values for every entry. `values` is a frozen plain array indexed by K (a typed array can't be frozen, red team
 * M3); `id` is unique per table made in this process (a counter) and names its content (a hash), so two tables with the
 * same values made apart still key caches apart. A table is never written: make a new one (makeTable).
 */
export interface Table {
  readonly id: string;
  readonly values: readonly number[];
}

let made = 0;
/** FNV-1a over the values' text: a table's content in its id (and the frame-exit check, pricing.ts). */
export function hashValues(values: readonly number[]): string {
  let h = 0x811c9dc5;
  for (const v of values) {
    const s = String(v);
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    h = Math.imul(h ^ 44, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const ids = new Set<string>(ENTRIES.map(e => e.id));

/** Throws on an id that is not an entry (a misspelt id in a training file must not be dropped silently). */
export function checkIds(values: Readonly<Record<string, number>>): void {
  for (const id of Object.keys(values)) if (!ids.has(id)) throw new Error(`params: no entry ${JSON.stringify(id)}`);
}

/** A new table: round-0's values with `changes` laid over them (every id checked; every value a finite number). */
export function makeTable(changes: Readonly<Record<string, number>> = {}, base: Readonly<Record<string, number>> = ROUND_0): Table {
  checkIds(changes);
  checkIds(base);
  const values = ENTRIES.map(e => {
    const v = changes[e.id] ?? base[e.id];
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`params: ${e.id} has no finite value`);
    return v;
  });
  const hash = hashValues(values);
  return Object.freeze({ id: `${made++}.${hash}`, values: Object.freeze(values) });
}

/** The placeholder values (round-0.json): the base every round's changes are laid over, and the table side-null reads read in play. */
export const ROUND_0_TABLE: Table = makeTable();

type Side = 'corp' | 'runner';

/**
 * The tables play reads, by side (learned round 1 part 7): each side's kept changes over round 0 (round-1.json, one
 * record per side). A side with no changes plays round-0's own table, so with both halves empty play is round 0 itself
 * (same objects, same ids). pricing.ts makes the play composites from these (each side's frames read its own table, a
 * one-sided entry its owner's).
 */
export const PLAY_TABLES: Readonly<Record<Side, Table>> = Object.freeze({
  corp: Object.keys(ROUND_1.corp).length ? makeTable(ROUND_1.corp) : ROUND_0_TABLE,
  runner: Object.keys(ROUND_1.runner).length ? makeTable(ROUND_1.runner) : ROUND_0_TABLE,
});
/**
 * The table a frame of side `frame` reads inside a decision of `root` (learned round 1 part 1 review R2): entry by entry,
 * one in both vectors from the frame side's role (`active[frame]` when it is the root's, else `published[frame]`), one in
 * exactly one side's vector from its owner's role the same way (a Runner-only entry the Corp's frames read is the
 * Runner's table, as the Corp's model of the Runner), one in neither from round-0. Made once per (frame, root) by
 * setTables (pricing.ts), so a read costs no more than before. When every entry picks one table, that table itself (play:
 * round-0 in every role).
 */
export function compositeTable(frame: Side, root: Side, roles: { active: Readonly<Record<Side, Table>>; published: Readonly<Record<Side, Table>> }): Table {
  const role = (side: Side): Table => (side === root ? roles.active[side] : roles.published[side]);
  const picks = ENTRIES.map(e => {
    const sides = e.sides as readonly string[];
    if (sides.length === 0) return ROUND_0_TABLE;
    return role(sides.length === 1 ? (sides[0] as Side) : frame);
  });
  if (picks.every(t => t === picks[0])) return picks[0];
  const values = picks.map((t, i) => t.values[i]);
  return Object.freeze({ id: `${made++}.${hashValues(values)}`, values: Object.freeze(values) });
}

/** A table's values by entry id (for logs and training files). */
export const tableValues = (table: Table): Record<ParamId, number> =>
  Object.fromEntries(ENTRIES.map((e, i) => [e.id, table.values[i]])) as Record<ParamId, number>;
