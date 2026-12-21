/**
 * corp-cp-fix items 1 and 2 (brief netrunner-ai/checkpoints/2026-12-03-joint-rd/corp-cp-fix.md, rev 0 with the rev 1
 * rulings; red team adversarial/2026-12-03-corp-cp-fix/findings.md; hunt adversarial/2026-12-03-joint-rd-hunt, states/).
 * Item 1 (F195): LEO Construction (35035: "Once per turn -> Trash 1 rezzed bioroid card in the root of or protecting the
 * attacked server: End the run.") on the rez model's end board, at the approach to the server (6.9.4g: the Corp's last
 * paid-ability window before the breach), and LEO's end final only where the Runner can't get back in this turn (rev 1
 * C1). Rules: 6.9.2b (the Corp rezzes approached ice), 6.9.2c (unrezzed ice is passed), 6.5.8a (a bypassed ice's
 * subroutines never resolve), 10.3.1c (7 points wins). Item 2 (F196): score-now's lines (winNow.ts bestScoreLine).
 * Boards: the hunt's states, played by the Normal agents (GameRunner) with the saved Runner memory.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { CardInstance, GameAction, GameState, activePrompt, cardDef, findCardAnywhere, getCardDefinition } from '../src/core';

type Hunt = { state: GameState; memory?: [string, unknown][]; cmemory?: [string, unknown][] };
const hunt = (name: string): Hunt => {
  const dir = name.startsWith('xn859-T4') ? 'rd-cp' : 'corp-cp-fix';
  return JSON.parse(readFileSync(new URL(`./fixtures/${dir}/${name}.json`, import.meta.url), 'utf8')) as Hunt;
};
type Agent = { memory?: Map<string, unknown>; chooseRez?: (s: GameState, cards: CardInstance[]) => GameAction | null; chooseAction: (s: GameState) => GameAction };
/**
 * Learned round 1 part 7 (Corp triage V, fixture): under the Runner's shipped round 1 table the Runner answers Alarm
 * Clock's turn-start "run HQ?" with no on the xn859 T4 boards (round 0: yes), so the HQ run and the Corp's Bumi window
 * never come up. These pins are the Corp's answer in that window, so the Runner's yes is forced (the Corp's picks under the
 * shipped tables are round 0's with it forced). The Runner's no is R-D's (triage D, as rdCpFix E).
 */
const ALARM_YES = (runner: Agent): void => {
  const choose = runner.chooseAction.bind(runner);
  runner.chooseAction = st => {
    const p = activePrompt(st);
    if (p && p.side === 'runner' && p.kind === 'effect_choice' && p.message.includes('Alarm Clock')) return { type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'effect_choice', optionId: 'yes' } } as GameAction;
    return choose(st);
  };
};
const agents = (f: Hunt, alarmYes = false) => {
  const corp = new SimpleCorpAI() as unknown as Agent;
  const runner = createAgent('runner', 'normal') as unknown as Agent;
  for (const [k, v] of f.memory ?? []) runner.memory?.set(k, v);
  for (const [k, v] of f.cmemory ?? []) corp.memory?.set(k, v);
  if (alarmYes) ALARM_YES(runner);
  return { corp, runner };
};

/** The first run of the board's turn, played on: the Corp's pick at each approach-ice rez window (by ice title), its LEO uses, and the end. */
function firstRun(f: Hunt, mod?: (s: GameState) => void, alarmYes = false, runTo?: string) {
  const s = structuredClone(f.state);
  mod?.(s);
  const { corp, runner } = agents(f, alarmYes);
  if (runTo) {
    // the Runner's run goes to `runTo` (a Corp pin on a server the Runner's own pick no longer runs first)
    const choose = runner.chooseAction.bind(runner);
    runner.chooseAction = st => {
      const a = choose(st);
      if (a.type === 'INITIATE_RUN') return { ...a, targetServerId: runTo };
      // a run event's server choice (the board opens on one)
      const p = activePrompt(st);
      const servers = p?.kind === 'effect_choice' ? p.options.map(o => o.id) : [];
      if (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' && servers.includes(runTo) && servers.includes(a.choice.optionId)) return { ...a, choice: { ...a.choice, optionId: runTo } };
      return a;
    };
  }
  const picks: Record<string, 'rez' | 'pass'> = {};
  let window: GameState | undefined;
  const orig = corp.chooseRez!.bind(corp);
  corp.chooseRez = (st, cards) => {
    if (st.activeRun?.phase === 'approach_ice') window ??= structuredClone(st);
    const pick = orig(st, cards);
    if (st.activeRun?.phase === 'approach_ice') for (const c of cards) if (cardDef(c).type_code === 'ice') picks[getCardDefinition(c.cardCode)!.title] = pick?.type === 'REZ_CARD' && pick.cardInstanceId === c.instanceId ? 'rez' : 'pass';
    return pick;
  };
  const g = new GameRunner(s, { corp: corp as never, runner: runner as never });
  let leo = 0;
  let ran = false;
  for (let i = 0; i < 400 && !g.state.winner; i++) {
    const before = g.state;
    if (!g.step()) break;
    const a = g.last as GameAction | undefined;
    if (a?.type === 'USE_ABILITY' && a.player === 'corp' && cardDef(findCardAnywhere(before, a.cardInstanceId)!).type_code === 'identity') leo++;
    if (g.state.activeRun) ran = true;
    else if (ran) break;
  }
  return { picks, leo, state: g.state, window };
}

describe('F195: LEO on the rez model\'s end board, final only where the server holds for the rest of the turn', () => {
  const T = 120_000;
  // The T4 twin with 2 clicks (rev 1 C1's MOD): against the rez the Runner's best line is not Alarm Clock's bypass (0
  // clicks, LEO's end final) but Bumi's own "Lose [click]: Break 1 subroutine" on one sub, taking the other, so it
  // breaches with a click left and reruns HQ after LEO's end (6.9.3b, 6.9.6). The old Corp's rez model read that line (the
  // rez and pass parts within 0.2 points, a near tie its learned table decided: passed under round 1, rezzed under round 2).
  // SimpleCorpAI rezzes Bumi
  it('xn859 T4 twin, Runner on 2 clicks: the Corp rezzes Bumi (a near tie on the old Corp)', { timeout: T }, () => {
    const r = firstRun(hunt('xn859-T4-hq-alarm'), s => void (s.runner.clicks = 2), true);
    expect(r.picks['Bumi 1.0']).toBe('rez');
  });
  // Rev 1 play pin: on the forced-rez T4 board LEO is legal at the approach to HQ, and is not used (the Runner reruns)
  it('xn859 T4, Bumi rezzed (the forced rez): LEO is legal at the server and not used', { timeout: T }, () => {
    const f = hunt('xn859-T4-hq-alarm');
    const r = firstRun(f, s => {
      for (const ice of s.corp.servers.hq.ice) if (getCardDefinition(ice.cardCode)?.title === 'Bumi 1.0') ice.isRezzed = true;
    }, true);
    expect(r.state.runsThisTurn?.length ?? 0, 'the forced run is made').toBeGreaterThan(0);
    expect(r.leo).toBe(0);
  });
});

describe('F196: score-now drops a line that leaves a newly installed winning agenda in a server that does not hold', () => {
  // c827 T11 (Runner on 5): the score-now line installed Sacrifice Zone Expansion (2) in a new iceless remote, advanced
  // it and Off the Books, and scored; the Runner stole the 2-pointer and won (10.3.1c). With the drop rule the whole turn
  // puts no agenda in a remote that has no ice
  it('c827 T11: no agenda goes into an iceless remote this turn', { timeout: 120_000 }, () => {
    const f = hunt('c827-T11');
    const s = structuredClone(f.state);
    const { corp, runner } = agents(f);
    const g = new GameRunner(s, { corp: corp as never, runner: runner as never });
    for (let i = 0; i < 200 && g.state.activePlayer === 'corp' && g.state.turnNumber === s.turnNumber && !g.state.winner; i++) if (!g.step()) break;
    const naked = Object.values(g.state.corp.servers).filter(v => v.isRemote && v.ice.length === 0 && v.root.some(c => cardDef(c).type_code === 'agenda'));
    expect(naked.map(v => v.id)).toEqual([]);
    expect(g.state.corp.score).toBeGreaterThan(s.corp.score); // Off the Books still scored
  });
});
