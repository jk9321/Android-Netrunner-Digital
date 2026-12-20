import { GameAction, GameState, activePrompt, cardDef, executeAction, getLegalActions, priorityHolder } from '../../src/core';
import { counters } from '../../src/core/engine/cardEffects';
import { encounteredIce } from '../../src/core/engine/ice';
import { firstState, walkStart } from '../../src/ai/corp/hold';
import { runLine, type Asked } from '../../src/ai/runner/runLine';
import { stepCard, translate, type LineAt } from '../../src/ai/runner/walkTranslate';
import type { EndBoard } from '../../src/ai/runner/walkWorth';
import type { LineStep } from '../../src/ai/walk/traversal';
import { serverStoppers } from '../../src/ai/walk/stoppers';
import { CARDS } from '../../src/ai/cards';

/**
 * R-C1 W1 commit 3: the engine as judge (brief rc1-w1-runner-question.md rev 1, commit 3 and reading rule 2; M7). One
 * run is played in the engine along the walk's best line: at every Runner decision where the question is asked the walk
 * is asked again from where the run stands and the translator (src/ai/runner/walkTranslate.ts) plays the line's next
 * step; where it is not asked (a prompt inside a subroutine's resolution, S6) the last line's steps answer. The Corp's
 * answers are scripted to the walk's worst-case choice (M7: the line's `corp` steps: the trash or bounce target, X or end
 * the run, Mycoweb's lend, Boto) and it passes every window (every ice is rezzed already: M10, the Runner's reading never
 * rezzes). The run's end board is read off the engine and compared field by field with the first line's end board.
 *
 * A difference is a fact gap (the walk's facts and the engine disagree) or a translator gap (a step with no legal action,
 * a Corp prompt the line has no step for): each is named with its card, for the caller to file.
 */
export interface Judged {
  /** The first ask's line and end board, from the run's start. */
  asked: Asked;
  /** The engine's end board, the same fields. */
  actual: Omit<Partial<EndBoard>, 'kind'> & { kind: EndBoard['kind'] | 'flatline' | 'stuck' };
  /** Fields that differ, `field: walk -> engine`. */
  diffs: string[];
  /** Steps the translator found no action for, a Corp step no answer fits: named by card. */
  gaps: string[];
  /** Corp prompts the line has no step for (the Corp's own side, a label the walk does not carry): its first answer. */
  outside: string[];
  /** Each action played, with the line's step it acts on. */
  trace: string[];
  /** The engine's log of the run. */
  log: string[];
  actions: number;
}

const rigOf = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
const promptName = (s: GameState) => {
  const p = activePrompt(s);
  return p && 'source' in p ? `${p.source.cardCode}/${p.source.step}` : (p?.kind ?? '');
};

/** What the engine did to a board, by the walk's end-board fields (the walk's rig indexes from the first ask). */
function endOf(after: GameState, rig: string[], kind: Judged['actual']['kind']): Judged['actual'] {
  // At the breach the run has not ended: what goes as it ends (Mayfly, trashAtRunEnd) is gone, as the walk's end board has it
  const ending = new Set(after.activeRun?.trashAtRunEnd ?? []);
  const live = new Map(rigOf(after).filter(c => !ending.has(c.instanceId)).map(c => [c.instanceId, c] as const));
  const start = walkStart(after, !after.activeRun, false);
  const credits = firstState(after, start, after.runner.clicks, after.corp.credits);
  return {
    kind,
    pool: after.runner.credits,
    clicks: after.runner.clicks,
    hosted: credits.hosted,
    stealth: credits.stealth,
    programs: credits.programs,
    grip: after.runner.grip.length,
    tags: after.runner.tags,
    virus: rig.map(id => (live.has(id) ? counters(live.get(id)!, 'virus') : 0)),
    power: rig.map(id => (live.has(id) ? counters(live.get(id)!, 'power') : 0)),
    gone: rig.flatMap((id, i) => (live.has(id) ? [] : [i])),
    corp: after.corp.credits,
  };
}

/** The Corp's answer: the line's `corp` step on this card (the walk's worst case), by what each answer does to the board. */
function corpAnswer(state: GameState, legal: GameAction[], steps: LineStep[], rig: string[], gaps: string[], outside: string[]): GameAction {
  const p = activePrompt(state)!;
  const ice = encounteredIce(state)?.instanceId;
  const source = 'source' in p ? p.source.instanceId : undefined;
  const i = steps.findIndex(s => s.kind === 'corp' && (s.ice === source || s.ice === ice));
  let s = i >= 0 ? (steps[i] as Extract<LineStep, { kind: 'corp' }>) : undefined;
  // Mycoweb's lend (`${ice}#${sub}`): the lender, then its subroutine, by id. Mycoweb's other prompts (its install from
  // Archives, its rez) are not the lend: no step answers them (the Corp's own side, below)
  if (s?.what === 'borrow') {
    const [lender, sub] = String(s.choice).split('#');
    const pick = legal.find(a => a.type === 'RESOLVE_PROMPT' && (a.choice.kind === 'effect_cards' ? a.choice.cardInstanceIds[0] === lender : a.choice.kind === 'effect_choice' && a.choice.optionId === sub));
    if (pick) {
      if (pick.type === 'RESOLVE_PROMPT' && pick.choice.kind === 'effect_choice') steps.splice(i, 1);
      return pick;
    }
    s = undefined;
  }
  const fit = (a: GameAction): boolean => {
    const after = (() => {
      try {
        // The answer's follow-ups the Corp answers too (Boto's card from HQ), taken as listed
        let next = executeAction(state, a);
        for (let k = 0; k < 5 && activePrompt(next)?.side === 'corp'; k++) next = executeAction(next, getLegalActions(next, 'corp')[0]);
        return next;
      } catch {
        return null;
      }
    })();
    if (!after || !s) return false;
    const ids = new Set(rigOf(after).map(c => c.instanceId));
    if (s.what === 'takes') return !ids.has(rig[Number(s.choice)]);
    // "X or end the run": the end (the run over, nothing of the Runner's taken), or X (a card taken, or the run on: the
    // subroutines after it may still end it)
    // (a card the run's end trashes, Mayfly, is not taken)
    const ending = new Set(state.activeRun?.trashAtRunEnd ?? []);
    const taken = rigOf(state).some(c => !ids.has(c.instanceId) && !ending.has(c.instanceId));
    if (s.what === 'orEnd') return s.choice === 'end' ? !after.activeRun && !taken : taken || !!after.activeRun;
    if (s.what === 'liability') return s.choice === 'tag' ? after.runner.tags > state.runner.tags : after.corp.badPublicity > state.corp.badPublicity;
    return false;
  };
  // X is a card to take (Biawak, Ballista: one prompt names the card or the end): the line's next step on the same ice
  // names the card
  const j = s?.what === 'orEnd' && s.choice === 'x' ? steps.findIndex((t, k) => k > i && t.kind === 'corp' && t.what === 'takes' && t.ice === s.ice) : -1;
  if (j >= 0) {
    const card = rig[Number((steps[j] as Extract<LineStep, { kind: 'corp' }>).choice)];
    const both = legal.find(a => {
      try {
        return !rigOf(executeAction(state, a)).some(c => c.instanceId === card);
      } catch {
        return false;
      }
    });
    if (both) {
      steps.splice(j, 1);
      steps.splice(i, 1);
      return both;
    }
  }
  const hit = s ? legal.find(fit) : undefined;
  if (hit) {
    steps.splice(i, 1);
    return hit;
  }
  if (s) {
    gaps.push(`corp prompt ${promptName(state)} (step ${s.what} ${s.choice} unmatched)`);
    return legal[0];
  }
  // R-290: a subroutine's Corp draw, which the walk carries as taken (HQ only grows, so the draw is the worst case for
  // the Runner): the draw
  const draw = 'source' in p && p.source.step === 'draw' ? legal.find(a => a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' && a.choice.optionId === 'yes') : undefined;
  if (draw) return draw;
  // The Corp's own side, which the walk does not carry (an install, a search, a swap): the answer that changes the least
  // the walk reads (the server's ice, the rig, the run)
  outside.push(promptName(state));
  const ice0 = state.activeRun ? state.corp.servers[state.activeRun.server].ice.map(c => c.instanceId).join() : '';
  const change = (a: GameAction): number => {
    let after: GameState;
    try {
      after = executeAction(state, a);
    } catch {
      return Infinity;
    }
    const run = after.activeRun;
    return (run ? 0 : 4) + (run && after.corp.servers[run.server].ice.map(c => c.instanceId).join() !== ice0 ? 2 : 0) + (rigOf(after).length !== rigOf(state).length ? 1 : 0);
  };
  return legal.reduce((best, a) => (change(a) < change(best) ? a : best), legal[0]);
}

/**
 * The differences filed (reading rule 2: equal, or each a named fact gap with its card), by what explains them. Each is
 * checked on the board it is filed for: the explaining card is on the server, or the line carries the effect as a label.
 *  - pass tag: Virtual Service Agent's "Whenever the Runner passes this ice after encountering it, if they did not break
 *    its printed subroutine with a decoder during that encounter, give them 1 tag" and Phoneutria's "When the Runner
 *    passes this ice, if there are 4 or more cards in the grip, give them 1 tag": pass triggers the walk's facts do not
 *    have (no holdFacts or SubFacts entry); the walk's end board has one tag less. A fact gap for the Runner's tag price
 *    (the Corp's reach does not read tags taken on a pass).
 *  - Malandragem empty: "When it is empty, remove it from the game": the bypass that spends its last power counter
 *    takes the card too, which the walk's bypass use does not (BypassCard `spent` is set for a mode that trashes or
 *    removes the card itself, not for an emptied counter); the end board keeps the card. A fact gap (the card's loss).
 *  - chance: Diviner (row 17): the walk's value is the mix of the two branches, its line the run going on; the engine's
 *    random card decides (rules 10.4.2: net damage trashes cards at random). Not a gap.
 *  - counter gain: Lobisomem and Curupira place a power counter on themselves whenever they fully break a code gate
 *    (Lobisomem) or a piece of ice (Curupira), Leech a virus counter on a successful run on a central server: a counter
 *    gained on the way, which the walk does not carry (it spends counters, it gains none); the end board has one
 *    counter less, nothing else differs. A fact gap (the counter's worth on a later run).
 *  - label: the line carries "+N strength for the remainder of this run" (ezaM, Tributary), an effect the walk cannot
 *    carry (an end-board label, priced by SUB_RULES), and the engine's breaks after it cost more. Priced, not walked
 *    (cut table row 16).
 *  - Ryō's credit (found on the L9 deals, w1-count.ts): Ryō "Phoenix" Ōno, "The first time each turn a run becomes
 *    successful after a subroutine resolved during that run, gain 1 credit and the Corp trashes 1 card from HQ": an
 *    identity's success trigger the walk does not carry; the engine's pool is 1 more, nothing else the end board reads
 *    differs. A fact gap (the credit, and the HQ card the Corp loses).
 *  - access: the breach's access does damage (a trap in the root): the walk's end board is the breach (the access is
 *    serverValue's, priced at the breach), the engine's game goes on into the access. Outside the walk (rules 7.x).
 *    "access, no ice" (found by the W1 rule-3 count, a deviation): on a server with no ice the line is the breach alone,
 *    so a grip or tag difference, or a flatline, is the access's (a trap's damage or tag in the root).
 *  - Reality Plus's gain (found by the count): NBN: Reality Plus, "The first time each turn the Runner takes a tag, gain
 *    2 credits or draw 2 cards": an identity's trigger the walk does not carry; the engine's Corp has 2 more credits.
 *  - Attini's threat (found by the count; a fact the walk and runScore both miss): Attini, "Threat 3: the Runner cannot
 *    spend credits while subroutines on this ice are resolving": the walk pays its "unless the Runner pays 2", the
 *    engine refuses the payment and the damage lands.
 */
const rigTitles = (s: GameState) => rigOf(s).map(c => cardDef(c).title);
/**
 * A counter diff (`kind: [walk] -> [engine]`) where the engine holds at least the walk's counts on every card: a gain on
 * the way. R-D 2d-2 (brief 1f): since the walk spends Leech's counters, a spend the engine did not make (engine below the
 * walk) is not a gain and shows as a gap.
 */
function gained(d: string): boolean {
  const m = /^\w+: (\[[^\]]*\]) -> (\[[^\]]*\])$/.exec(d);
  if (!m) return false;
  const [walk, engine] = [JSON.parse(m[1]) as number[], JSON.parse(m[2]) as number[]];
  return engine.every((n, i) => n >= (walk[i] ?? 0));
}
const iceTitles = (s: GameState, server: string) => (s.corp.servers[server]?.ice ?? []).map(c => cardDef(c).title);
export const FACT_GAPS: { name: string; on: (s: GameState, server: string, labels: string[], diffs: string[]) => boolean }[] = [
  { name: 'pass tag', on: (s, server) => iceTitles(s, server).some(t => t === 'Virtual Service Agent' || t === 'Phoneutria') },
  { name: 'Malandragem empty', on: (s, _sv, _l, diffs) => diffs.every(d => d.startsWith('gone:')) && rigTitles(s).includes('Malandragem') },
  { name: 'chance', on: (s, server) => iceTitles(s, server).includes('Diviner') },
  {
    name: 'counter gain',
    on: (s, _sv, _l, diffs) =>
      (diffs.every(d => d.startsWith('power:')) && rigTitles(s).some(t => t === 'Lobisomem' || t === 'Curupira')) || (diffs.every(d => d.startsWith('virus:') && gained(d)) && rigTitles(s).includes('Leech')),
  },
  { name: 'label', on: (_s, _sv, labels) => labels.some(l => l.includes('|iceStrengthThisRun|')) },
  { name: "Ryō's credit", on: (s, _sv, _l, diffs) => s.runner.identity?.cardCode === '35001' && diffs.every(d => d.startsWith('pool:')) },
  { name: 'access', on: (_s, _sv, _l, diffs) => diffs.length === 1 && diffs[0] === 'kind: "breach" -> "flatline"' },
  // Pantograph's credit when an agenda is stolen: a fact of the access, past the walk's end board (pool +1 only)
  { name: "Pantograph's credit", on: (s, _sv, _l, diffs) => rigTitles(s).includes('Pantograph') && diffs.length === 1 && /^pool: (\d+) -> (\d+)$/.test(diffs[0]) && Number(diffs[0].split(' -> ')[1]) === Number(diffs[0].split(' ')[1]) + 1 },
  // Sorocaban Blade's "cannot trash more than 1 installed Runner card with this ice during each encounter": a limit the
  // walk's SubFacts do not carry (it takes one card per subroutine, the Runner's reading pessimistic); with Curupira's
  // counter gain beside it
  {
    name: 'access, no ice',
    on: (s, server, _l, diffs) => (s.corp.servers[server]?.ice ?? []).length === 0 && diffs.every(d => /^(grip|tags): /.test(d) || d === 'kind: "breach" -> "flatline"'),
  },
  { name: "Reality Plus's gain", on: (s, _sv, _l, diffs) => s.corp.identity?.cardCode === '30051' && diffs.length === 1 && /^corp: (\d+) -> (\d+)$/.test(diffs[0]) && Number(diffs[0].split(' -> ')[1]) === Number(diffs[0].split(' ')[1]) + 2 },
  { name: "Attini's threat", on: (s, server) => iceTitles(s, server).includes('Attini') && Math.max(s.corp.score, s.runner.score) >= 3 },
  // R-D 2e: a Corp run stopper on the server (walk/stoppers.ts): the walk's line takes the Corp's worst case (the end,
  // and a rerun after it), the engine's Corp its own policy (corp/rez.ts STOPPER_POLICY: Event Horizon only on a server
  // that matters, B-1001 too since cleanup lane 6 brief C, F111; below that, tracker F198). The Corp's choice, not a gap
  { name: 'stopper', on: (s, server) => serverStoppers(s, server, false, c => CARDS[c.cardCode]?.stopper, () => 0, () => 0).length > 0 },
  // A subroutine resolved on another ice (Mycoweb's "Resolve 1 subroutine on a rezzed sentry"): the walk's unless step
  // names the host ice and its subroutine, the translator matches an unless step on the encountered ice and its resolving
  // index (runner/walkTranslate.ts promptStep), so the borrowed prompt gets no step and its fallback answer (R-399 build:
  // board 199, Lamplighter's tag taken, then its "End the run if the Runner is tagged")
  { name: 'borrowed subroutine', on: (s, server) => iceTitles(s, server).includes('Mycoweb') },
  { name: "Sorocaban's limit", on: (s, server, _l, diffs) => iceTitles(s, server).includes('Sorocaban Blade') && diffs.every(d => d.startsWith('gone:') || (d.startsWith('power:') && rigTitles(s).includes('Curupira'))) },
];

/**
 * Plays one run on `server` from `state` (the Runner's turn, a click left) along the walk's line; compares the end boards.
 * `line` (the fact check): the first line, played step by step without asking again, so a fact the walk misreads
 * anywhere on the way shows on the end board. `reask` (reader 2's shape, W2): the walk asked again at every decision
 * where the question is asked, its first step played; the first line's end board compared all the same.
 */
export function judgeRun(state0: GameState, server: string, mode: 'line' | 'reask' = 'line', maxActions = 300): Judged {
  const asked = runLine(state0, server);
  const gaps: string[] = [];
  const outside: string[] = [];
  const trace: string[] = [];
  let state = executeAction(state0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: server });
  let at: LineAt = { line: asked.line, rig: asked.rig, plans: asked.plans };
  let steps = [...asked.line];
  let actions = 0;
  let kind: Judged['actual']['kind'] = 'stuck';
  for (; actions < maxActions; actions++) {
    if (state.winner) {
      kind = 'flatline';
      break;
    }
    const run = state.activeRun;
    if (!run) {
      const log = state.log.slice(state0.log.length).map(l => l.message);
      kind = log.some(m => /jacked out/i.test(m)) ? 'jack' : state.runsThisTurn[state.runsThisTurn.length - 1]?.successful ? 'breach' : 'out';
      break;
    }
    if (run.phase === 'access' || run.breached) {
      kind = 'breach';
      break;
    }
    const prompt = activePrompt(state);
    const side = prompt ? prompt.side : priorityHolder(state);
    const legal = getLegalActions(state, side);
    let action: GameAction | undefined;
    if (side === 'corp') {
      action = prompt ? corpAnswer(state, legal, steps, asked.rig, gaps, outside) : legal.find(a => a.type === 'PASS') ?? legal.find(a => a.type === 'CONTINUE_RUN');
      if (action && prompt) trace.push(`corp ${JSON.stringify(action)}`);
    } else {
      let note = '';
      if (mode === 'reask') {
        const again = runLine(state, server);
        if (!again.refused) {
          at = { line: again.line, rig: again.rig, plans: again.plans };
          steps = [...again.line];
        } else note = ` (${again.refused})`;
      }
      at = { ...at, line: steps };
      const t = translate(state, legal, at);
      if (!t) {
        const next = steps.find(s => s.kind !== 'corp') ?? null;
        gaps.push(`no action for ${next ? `${next.kind} on ${stepCard(state, at, next)}` : 'the line'}${prompt ? ` at ${promptName(state)}` : ''}`);
        kind = 'stuck';
        break;
      }
      const i = t.step ? steps.indexOf(t.step) : -1;
      // A kept step (a bypass offer declined for it, R-D 3b B1) stays as it is
      if (i >= 0 && t.step && !t.keep) {
        const s = t.step;
        // A break step stays until its subroutines are broken (the translator then continues the run), its Botulus
        // counters, clicks and credits counted off as they are used
        if (s.kind !== 'break' || t.action.type === 'CONTINUE_RUN') steps.splice(i, 1);
        else if (t.uses) steps[i] = { ...s, botulus: s.botulus - (t.uses.botulus ?? 0), clicks: s.clicks - (t.uses.clicks ?? 0), self: s.self - (t.uses.self ?? 0), lowers: (s.lowers ?? 0) - (t.uses.lowers ?? 0) };
      }
      action = t.action;
      trace.push(`${JSON.stringify(action)} <- ${t.step ? JSON.stringify(t.step) : '-'}${note}`);
    }
    if (!action) {
      gaps.push(`no legal action for the ${side}`);
      break;
    }
    state = executeAction(state, action);
  }
  const actual = endOf(state, asked.rig, kind);
  const diffs: string[] = [];
  // A card gone keeps no counters that matter (the walk keeps its last count, the engine none): both read as 0
  const e0 = asked.end;
  const zero = (xs: number[] | undefined, gone: number[]) => xs?.map((x, i) => (gone.includes(i) ? 0 : x));
  const e = e0 && { ...e0, virus: zero(e0.virus, e0.gone)!, power: zero(e0.power, e0.gone)! };
  if (actual.gone) Object.assign(actual, { virus: zero(actual.virus, actual.gone), power: zero(actual.power, actual.gone) });
  // No end board: the best line is a flatline (its worth the loss) or there is none (every way fails)
  if (!e) {
    if (kind !== (asked.worth > -Infinity ? 'flatline' : 'stuck')) diffs.push(`kind: ${asked.worth > -Infinity ? 'flatline' : 'none'} -> ${kind}`);
  } else
    for (const [k, v] of Object.entries(actual)) {
      const w = (e as unknown as Record<string, unknown>)[k];
      if (JSON.stringify(w) !== JSON.stringify(v)) diffs.push(`${k}: ${JSON.stringify(w)} -> ${JSON.stringify(v)}`);
    }
  return { asked, actual, diffs, gaps, outside, trace, log: state.log.slice(state0.log.length).map(l => l.message), actions };
}

/** The titles of a server's ice and the rig, for a difference's name. */
export const named = (s: GameState, server: string): string =>
  `${s.corp.servers[server].ice.map(c => cardDef(c).title).join(', ')} | ${rigOf(s).map(c => cardDef(c).title).join(', ')}`;
