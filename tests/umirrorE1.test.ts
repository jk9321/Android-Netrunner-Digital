import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { GameAction, GameState, cardDef } from '../src/core';

/**
 * Untangle U-M commit 6, E1 (tracker F156; brief untangle/briefs/u-mirror-count.md rev 2 item 6; red team findings 8, 9):
 * the money step (plan.corpDebts.moneyStep, incomeLine.ts moneyPick) yields when the Corp's pick protects an installed
 * agenda: it installs a card on, rezzes a card in, or advances ice of a remote whose root holds an agenda, installed on
 * any turn. Boards: the U-CP1 exploit hunt's (adversarial/2026-12-01-u-cp1-hunt/states), each one click left; the
 * expected answer is the look-ahead's own (the debt off).
 */
const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/umirror/${name}.json`, import.meta.url), 'utf8'));
const shown = (s: GameState, a: GameAction) => {
  const id = 'cardInstanceId' in a ? a.cardInstanceId : undefined;
  const c = id ? [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])].find(x => x.instanceId === id) : undefined;
  return `${a.type}:${c ? cardDef(c).title : ''}:${'targetServerId' in a ? a.targetServerId ?? '' : ''}`;
};
const corpPick = (s: GameState) => shown(s, new SimpleCorpAI().chooseAction(structuredClone(s)));

describe('U-M E1: the money step does not take the click that protects an installed agenda', () => {

  // NRDB 518 T15 (Corp 5-2): Méliès City Luxury Line naked in remote-8 wins the Corp the game once scored. The look-ahead
  // installs Sleipnir there; the money step played Caveat Emptor and the Runner stole Méliès
  it('NRDB 518 T15: Sleipnir on remote-8, not Caveat Emptor', () => {
    expect(corpPick(board('n518-T15-k1'))).toBe('INSTALL_CARD:Sleipnir:remote-8');
  }, 300_000);

  // Known failing (finding 8): batch 512 T6, Send a Message naked in remote-4; the hunt's protection is to rez Spin
  // Doctor in remote-5 (its draw of 2 finds ice for remote-4), which is not a step on the agenda's server, so E1 does not
  // yield, and on this tree the look-ahead's own pick is Hansei Review too (the line hinges on a guessed draw: gap 1.3)
  it.fails('batch 512 T6: rezzes Spin Doctor, not Hansei Review', () => {
    expect(corpPick(board('a512-T6-k1'))).toMatch(/^REZ_CARD:Spin Doctor/);
  }, 300_000);
});
