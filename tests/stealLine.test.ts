/**
 * Prepare, then steal (src/ai/runner/stealLine.ts): the line found is played through with its own answers,
 * and nothing the Runner can't see moves it. The fixture's boards are the start of a Runner turn in self-play games of
 * the Standard pool where today's plan runs no remote and a prepared run steals.
 */
import { describe, expect, it } from 'vitest';
import type { GameAction, GameState } from '../src/core';
import { activePrompt, cardDef } from '../src/core';
import { ALL_CARDS } from '../src/core/cards';
import { hiddenFromRunner } from '../src/core/engine/helpers';
import { createAgent } from '../src/ai';
import { CARDS } from '../src/ai/cards';
import { withDiagnostics } from '../src/ai/diagnostics';
import { GameRunner } from '../src/ai/playout';
import { withPricing } from '../src/ai/pricing';
import { guessRunnerView } from '../src/ai/runnerReply';
import { STEAL, stealLines } from '../src/ai/runner/stealLine';
import { HIDDEN_DRAW_SAMPLE, runnerDecisionView } from '../src/ai/turnPlanner';
import { inDecision } from './helpers/pricing';
import boards from './fixtures/steal-lines.json';

const board = (name: keyof typeof boards): GameState => structuredClone(boards[name].state) as unknown as GameState;
// Botulus on the server's Ablative Barrier, then the run: the Runner's own plan finds this one (its price of the ice holds
// Botulus, iceValues.ts standingCost), so its turn asks for no steal line there; the search is asked for it below
const BOTULUS = '461460-t3';
// Bravado at the server behind a facedown ice, after a draw: its credits come whether the run gets in or not, so the
// Runner's own plan runs there, and its turn looks for a steal line on the other servers only
const BRAVADO = '460589-t2';
const NAMES = (Object.keys(boards) as (keyof typeof boards)[]).filter(n => n !== BOTULUS && n !== BRAVADO);
const URTICA = ALL_CARDS.find(c => c.title === 'Urtica Cipher')!.code;

type Line = { plays: GameAction[]; target: string } | null;
/** The search's line on this board (undefined: not asked), and the agent's pick. */
function ask(state: GameState): { line: Line | undefined; pick: GameAction | null } {
  let line: Line | undefined;
  let pick: GameAction | null = null;
  withDiagnostics(d => {
    d.onSteal = l => (line = l);
    pick = createAgent('runner', 'normal').chooseAction(state);
  });
  return { line, pick };
}

/** The search's own line on this board, whatever the plan would play. */
function searched(state: GameState): Line | undefined {
  let line: Line | undefined;
  withDiagnostics(d => {
    d.onSteal = l => (line = l);
    const view = runnerDecisionView(state, new Map());
    inDecision(view, 'runner', () => stealLines({ line: [] } as unknown as Parameters<typeof stealLines>[0], new Map()).find(view));
  });
  return line;
}

describe('steal lines: prepare, then run', () => {
  it.each(NAMES)('%s: the plays found are played in order, then the run', name => {
    const start = board(name);
    const { line } = ask(start);
    expect(line).toBeTruthy();
    const game = new GameRunner(start, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    const main: GameAction[] = [];
    while (game.state.turnNumber === start.turnNumber && !game.state.winner && main.length <= line!.plays.length) {
      const free = !activePrompt(game.state) && !game.state.activeRun;
      if (!game.step()) break;
      if (free && game.last?.player === 'runner') main.push(game.last);
    }
    expect(main.slice(0, line!.plays.length)).toEqual(line!.plays);
    expect(main[line!.plays.length]).toMatchObject({ type: 'INITIATE_RUN', targetServerId: line!.target });
  });

  it.each(NAMES)('%s: asked twice at every step, the same answer, and the line still goes on to its run', name => {
    const start = board(name);
    const agent = createAgent('runner', 'normal');
    let prompts = 0;
    const twice = { chooseAction: (s: GameState) => {
      const first = agent.chooseAction(s);
      // As the app asks again: a copy of the position (the look-ahead reads values kept by position)
      expect(agent.chooseAction(structuredClone(s))).toEqual(first);
      if (activePrompt(s) && !s.activeRun) prompts++;
      return first;
    } } as ReturnType<typeof createAgent>;
    const line = ask(start).line!;
    const game = new GameRunner(start, { corp: createAgent('corp', 'normal'), runner: twice });
    const main: GameAction[] = [];
    while (main.length <= line.plays.length) {
      const free = !activePrompt(game.state) && !game.state.activeRun;
      expect(game.step()).toBeTruthy();
      if (free && game.last?.player === 'runner') main.push(game.last);
    }
    expect(main.slice(0, -1)).toEqual(line.plays);
    expect(main.at(-1)).toMatchObject({ type: 'INITIATE_RUN', targetServerId: line.target });
    if (name === '460160-t5') expect(prompts).toBeGreaterThan(0);
  });

  it.each(NAMES)('%s: the same line with every card the Runner cannot see dealt again', name => {
    const start = board(name);
    const was = ask(start).line;
    const codes = (s: GameState) => [...s.corp.hq, ...s.corp.rd, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])].map(c => c.cardCode);
    for (const n of [1, 2, 3]) {
      const dealt = structuredClone(withPricing({ decisionSeed: 77_000 + n }, () => guessRunnerView(start, HIDDEN_DRAW_SAMPLE)));
      const again: GameState = { ...dealt, rng: start.rng, stops: start.stops };
      expect(codes(again)).not.toEqual(codes(start));
      expect(ask(again).line).toEqual(was);
    }
  });

  it('stops at its work cap with today\'s pick', () => {
    const { workCap: cap, deals } = STEAL;
    try {
      // With no board dealt to look on, the search finds nothing
      STEAL.deals = 0;
      const today = ask(board(NAMES[0])).pick;
      STEAL.deals = deals;
      STEAL.workCap = 1;
      expect(ask(board(NAMES[0]))).toEqual({ line: null, pick: today });
    } finally {
      Object.assign(STEAL, { workCap: cap, deals });
    }
  });

  it('leaves a facedown card alone while an unseen trap there would kill (10.4.4)', () => {
    let tried = 0;
    for (const name of NAMES) {
      const target = ask(board(name)).line!.target;
      const s = board(name);
      const [root] = s.corp.servers[target].root;
      if (s.corp.servers[target].root.length !== 1 || !hiddenFromRunner(root)) continue;
      const spare = s.corp.rd.filter(c => !['agenda', 'ice'].includes(cardDef(c).type_code)).slice(0, 2);
      spare.forEach(c => (c.cardCode = URTICA));
      root.advancementCounters = 2;
      s.runner.grip = s.runner.grip.slice(0, 2);
      tried++;
      // A line there must draw above the trap's damage first (2 on the card, 2 for its counters): Dr. Nuka Vrolyck's 3 a use
      const line = ask(s).line;
      const drawn = 3 * (line?.plays.filter(a => a.type === 'USE_ABILITY' && s.runner.rig.resources.some(c => c.instanceId === a.cardInstanceId && cardDef(c).title === 'Dr. Nuka Vrolyck')).length ?? 0);
      if (line?.target === target) expect(s.runner.grip.length + drawn).toBeGreaterThan(4);
    }
    expect(tried).toBeGreaterThan(0);
  });

  it("Botulus's board: the plan plays the line the search finds, with no search asked", () => {
    const start = board(BOTULUS);
    const line = searched(board(BOTULUS))!;
    expect(line).toMatchObject({ target: 'remote-1', plays: [{ type: 'INSTALL_CARD' }] });
    const { line: asked, pick } = ask(start);
    expect(asked).toBeUndefined();
    expect(pick).toEqual(line.plays[0]);
  });

  it("Bravado's board: the plan runs the server the search's line is for, so its turn finds no line", () => {
    const start = board(BRAVADO);
    const { target } = searched(board(BRAVADO))!;
    expect(ask(start).line).toBeNull();
    const bravado = start.runner.grip.find(c => cardDef(c).title === 'Bravado')!.instanceId;
    const game = new GameRunner(start, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    const played: GameAction[] = [];
    while (!game.state.activeRun && game.state.turnNumber === start.turnNumber && game.step()) played.push(game.last!);
    expect(played).toContainEqual(expect.objectContaining({ type: 'PLAY_OPERATION_OR_EVENT', cardInstanceId: bravado }));
    expect(game.state.activeRun?.server).toBe(target);
  });

  // On Botulus's board the install leaves the grip one card smaller
  /** The line on that board with `grip` cards in the grip, the Corp on `credits`, and one more card in the server. */
  const beside = (code: string, where: 'root' | 'ice', grip: number, credits: number, isRezzed = true): Line | undefined => {
    const s = board(BOTULUS);
    const server = s.corp.servers['remote-1'];
    server[where].push({ ...structuredClone(server[where][0]), instanceId: `inst-990-${code}`, cardCode: code, advancementCounters: 0, isRezzed, runnerKnows: true });
    s.corp.credits = credits;
    s.runner.grip = s.runner.grip.slice(-grip);
    return searched(s);
  };

  it.each([true, false])('leaves a trap the Runner has seen alone while its damage would kill, rezzed %s (Angelique, 2 meat for 2 credits, 10.4.4)', rezzed => {
    const ANGELIQUE = '34063';
    expect(beside(ANGELIQUE, 'root', 2, 8, rezzed)).toBeNull();
    // The Corp cannot pay for it
    expect(beside(ANGELIQUE, 'root', 2, 0, rezzed)).toMatchObject({ target: 'remote-1' });
  });

  it('leaves an agenda whose own damage would kill (Fujii, 2 net, 10.4.4)', () => {
    const FUJII = ALL_CARDS.find(c => c.title === 'Fujii Asset Retrieval')!;
    const fujii = (grip: number, score: number): Line | undefined => {
      const s = board(BOTULUS);
      const [root] = s.corp.servers['remote-1'].root;
      root.cardCode = FUJII.code;
      root.runnerKnows = true;
      s.runner.score = score;
      s.runner.grip = s.runner.grip.slice(-grip);
      return searched(s);
    };
    expect(fujii(2, 0)).toBeNull();
    expect(fujii(5, 0)).toMatchObject({ target: 'remote-1' });
  });

  it('leaves a facedown card alone while an unseen agenda there would kill, unless stealing it wins (Fujii, 10.4.4; 10.3.1a, c)', () => {
    const unseenFujii = (grip: number, score: number): Line | undefined => {
      const s = board(BOTULUS);
      s.corp.rd.filter(c => cardDef(c).type_code !== 'agenda')[0].cardCode = ALL_CARDS.find(c => c.title === 'Fujii Asset Retrieval')!.code;
      s.runner.score = score;
      s.runner.grip = s.runner.grip.slice(-grip);
      return searched(s);
    };
    expect(unseenFujii(2, 0)).toBeNull();
    expect(unseenFujii(4, 0)).toMatchObject({ target: 'remote-1' });
    // At 4 points its 3 win the game
    expect(unseenFujii(2, 4)).toMatchObject({ target: 'remote-1' });
  });

  it('does not run into ice whose damage would kill on the way (Karuna, 2 and 2 net, 10.4.4)', () => {
    const KARUNA = '30047';
    expect(beside(KARUNA, 'ice', 3, 8)).toBeNull();
    expect(beside(KARUNA, 'ice', 5, 8)).toMatchObject({ target: 'remote-1' });
  });
});

describe('the gainOnly fact', () => {
  it('marks exactly the Standard Runner events that only gain credits or draw', () => {
    const only = /^(gain \d+ ?(\[credits?\]|credits?)|draw \d+ cards?)\.?/i;
    const odd = Object.keys(CARDS).filter(code => {
      const c = ALL_CARDS.find(x => x.code === code);
      return c?.type_code === 'event' && !!CARDS[code].gainOnly !== only.test(c.stripped_text ?? '');
    });
    expect(odd.map(code => `${code} ${ALL_CARDS.find(x => x.code === code)!.title}: ${ALL_CARDS.find(x => x.code === code)!.stripped_text}`)).toEqual([]);
  });
});
