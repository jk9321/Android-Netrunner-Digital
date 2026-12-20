import { describe, expect, it } from 'vitest';
import { scoringRemote } from '../src/ai/board';
import { scoringRemote as placementScoringRemote } from '../src/ai/corp/lines';
import { iceWorth, serverStake } from '../src/ai/iceValues';
import { cardDef, createCardInstance, GameState } from '../src/core';
import { newGame } from './helpers';
import { inDecision } from './helpers/pricing';
import '../src/ai'; // the AI entry: corpPortOwners.ts fills the Corp ports (src/ai/corpPorts.ts) as it loads

/**
 * F139 (untangle U9; brief netrunner-ai/untangle/briefs/f139-stake-cliff.md rev 2): one owner of the scoring remote
 * (board.ts scoringRemote, which placement reads through corp/lines.ts), and the planned stake on that remote while its
 * root holds no agenda: empty, or upgrades only. Rules: a remote server's root can contain 1 asset or agenda and any
 * number of upgrades (4.6.6e; 3.6.2: no limit to upgrades in a root; 3.3.1: one agenda or asset per remote root), so an
 * iced remote holding only an upgrade is a ready place for the next agenda, as an empty one is.
 */
const PALISADE = '30072';
const MALAPERT_DATA_VAULT = '30066';
const OFFWORLD_OFFICE = '30067';

/** remote-1: Palisade over `root` (Malapert Data Vault, or nothing); an agenda in HQ, so the planned stake is above 0. */
function board(upgrade: boolean): GameState {
  const s = newGame();
  s.corp.credits = 10;
  const agenda = s.corp.rd.find(c => cardDef(c).type_code === 'agenda') ?? createCardInstance(s, OFFWORLD_OFFICE);
  s.corp.hq = [agenda];
  s.corp.rd = s.corp.rd.filter(c => c !== agenda);
  const root = upgrade ? [createCardInstance(s, MALAPERT_DATA_VAULT)] : [];
  s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Remote Server 1', isRemote: true, ice: [createCardInstance(s, PALISADE)], root };
  return s;
}
const read = (s: GameState) =>
  inDecision(s, 'corp', () => ({
    stake: serverStake(s, s.corp.servers['remote-1']),
    ice: iceWorth(s, s.corp.servers['remote-1'].ice[0], 'corp'),
  }));

describe('F139: one owner of the scoring remote', () => {
  it('placement reads the same function', () => {
    expect(placementScoringRemote).toBe(scoringRemote);
  });

  it('an iced upgrade-only remote is the scoring remote and is staked at least as an empty one (no cliff when the upgrade leaves)', () => {
    const withUpgrade = board(true);
    const empty = board(false);
    expect(scoringRemote(withUpgrade)?.id).toBe('remote-1');
    const a = read(withUpgrade);
    const b = read(empty);
    // The planned stake is added to the upgrade's own: the upgrade root stakes at least what the empty root does
    expect(b.stake).toBeGreaterThan(1);
    expect(a.stake).toBeGreaterThanOrEqual(b.stake - 1e-9);
    // The pin (brief rev 2): the ice's worth does not jump when the upgrade-only root empties (within 1)
    expect(Math.abs(a.ice - b.ice)).toBeLessThanOrEqual(1);
  });

  it('an agenda remote tied on ice with an empty one is the owner, and the empty one carries no planned stake (rev 2 ruling 1)', () => {
    const s = board(false);
    const office = createCardInstance(s, OFFWORLD_OFFICE);
    s.corp.servers['remote-2'] = { id: 'remote-2', name: 'Remote Server 2', isRemote: true, ice: [createCardInstance(s, PALISADE)], root: [office] };
    expect(scoringRemote(s)?.id).toBe('remote-2');
    const stake = inDecision(s, 'corp', () => serverStake(s, s.corp.servers['remote-1']));
    expect(stake).toBe(0);
  });
});
