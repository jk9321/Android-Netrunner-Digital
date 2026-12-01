/**
 * Untangle U-M step 0 (brief netrunner-ai/untangle/briefs/u-mirror-count.md rev 0; source list: the U-CP1 audit,
 * audits/2026-12-01-u-cp1/report.md section 2): one deletion arm per counted mirror rule, and a passive fire hook at the
 * same place. Measurement only: text patches on scratch copies of src (trees.ts makeTree), no switch in src.
 *
 * Each item has two forms at the same anchors (each anchor must match exactly once):
 *  - `arm`: the rule deleted (its own tree, asked as the arm);
 *  - `hook`: the base's line unchanged in value, plus a call `globalThis.__um(<item>)` where the rule would answer
 *    differently from its deletion (a superset: a fire may change nothing). All hooks go on one tree, `Bp`, whose ask at
 *    a decision tells which arms can differ there. An arm whose rule never fired anywhere in Bp's ask (its look-ahead,
 *    playouts and reply samples included) runs the same code on the same board, so it picks the same; the script asks it
 *    only where it fired, plus every arm at a seeded audit sample of decisions, which checks that claim (a difference on
 *    an audit board with no fire is a gate failure, reported).
 * Bp also reports the planner's path at a main decision (`globalThis.__umPlan`: memHit, few, ran).
 */
export type Patch = [file: string, at: string, to: string];
const G = '(globalThis as any)';
/** `expr`'s value, unchanged, with a fire of `item` when it is truthy. */
const F = (expr: string, item: string) => `((__v: any) => (__v && ${G}.__um?.('${item}'), __v))(${expr})`;
const fire = (item: string) => `${G}.__um?.('${item}');`;

/** A prompt block of todayAnswer (src/ai/prompts.ts): its guard; the arm makes it false, so the chain goes on (scoredAnswer). */
const block = (item: string, guard: string) => ({
  arm: [['ai/prompts.ts', `  if (${guard}) {`, `  if (false && ${guard}) {`]] as Patch[],
  hook: [['ai/prompts.ts', `  if (${guard}) {`, `  if (${guard}) {\n    ${fire(item)}`]] as Patch[],
});

export type Item = { group: 'planner' | 'placement' | 'card' | 'prompt'; where: string; arm: Patch[]; hook: Patch[] };

export const ITEMS: Record<string, Item> = {
  // ------------------------------------------------------------------------------------------------ planner
  // A3: the `dominated` credit filter, at its two planner readers (the look-ahead's candidates, turnPlanner.ts planTurn's
  // `open`, and a playout step's pick, `ruled`). Not purgePass's moneyClick (F136), which uses it to name the better money
  // click, not to drop a candidate
  A3: {
    group: 'planner',
    where: 'src/ai/turnPlanner.ts:182 (readers :328, :617)',
    arm: [
      ['ai/turnPlanner.ts', '!dominated(now, r.action, ranked)', 'true'],
      ['ai/turnPlanner.ts', '!dominated(state, r.action, ranked)', 'true'],
    ],
    hook: [
      ['ai/turnPlanner.ts', '!dominated(now, r.action, ranked)', `!${F('dominated(now, r.action, ranked)', 'A3')}`],
      ['ai/turnPlanner.ts', '!dominated(state, r.action, ranked)', `!${F('dominated(state, r.action, ranked)', 'A3')}`],
    ],
  },
  // A5: inside the planner's playouts, the held line's step over the order's first (and a score first); the arm plays the
  // order's pick, the line still kept by lineAsk
  A5: {
    group: 'planner',
    where: 'src/ai/corp/core.ts:169-170',
    arm: [
      ['ai/corp/core.ts', '      const two = unsunk(() => lineAsk(state, line, lineFirst => lineFirst ?? pick));', '      const two = unsunk(() => lineAsk(state, line, () => pick));'],
      ['ai/corp/core.ts', '      line = two.held;\n      return two.action;', '      line = two.held;\n      return pick;'],
    ],
    hook: [
      [
        'ai/corp/core.ts',
        '      const two = unsunk(() => lineAsk(state, line, lineFirst => lineFirst ?? pick));',
        `      const two = unsunk(() => lineAsk(state, line, lineFirst => lineFirst ?? pick));\n      if (two.lineFirst || two.action !== pick) ${fire('A5')}`,
      ],
    ],
  },
  // ------------------------------------------------------------------------------------------------ placement
  // B0: all placement at once: every destination place gives, not the counted one alone
  B0: {
    group: 'placement',
    where: 'src/ai/corp/candidates.ts:126',
    arm: [['ai/corp/candidates.ts', '  if (counted.length) return [counted[0]];\n  return [...seen.values()];', '  return [...seen.values()];']],
    hook: [
      [
        'ai/corp/candidates.ts',
        '  if (counted.length) return [counted[0]];\n  return [...seen.values()];',
        `  if (counted.length && (seen.size !== 1 || [...seen.values()][0] !== counted[0])) ${fire('B0')}\n  if (counted.length) return [counted[0]];\n  return [...seen.values()];`,
      ],
    ],
  },
  // B2: the veto's survivor in place (scoreInTwoPick's veto on a held line's first turn: no candidate for the install)
  B2: {
    group: 'placement',
    where: 'src/ai/corp/placement.ts:109',
    arm: [['ai/corp/placement.ts', '  const two = scoreInTwoPick(state, from, held);', '  const two = scoreInTwoPick(state, from, held, false);']],
    hook: [['ai/corp/placement.ts', '  const two = scoreInTwoPick(state, from, held);', `  const two = scoreInTwoPick(state, from, held);\n  if (two.action?.type === 'GAIN_CREDIT') ${fire('B2')}`]],
  },
  // B3, B5, B6: placeRules' centralIce, assetPartner and iceFallback deleted (the proposal goes on to the next rule)
  B3: {
    group: 'placement',
    where: 'src/ai/corp/placement.ts:130 (centralIce :495)',
    arm: [['ai/corp/placement.ts', "  if (central && isInstall(central)) return { action: central, reason: 'centralIce' };", '']],
    hook: [['ai/corp/placement.ts', "  if (central && isInstall(central)) return { action: central, reason: 'centralIce' };", `  if (central && isInstall(central)) return (${fire('B3').slice(0, -1)}, { action: central, reason: 'centralIce' });`]],
  },
  B5: {
    group: 'placement',
    where: 'src/ai/corp/placement.ts:134 (assetPartner :472)',
    arm: [['ai/corp/placement.ts', "  if (partner && isInstall(partner)) return { action: partner, reason: 'assetPartner' };", '']],
    hook: [['ai/corp/placement.ts', "  if (partner && isInstall(partner)) return { action: partner, reason: 'assetPartner' };", `  if (partner && isInstall(partner)) return (${fire('B5').slice(0, -1)}, { action: partner, reason: 'assetPartner' });`]],
  },
  B6: {
    group: 'placement',
    where: 'src/ai/corp/placement.ts:137 (iceFallback :182)',
    arm: [['ai/corp/placement.ts', "    if (fallback) return { action: fallback.action, reason: fallback.unpaid ? 'fallback:unpaid' : 'fallback' };", '']],
    hook: [
      [
        'ai/corp/placement.ts',
        "    if (fallback) return { action: fallback.action, reason: fallback.unpaid ? 'fallback:unpaid' : 'fallback' };",
        `    if (fallback) return (${fire('B6').slice(0, -1)}, { action: fallback.action, reason: fallback.unpaid ? 'fallback:unpaid' : 'fallback' });`,
      ],
    ],
  },
  // B7: assetCover begun from the pick (twoTurn): an econ asset's install becomes ice first
  B7: {
    group: 'placement',
    where: 'src/ai/corp/placement.ts:306 (assetCover :434)',
    arm: [['ai/corp/placement.ts', '    const line = scoreInTwo(state) ?? (pick ? assetCover(state, pick) : null);', '    const line = scoreInTwo(state);']],
    hook: [['ai/corp/placement.ts', '    const line = scoreInTwo(state) ?? (pick ? assetCover(state, pick) : null);', `    const line = scoreInTwo(state) ?? (pick ? ${F('assetCover(state, pick)', 'B7')} : null);`]],
  },
  // B8: the scoring remote kept free of assets (reservedForAgenda: its two readers, assetCover and assetPartner)
  B8: {
    group: 'placement',
    where: 'src/ai/corp/placement.ts:402',
    arm: [['ai/corp/placement.ts', 'export function reservedForAgenda(state: GameState): ServerLike | null {', 'export function reservedForAgenda(state: GameState): ServerLike | null {\n  if (state) return null;']],
    hook: [
      [
        'ai/corp/placement.ts',
        'export function reservedForAgenda(state: GameState): ServerLike | null {',
        `export function reservedForAgenda(state: GameState): ServerLike | null {\n  return ${F('__reservedForAgenda(state)', 'B8')};\n}\nfunction __reservedForAgenda(state: GameState): ServerLike | null {`,
      ],
    ],
  },
  // B9: an agenda never installed over an agenda or asset in the root (both install loops of corpCandidates)
  B9: {
    group: 'placement',
    where: 'src/ai/corp/candidates.ts:259, :267',
    arm: [
      ['ai/corp/candidates.ts', "        if (target?.root.some(c => ['agenda', 'asset'].includes(typeOf(c) ?? ''))) continue;\n", ''],
      ['ai/corp/candidates.ts', "    if (!target?.root.some(c => ['agenda', 'asset'].includes(typeOf(c) ?? ''))) agendaMove(", '    agendaMove('],
    ],
    hook: [
      [
        'ai/corp/candidates.ts',
        "        if (target?.root.some(c => ['agenda', 'asset'].includes(typeOf(c) ?? ''))) continue;\n",
        `        if (${F("target?.root.some(c => ['agenda', 'asset'].includes(typeOf(c) ?? ''))", 'B9')}) continue;\n`,
      ],
      ['ai/corp/candidates.ts', "    if (!target?.root.some(c => ['agenda', 'asset'].includes(typeOf(c) ?? ''))) agendaMove(", `    if (!${F("target?.root.some(c => ['agenda', 'asset'].includes(typeOf(c) ?? ''))", 'B9')}) agendaMove(`],
    ],
  },
  // ------------------------------------------------------------------------------------------------ per-card and card-coded order rules
  // C1: Petty Cash in line 1
  C1: {
    group: 'card',
    where: 'src/ai/corp/cardRules.ts:21 (read at candidates.ts:199)',
    arm: [['ai/corp/candidates.ts', '        play(a, isPettyCash(state, a) ? 1 : 4);', '        play(a, 4);']],
    hook: [['ai/corp/candidates.ts', '        play(a, isPettyCash(state, a) ? 1 : 4);', `        play(a, ${F('isPettyCash(state, a)', 'C1')} ? 1 : 4);`]],
  },
  // C2: a Dividends agenda's score ordered after one more advance
  C2: {
    group: 'card',
    where: 'src/ai/corp/cardRules.ts:28 (read at candidates.ts:237)',
    arm: [['ai/corp/candidates.ts', '        const wait = card && overAdvance(state, card.instanceId, keep);', '        const wait = false;']],
    hook: [['ai/corp/candidates.ts', '        const wait = card && overAdvance(state, card.instanceId, keep);', `        const wait = card && ${F('overAdvance(state, card.instanceId, keep)', 'C2')};`]],
  },
  // C3: the trap advance cap (3; Clearinghouse up to the grip + 1, at most 6)
  C3: {
    group: 'card',
    where: 'src/ai/corp/cardRules.ts:40 (read at candidates.ts:228)',
    arm: [['ai/corp/candidates.ts', "if (typeOf(card) === 'asset' && server && card.advancementCounters < trapAdvanceCap(state, card)) play(", "if (typeOf(card) === 'asset' && server) play("]],
    hook: [
      [
        'ai/corp/candidates.ts',
        "if (typeOf(card) === 'asset' && server && card.advancementCounters < trapAdvanceCap(state, card)) play(",
        `if (typeOf(card) === 'asset' && server && !${F('card.advancementCounters >= trapAdvanceCap(state, card)', 'C3')}) play(`,
      ],
    ],
  },
  // C4: only Pharos and Syailendra advanced as ice
  C4: {
    group: 'card',
    where: 'src/ai/corp/cardRules.ts:44 (read at candidates.ts:229)',
    arm: [['ai/corp/candidates.ts', "else if (typeOf(card) === 'ice' && advancesAsIce(card)) play(", "else if (typeOf(card) === 'ice') play("]],
    hook: [['ai/corp/candidates.ts', "else if (typeOf(card) === 'ice' && advancesAsIce(card)) play(", `else if (typeOf(card) === 'ice' && !${F('!advancesAsIce(card)', 'C4')}) play(`]],
  },
  // C8: a faceup install offered for agendas only (BANGUN); the arm offers the others as a play in line 4
  C8: {
    group: 'card',
    where: 'src/ai/corp/candidates.ts:169',
    arm: [['ai/corp/candidates.ts', "      if (card && typeOf(card) === 'agenda') faceUp.push({ a, card });", "      if (card && typeOf(card) === 'agenda') faceUp.push({ a, card });\n      else if (card) play(a, 4, false);"]],
    hook: [['ai/corp/candidates.ts', "      if (card && typeOf(card) === 'agenda') faceUp.push({ a, card });", `      if (card && typeOf(card) === 'agenda') faceUp.push({ a, card });\n      else if (card) ${fire('C8')}`]],
  },
  // ------------------------------------------------------------------------------------------------ the scored-able prompt answers (todayAnswer)
  D3: { group: 'prompt', where: 'src/ai/prompts.ts:542 Salvo Testing', ...block('D3', "prompt.kind === 'effect_choice' && prompt.source.cardCode === '34031' && prompt.source.step === 'damage'") },
  D4: { group: 'prompt', where: 'src/ai/prompts.ts:554 Lycian Multi-Munition', ...block('D4', "side === 'corp' && prompt.kind === 'effect_choice' && prompt.source.cardCode === '34100' && prompt.source.step === 'subtypes'") },
  D6: { group: 'prompt', where: 'src/ai/prompts.ts:575 Cohort Guidance Program', ...block('D6', "side === 'corp' && prompt.kind === 'effect_choice' && prompt.source.cardCode === '34108' && prompt.source.step === 'mode'") },
  D7: { group: 'prompt', where: 'src/ai/prompts.ts:581 Synapse Global', ...block('D7', "side === 'corp' && (prompt.kind === 'effect_cards' || prompt.kind === 'effect_choice') && prompt.source.cardCode === SYNAPSE") },
  D8: { group: 'prompt', where: 'src/ai/prompts.ts:597 Warm Reception, Janaína', ...block('D8', "side === 'corp' && prompt.kind === 'effect_cards' && ['34098', '34115'].includes(prompt.source.cardCode) && prompt.source.step === 'pick'") },
  D9: { group: 'prompt', where: 'src/ai/prompts.ts:605 Liberation installers', ...block('D9', "side === 'corp' && prompt.kind === 'effect_choice' && prompt.source.data?.install && LIB_INSTALLERS.includes(prompt.source.cardCode)") },
  D10: { group: 'prompt', where: 'src/ai/prompts.ts:613 Epiphany Analytica', ...block('D10', "side === 'corp' && prompt.kind === 'effect_cards' && prompt.source.cardCode === '34048' && prompt.source.step === 'pick'") },
  D11: { group: 'prompt', where: 'src/ai/prompts.ts:623 Lightning Laboratory', ...block('D11', "side === 'corp' && prompt.kind === 'effect_cards' && prompt.source.cardCode === '34097' && prompt.source.step === 'rez'") },
  D12: { group: 'prompt', where: 'src/ai/prompts.ts:637 Corp discard', ...block('D12', "prompt.kind === 'discard' && side === 'corp'") },
  D15: { group: 'prompt', where: 'src/ai/prompts.ts:688 Caveat Emptor', ...block('D15', "side === 'corp' && prompt.kind === 'effect_choice' && prompt.source.cardCode === '36032' && prompt.source.step === 'mode'") },
  D16: { group: 'prompt', where: 'src/ai/prompts.ts:693 Perfect Recall', ...block('D16', "side === 'corp' && prompt.kind === 'effect_cards' && prompt.source.cardCode === '36035' && prompt.source.step === 'reveal'") },
  D20: { group: 'prompt', where: 'src/ai/prompts.ts:729 PT Untaian', ...block('D20', "synergy && side === 'corp' && prompt.kind === 'effect_cards' && prompt.source.cardCode === '35047'") },
};

/** The planner's path at the deciding Corp's main decision (Bp only). */
export const PLAN_HOOKS: Patch[] = [
  ['ai/turnPlanner.ts', '    memory.line.shift();', `    if (side === 'corp') ${G}.__umPlan?.('memHit');\n    memory.line.shift();`],
  [
    'ai/turnPlanner.ts',
    '  if (candidates.length <= 1 || clicksOf(state, side) <= 0) return null;',
    `  if (side === 'corp') ${G}.__umPlan?.(candidates.length <= 1 || clicksOf(state, side) <= 0 ? 'few' : 'ran');\n  if (candidates.length <= 1 || clicksOf(state, side) <= 0) return null;`,
  ],
];

/**
 * The hunt's E1 (tracker F156; brief's 05:59Z section): the money step's pick against the look-ahead's (a remembered line's
 * step or a fresh pick) and the held line's step, at the deciding Corp's main decision (Bp only; counted: the deciding
 * Corp, not a playout's). The script reads whether an agenda was installed this turn and the planned step protects it.
 */
export const MONEY_HOOKS: Patch[] = [
  ['ai/corp/core.ts', '    let chosen = lineFirst ?? money ?? planned ??', `    if (ctx.counted) ${G}.__umMoney?.(money, planned, lineFirst);\n    let chosen = lineFirst ?? money ?? planned ??`],
];

/** Bp: every item's hook, the plan hooks and the money hook, on one tree. */
export const BP_PATCHES: Patch[] = [...Object.values(ITEMS).flatMap(i => i.hook), ...PLAN_HOOKS, ...MONEY_HOOKS];
