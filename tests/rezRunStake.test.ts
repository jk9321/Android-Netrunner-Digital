/**
 * What a run stakes is read where it takes cards, not where it attacks, and the last ice that stops it is rezzed.
 *   6.9.2b-c: the Corp may rez the approached ice; if it doesn't, the run goes on past it.
 *   6.1.2b: card abilities can change the attacked server during the run. 6.9.5b: the Runner breaches the attacked server.
 * Boards: a human game (turn 7, 21 credits, an agenda in the remote behind Vampyronassa, Vampyronassa and Boto; the Runner's
 * bypass is spent on the outer ones) and an open-deck game (turn 17, a run on Archives that ends in HQ, one ice on Archives).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { CardInstance, GameState, cardDef } from '../src/core';
import { stakeServer } from '../src/ai/corp/pools';
import { rezForRun } from '../src/ai/rezTiming';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { boardsOf, loadPositions } from '../scripts/deck-positions/gate';

const position = (id: string) => loadPositions('corp').find(p => p.id === id)!;
const human = JSON.parse(readFileSync('tests/fixtures/human-games/report-123.json', 'utf8'));
const humanBoards = boardsOf({ seed: human.config.seed, game: 'tests/fixtures/human-games/report-123.json', moves: human.moves.slice(0, 104) });
const door = boardsOf(position('i-ship-it-safety-side-door-archives')).at(-1)!;

/** The board edited before anything is asked of it (RULE-NO-MUTATE-AFTER-LEGALITY). */
const edited = (s: GameState, edit: (s: GameState) => void = () => {}): GameState => {
  const c = structuredClone(s);
  edit(c);
  return c;
};
const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
const approached = (s: GameState): CardInstance => s.corp.servers[s.activeRun!.server].ice[s.activeRun!.icePosition!];
const answer = (s: GameState) => new SimpleCorpAI().chooseRez(s, [approached(s)])?.type ?? null;

describe('the last ice that stops a run on an agenda', () => {
  it.each<[number, string, 'rez' | null, string]>([
    [98, 'Vampyronassa', null, 'a later ice still stops the run'],
    [101, 'Vampyronassa', 'rez', 'the last one that does'],
    [104, 'Boto', null, 'no set stops it any more'],
  ])('move %i, %s: %s (%s)', (at, title, wanted) => {
    const s = edited(humanBoards[at]);
    expect([cardDef(approached(s)).title, s.corp.credits]).toEqual([title, 21]);
    expect(rezForRun(s, approached(s))).toBe(wanted);
  });

  it('is rezzed off match point, and not once the agenda is gone', () => {
    expect(answer(edited(humanBoards[101]))).toBe('REZ_CARD');
    const bare = edited(humanBoards[101], s => {
      const server = s.corp.servers[s.activeRun!.server];
      server.root = server.root.filter(c => !isAgenda(c));
    });
    expect(rezForRun(bare, approached(bare))).toBeNull();
  });
});

describe('a run that takes from another server than it attacks', () => {
  it('stakes that server: the ice in its way is rezzed', () => {
    const s = edited(door);
    expect([s.activeRun!.server, stakeServer(s.activeRun!)]).toEqual(['archives', 'hq']);
    expect(answer(s)).toBe('REZ_CARD');
  });

  it('without the redirect, the same ice on an Archives with nothing to take is passed', () => {
    const s = edited(door, b => {
      b.activeRun!.runFlags = {};
      b.corp.archives.faceUp = b.corp.archives.faceUp.filter(c => !isAgenda(c));
      b.corp.archives.faceDown = b.corp.archives.faceDown.filter(c => !isAgenda(c));
    });
    expect(stakeServer(s.activeRun!)).toBe('archives');
    expect(answer(s)).toBeNull();
  });
});
