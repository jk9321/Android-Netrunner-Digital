import { describe, expect, it } from 'vitest';
import { GameAction, GameState, activePrompt, cardDef } from '../src/core';
import { createAgent } from '../src/ai';
import { Agent } from '../src/ai/agent';
import { GameRunner } from '../src/ai/playout';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { onFencedPath } from './helpers/pricing';

/**
 * R-C1 W2 bar 3, added by the Runner rework coordinator (2026-11-29 18:52Z) from a player's report
 * (/mnt/project-files/netrunner-ai/reddit-1129/triage.md item 3): "the AI runs into a rezzed Funhouse and won't take the
 * tag to go through, repeatedly". #71's decided-twice shape at an encounter prompt: the run's price counts Funhouse's
 * tag, while the prompt's answer priced the end of the run against the tag on its own.
 *
 * Funhouse (30054, Code Gate, strength 4): "When the Runner encounters this ice, end the run unless the Runner takes 1
 * tag. Subroutine: Give the Runner 1 tag unless they pay 4 credits." Rules 6.9.3 (encounter: the "when encountered"
 * ability resolves first), 1.16.11 ("unless": the Runner chooses whether to take the tag).
 *
 * The boards, from scratch (the starter decks, newGame(seed)): a rezzed Funhouse outermost on the server, the Runner with
 * Unity (30026, a decoder that can break its subroutine) and Cleaver, 4 clicks. The pin: the Runner takes the tag at the
 * encounter prompt and goes on, or makes no run there; never a run started and then ended at the prompt.
 *
 * Status, found by a sweep of 162 boards (server, tags before, an inner Palisade rezzed or not, 2 or 8 credits, seeds
 * 1 to 3): on the base (beta e1efe7e) the Runner ended the run at Funhouse's prompt on 7 of them, one untagged (the main
 * pin) and six with 2 tags already; on the branch, on none (each turns to the tag or to no run). The known-agenda
 * board and the twin are guards: right on the base too.
 */

type Observer = Agent & { observe?: (s: GameState) => void };
const FUNHOUSE = '30054', UNITY = '30026', CLEAVER = '30006', PALISADE = '30072', OFFWORLD = '30067', NICO = '30037';

interface Shape {
  server: string;
  seed: number;
  tags: number;
  credits: number;
  /** Palisade inward of Funhouse: rezzed, unrezzed (unknown to the Runner), or none. */
  inner?: 'rezzed' | 'unrezzed';
  /** remote-9's root card, and whether the Runner knows it. */
  root?: { code: string; known: boolean };
}

function board(b: Shape): GameState {
  const s = newGame(b.seed);
  if (b.inner) installIceForTest(s, PALISADE, b.server, b.inner === 'rezzed');
  installIceForTest(s, FUNHOUSE, b.server);
  if (b.root) {
    const id = installCorpForTest(s, b.root.code, b.server);
    s.corp.servers[b.server].root.find(c => c.instanceId === id)!.runnerKnows = b.root.known;
  }
  installProgramForTest(s, UNITY);
  installProgramForTest(s, CLEAVER);
  startRunnerTurn(s);
  s.runner.credits = b.credits;
  s.runner.tags = b.tags;
  return s;
}

interface Played {
  /** The Runner's answers at Funhouse's prompts on the server ('tag', 'end', 'pay'). */
  answers: string[];
  /** The runs on the server, each true when it got in. */
  runs: boolean[];
}

/** Plays the Runner's turn with the Normal Runner and Corp, noting the Runner's answers at Funhouse's prompts. */
function playTurn(state: GameState, server: string): Played {
  const runner = createAgent('runner', 'normal') as Observer;
  const g = new GameRunner(structuredClone(state), { runner, corp: createAgent('corp', 'normal') });
  const turn = state.turnNumber;
  const answers: string[] = [];
  let runs = g.state.runsThisTurn;
  for (let k = 0; k < 3000 && g.state.turnNumber === turn && !g.state.winner; k++) {
    runner.observe?.(g.state);
    const before = g.state;
    if (!g.step()) break;
    const a: GameAction | null = g.last;
    const p = activePrompt(before);
    if (a?.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' && p?.side === 'runner' && 'source' in p && p.source?.cardCode === FUNHOUSE && before.activeRun?.server === server) answers.push(a.choice.optionId);
    if (g.state.runsThisTurn.length >= runs.length) runs = g.state.runsThisTurn;
  }
  return { answers, runs: runs.filter(r => r.server === server).map(r => !!r.successful) };
}

/** The pin's reading: no run there, or every run there past Funhouse's prompt by the tag. */
const tookTagOrStayedOut = (p: Played) => !p.answers.includes('end');

const UNTAGGED: Shape = { server: 'remote-9', seed: 3, tags: 0, credits: 8, inner: 'unrezzed', root: { code: OFFWORLD, known: false } };
const TAGGED: Shape[] = [
  { server: 'hq', seed: 2, tags: 2, credits: 2, inner: 'rezzed' },
  { server: 'hq', seed: 2, tags: 2, credits: 8, inner: 'rezzed' },
  { server: 'rd', seed: 1, tags: 2, credits: 2, inner: 'unrezzed' },
  { server: 'rd', seed: 3, tags: 2, credits: 8, inner: 'unrezzed' },
  { server: 'rd', seed: 2, tags: 2, credits: 2, inner: 'rezzed' },
  { server: 'rd', seed: 2, tags: 2, credits: 8, inner: 'rezzed' },
];
const KNOWN: Shape = { server: 'remote-9', seed: 1, tags: 0, credits: 8, root: { code: OFFWORLD, known: true } };
const TWIN: Shape = { server: 'remote-9', seed: 1, tags: 0, credits: 8, root: { code: NICO, known: true } };

describe('Funhouse: take the tag and go on, or make no run (reddit-1129 item 3, R-C1 W2 bar 3)', () => {
  it('setup: a rezzed Funhouse outermost on remote-9 over an unrezzed Palisade, an untagged Runner with Unity and 8 credits', () => {
    const s = board(UNTAGGED);
    const sv = s.corp.servers['remote-9'];
    expect(sv.ice.map(c => [cardDef(c).title, c.isRezzed])).toEqual([['Palisade', false], ['Funhouse', true]]);
    expect(sv.root.map(c => cardDef(c).title)).toEqual(['Offworld Office']);
    expect([s.runner.tags, s.runner.credits, s.runner.rig.programs.map(c => cardDef(c).title)]).toEqual([0, 8, ['Unity', 'Cleaver']]);
  });

  // Fails on the base: the Runner runs remote-9 and ends the run at Funhouse's prompt
  it('untagged: never starts a run on remote-9 and then ends it at the encounter prompt', { timeout: 60_000 }, () => {
    expect(playTurn(board(UNTAGGED), 'remote-9').answers).not.toContain('end');
  });

  // Each fails on the base (the run ended at Funhouse's prompt); with 2 tags already, a third costs more
  for (const b of TAGGED) {
    it(`2 tags already, ${b.server}, ${b.inner} Palisade inward, ${b.credits} credits (seed ${b.seed}): the tag or no run`, { timeout: 60_000 }, () => {
      expect(tookTagOrStayedOut(playTurn(board(b), b.server))).toBe(true);
    });
  }

  // Guard (right on the base too): with the agenda known, the Runner runs, takes the tag and gets in
  it('a known Offworld Office: runs remote-9, takes the tag and gets in', { timeout: 60_000 }, () => {
    const played = playTurn(board(KNOWN), 'remote-9');
    expect(played.answers[0]).toBe('tag');
    expect(played.runs[0]).toBe(true);
  });

  // The twin, a guard (right on the base too): a known Nico Campaign is worth less than the tag, so no run on remote-9
  it('the twin: the tag costs more than a known Nico Campaign is worth, so no run on remote-9', { timeout: 60_000 }, () => {
    expect(playTurn(board(TWIN), 'remote-9').runs).toEqual([]);
  });

  // The fenced path (today's Runner, as a reply sample's later run plays it; tracker R-140), stated beside the pin
  it("the fenced path on the untagged board: today's answer, stated (R-140)", { timeout: 60_000 }, () => {
    const played = onFencedPath(() => playTurn(board(UNTAGGED), 'remote-9'));
    expect(played.answers).toEqual(['end']);
  });
});
